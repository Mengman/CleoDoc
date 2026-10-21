import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { randomUUID, createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { setTimeout as delay } from "node:timers/promises";
import { startPackagedDesktop, waitForRenderer } from "./packaged-desktop-client.mjs";

const responses = [];
const requests = [];
const checks = [];
let summarizing = false;
let client;
let output;
let projectId;
let sessionId;
let turnNumber = 0;

async function createModelEndpoint() {
  // Serve deterministic OpenAI-compatible events through the production HTTP model adapter.
  // 1. Capture requests from the packaged application without remote inference.
  // 2. Emit the next planned text or tool call as native SSE protocol events.
  // 3. Reject unplanned requests so the test cannot silently skip an operation.
  const server = createServer(async (request, response) => {
    // Translate one planned assistant response into an actual streamed HTTP response.
    // 1. Capture the synthetic request and choose the next response or summary.
    // 2. Fail unplanned requests instead of contacting another provider.
    // 3. Emit native tool or text chunks and final usage over SSE.
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    const next =
      responses.shift() ??
      (summarizing
        ? "## Summary\nThe lighthouse material was researched and chapter.md was saved with explicit approval. Preserve source references and the manuscript."
        : undefined);
    if (!next) {
      response.writeHead(500);
      response.end("Unexpected model request");
      return;
    }
    const delta =
      typeof next === "string"
        ? { role: "assistant", content: next }
        : {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: `call_${randomUUID()}`,
                type: "function",
                function: { name: next.name, arguments: JSON.stringify(next.args) },
              },
            ],
          };
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(
      `data: ${JSON.stringify({ id: randomUUID(), choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({ id: randomUUID(), choices: [{ index: 0, delta: {}, finish_reason: typeof next === "string" ? "stop" : "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`,
    );
    response.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/v1` };
}

async function api(method, args) {
  // Use the real context bridge and IPC, checking the application's public result contract.
  console.log(`Packaged desktop: ${method}`);
  const result = await client.renderer(
    `window.cleodoc[${JSON.stringify(method)}](${args === undefined ? "" : JSON.stringify(args)})`,
  );
  if (result?.outcome !== undefined)
    assert.equal(result.outcome, "success", JSON.stringify(result));
  return result;
}

async function ready() {
  // Wait for the packaged main entry to create and load its real application window.
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (
      await client.main.evaluate(
        "packagedValidation.electron.BrowserWindow.getAllWindows().length > 0",
      )
    ) {
      await waitForRenderer(client, "window.cleodoc && document.readyState === 'complete'");
      return;
    }
    await delay(50);
  }
  throw new Error("Packaged application did not create its main window");
}

async function capture(name) {
  // Wait for a painted foreground-equivalent frame before capturing the hidden production window.
  await client.renderer(
    "document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))",
  );
  const base64 = await client.main.evaluate(
    "packagedValidation.electron.BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }).then(image => image.toPNG().toString('base64'))",
  );
  await writeFile(path.join(output, name), Buffer.from(base64, "base64"));
}

async function history() {
  return (await api("getSessionHistory", { projectId, sessionId })).entries;
}

async function submit(text) {
  // Drive the real composer so request tracking and authorization UI remain active.
  await client.renderer(`(() => {
    const input = document.querySelector('textarea[aria-label="聊天输入"]');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await waitForRenderer(client, "!document.querySelector('[aria-label=\"发送消息\"]').disabled");
  await client.renderer(
    "document.querySelector('textarea[aria-label=\"聊天输入\"]').form.requestSubmit()",
  );
}

async function tool(name, args, { approval = false, expectedError = false } = {}) {
  // Exercise the real native agent, tool boundary and UI authorization for one planned call.
  // 1. Stream a tool request through the packaged provider and dispatch through IPC.
  // 2. Resolve only an actual displayed approval when the operation requires it.
  // 3. Verify the persisted tool result instead of trusting the final fake assistant text.
  const completed = `打包验证 ${++turnNumber} 完成：${name}。`;
  responses.push({ name, args }, completed);
  await submit(`执行打包检查：${name}`);
  if (approval) {
    await waitForRenderer(client, "!!document.querySelector('[aria-label=\"工具授权\"]')");
    await capture("approval.png");
    await client.renderer(
      "[...document.querySelectorAll('button')].find(button => button.textContent.trim() === '本次允许').click()",
    );
  }
  await waitForRenderer(
    client,
    `document.querySelector('[role="log"]')?.textContent.includes(${JSON.stringify(completed)}) && !document.querySelector('[aria-label="停止当前任务"]')`,
    120000,
  );
  const result = (await history())
    .filter((entry) => entry.type === "message" && entry.role === "tool")
    .at(-1);
  assert.equal(result?.toolName, name);
  assert.equal(result.isError, expectedError, result.text);
  return result;
}

async function run() {
  // Validate the shipped Windows application using isolated data and fixed public network samples.
  // 1. Start the packaged executable with real resources, native libraries and CPU GGUF models.
  // 2. Create a project, import and query material, approve a file write and exercise Web tools.
  // 3. Compact and restart the application, then verify persistent history and write ownership.
  if (process.platform !== "win32") throw new Error("Windows package validation requires Windows");
  const executable = path.resolve(process.argv[2] ?? "release/desktop/win-unpacked/CleoDoc.exe");
  const parent = path.resolve(".npm-cache", "desktop-packaged");
  await mkdir(parent, { recursive: true });
  output = await mkdtemp(path.join(parent, "packaged-"));
  await mkdir(path.join(output, "home"));
  await mkdir(path.join(output, "project"));
  await writeFile(
    path.join(output, "home", "config.yaml"),
    "schemaVersion: 1\ngpuAcceleration: false\nllm:\n  modelParameters:\n    reasoningEnabled: false\nagent:\n  compaction:\n    enabled: false\n    reserveTokens: 512\n    keepRecentTokens: 128\n",
  );
  const material = path.join(output, "灯塔资料.md");
  await writeFile(material, "灯塔守卫凌晨三点更换煤油灯，信件藏在铜灯座下。\n".repeat(20));
  const endpoint = await createModelEndpoint();
  try {
    client = await startPackagedDesktop(executable, output, endpoint.url);
    await ready();
    assert.equal(await client.main.evaluate("packagedValidation.electron.app.isPackaged"), true);
    assert.match(
      await client.main.evaluate("packagedValidation.electron.app.getAppPath()"),
      /app\.asar$/u,
    );
    checks.push("production executable and ASAR entry", "packaged renderer and preload");
    await api("saveLlmApiSettings", {
      baseUrl: endpoint.url,
      modelName: "deepseek-v4-flash",
      apiKey: "packaged-public-fixture-key",
    });
    await client.main.evaluate(
      `packagedValidation.dialogs.push(${JSON.stringify(path.join(output, "project"))})`,
    );
    await api("chooseAndCreateProject");
    projectId = (await api("getProjectState")).project.id;
    checks.push("project SQLite creation and secure fixture credential");
    await client.main.evaluate(`packagedValidation.dialogs.push(${JSON.stringify(material)})`);
    await api("chooseAndImportMaterial");
    const imports = await api("getMaterialImportHistory");
    await writeFile(path.join(output, "imports.json"), JSON.stringify(imports, null, 2));
    assert.equal(imports.tasks[0]?.status, "succeeded", JSON.stringify(imports));
    await waitForRenderer(client, "!!document.querySelector('textarea[aria-label=\"聊天输入\"]')");
    responses.push("打包会话已就绪。");
    await submit("开始打包验收。");
    await waitForRenderer(
      client,
      "document.querySelector('[role=\"log\"]')?.textContent.includes('打包会话已就绪。') && !document.querySelector('[aria-label=\"停止当前任务\"]')",
    );
    sessionId = (await api("listSessions", { projectId })).sessions[0].id;
    const found = await tool("search_materials", {
      query: "灯塔守卫",
      title: "灯塔资料",
      limit: 3,
    });
    assert.match(found.text, /铜灯座/u);
    checks.push("packaged GGUF tokenizer and embedding worker", "local RAG tool");
    await tool(
      "write",
      { path: "chapter.md", content: "守卫发现了信。", expectedContentHash: null },
      { approval: true },
    );
    assert.equal(
      await readFile(path.join(output, "project", "manuscript", "chapter.md"), "utf8"),
      "守卫发现了信。",
    );
    checks.push("explicit approval and atomic manuscript write");
    await tool("web_search", { query: "灯塔历史", numResults: 3 });
    const fetched = await tool("fetch_content", { url: "https://93.184.216.34/article" });
    await tool("get_search_content", {
      responseId: fetched.details.responseId,
      urlIndex: 0,
      offset: 12000,
      limit: 400,
    });
    checks.push("packaged web plugin and its runtime dependencies", "native stored-content paging");
    const failed = await tool(
      "fetch_content",
      { url: "https://93.184.216.34/broken" },
      { expectedError: true },
    );
    assert.match(failed.text, /Web 工具执行失败/u);
    assert.ok(!failed.text.includes(output) && !failed.text.includes("web-search.json"));
    checks.push("safe upstream tool errors without internal paths or setup hints");
    summarizing = true;
    await api("compactSession", { projectId, sessionId, requestId: randomUUID() });
    summarizing = false;
    let before = await history();
    assert.ok(before.some((entry) => entry.type === "compaction"));
    checks.push("native session compaction");
    await capture("desktop.png");
    assert.deepEqual(await client.main.evaluate("packagedValidation.errors"), []);
    await api("closeProject");
    await client.main.evaluate(
      `packagedValidation.dialogs.push(${JSON.stringify(path.join(output, "project"))})`,
    );
    await api("chooseAndOpenProject");
    responses.push("退出前已确认。");
    await api("sendChatMessage", {
      projectId,
      sessionId,
      requestId: randomUUID(),
      prompt: "确认退出后可以继续本对话，不修改文件。",
    });
    before = await history();
    await client.stop();
    client = undefined;
    client = await startPackagedDesktop(executable, output, endpoint.url);
    await ready();
    assert.equal((await api("getProjectState")).project.id, projectId);
    assert.deepEqual(await history(), before);
    assert.equal((await api("getLlmApiSettings")).apiKeyConfigured, true);
    checks.push(
      "project close/open and active-project quit release write ownership",
      "same JSONL history and encrypted credential after restart",
    );
    assert.equal(responses.length, 0);
    assert.ok(requests.every((request) => request.model === "deepseek-v4-flash"));
    const report = {
      passed: true,
      executable,
      executableSha256: createHash("sha256")
        .update(await readFile(executable))
        .digest("hex"),
      checks,
      model: "local deterministic HTTP fixture",
      web: "fixed public transport fixtures",
      embedding: "real packaged GGUF on CPU",
      historyEntries: before.length,
      requestCount: requests.length,
    };
    await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      await client?.stop();
    } finally {
      endpoint.server.closeAllConnections();
      await new Promise((resolve) => endpoint.server.close(resolve));
      console.log(`Packaged desktop evidence: ${output}`);
    }
  }
}

run().catch(async (error) => {
  if (output) await writeFile(path.join(output, "error.log"), String(error.stack ?? error));
  console.error(error);
  process.exitCode = 1;
});
