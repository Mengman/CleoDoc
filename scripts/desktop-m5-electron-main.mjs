import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { Buffer } from "node:buffer";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";
import { app, BrowserWindow } from "electron";

const output = process.argv[2];
const webMode = process.argv[3] === "--web";
if (!output) throw new Error("Missing validation output directory");
mkdirSync(path.join(output, "user-data"), { recursive: true });
app.setPath("userData", path.join(output, "user-data"));
app.commandLine.appendSwitch("disable-gpu");

let fixture;
let window;
app.whenReady().then(async () => {
  // Verify real desktop interaction against isolated native sessions and fake model inference.
  // 1. Assemble production IPC and preload with a synthetic project and material index.
  // 2. Drive authorization, file refresh, title editing and parallel sessions through the UI.
  // 3. Capture evidence, verify reopening and release all sample resources.
  try {
    const {
      createDesktopChatFixture,
      fauxAssistantMessage,
      fauxToolCall,
      initializeSoftwareConfig,
      DesktopCredentialStore,
      DesktopLlmSettingsService,
      registerDesktopIpc,
    } = await import(pathToFileURL(path.join(output, "adapters.mjs")).href);
    fixture = await createDesktopChatFixture({
      webEnabled: webMode,
      agentDir: path.join(output, "pi"),
    });
    await initializeSoftwareConfig({
      environment: { CLEODOC_HOME: path.join(fixture.root, "home") },
    });
    const credentials = new DesktopCredentialStore(path.join(fixture.root, "test-key.bin"), {
      isAvailable: async () => true,
      encrypt: async (value) => Buffer.from(value),
      decrypt: async (value) => ({ result: value.toString(), shouldReEncrypt: false }),
    });
    window = new BrowserWindow({
      show: false,
      width: 1440,
      height: 1000,
      webPreferences: {
        preload: path.resolve("out/preload/index.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    const rendererErrors = [];
    window.webContents.on("console-message", (_event, _level, message) => {
      if (message.includes("Error") || message.includes("Uncaught")) rendererErrors.push(message);
    });
    registerDesktopIpc(
      fixture.runtime,
      new DesktopLlmSettingsService(credentials),
      fixture.desktop,
      () => window,
      () => "light",
      () => ({ preference: "light", theme: "light" }),
      async () => ({ preference: "light", theme: "light" }),
    );
    const material = path.join(fixture.root, "灯塔资料.md");
    await writeFile(material, "灯塔守卫凌晨换灯，信件藏在铜灯座下。");
    await fixture.runtime.importMaterial(material);
    fixture.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("search_materials", { query: "灯塔守卫", title: "灯塔资料", limit: 3 }),
      ),
      fauxAssistantMessage(
        fauxToolCall("write", {
          path: "chapter.md",
          content: "守卫发现了信。",
          expectedContentHash: null,
        }),
      ),
      fauxAssistantMessage("正文已保存。"),
    ]);
    await window.loadFile(path.resolve("out/renderer/index.html"));
    await until(`!!document.querySelector('textarea[aria-label="聊天输入"]')`);
    await submit("查询灯塔资料并保存第一章。");
    await until(
      `document.querySelector('[aria-label="工具授权"]')?.textContent.includes('manuscript/chapter.md')`,
    );
    await capture("approval.png");
    await clickText("本次允许");
    await until(
      `document.querySelector('[role="log"]')?.textContent.includes('正文已保存。') && !document.querySelector('[aria-label="停止当前任务"]')`,
    );
    assert.equal((await fixture.project.documents.read("chapter.md")).content, "守卫发现了信。");
    await until(
      `!![...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'chapter.md')`,
    );
    await clickText("chapter.md");
    await until(
      `document.querySelector('.document-workspace')?.textContent.includes('守卫发现了信。')`,
    );
    const original = await fixture.project.documents.read("chapter.md");
    fixture.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("edit", {
          path: "chapter.md",
          expectedContentHash: original.summary.contentHash,
          edits: [{ oldText: "守卫发现了信。", newText: "守卫读完了信。" }],
        }),
      ),
      fauxAssistantMessage("更新完成。"),
    ]);
    await submit("修改第一章。");
    await until(`!!document.querySelector('[aria-label="工具授权"]')`);
    await clickText("本次允许");
    await until(
      `document.querySelector('.document-workspace')?.textContent.includes('守卫读完了信。') && !document.querySelector('[aria-label="停止当前任务"]')`,
    );
    await clickLabel("重命名对话");
    await window.webContents.executeJavaScript(
      `(() => { const input = document.querySelector('[aria-label="对话标题"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, 'M5 验收对话'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await clickText("保存");
    await until(
      `document.querySelector('[role="log"]') && document.querySelector('aside h2')?.textContent.includes('M5 验收对话')`,
    );
    await clickText("设置");
    await until(`!!document.querySelector('[aria-label="模型"]')`);
    await clickText("作品");
    await until(`document.querySelector('aside h2')?.textContent.includes('M5 验收对话')`);
    const session = (await fixture.desktop.listSessions(fixture.projectId)).sessions.find(
      (item) => item.title === "M5 验收对话",
    );
    let started = () => undefined;
    const ready = new Promise((resolve) => {
      started = resolve;
    });
    fixture.faux.setResponses([
      async (_context, options) => {
        started();
        await new Promise((resolve) =>
          options.signal.addEventListener("abort", resolve, { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
      fauxAssistantMessage("B 独立任务已完成。"),
    ]);
    await submit("A 长任务。");
    await ready;
    await clickLabel("返回对话列表");
    await submit("B 独立委托。");
    await until(
      `document.querySelector('[role="log"]')?.textContent.includes('B 独立任务已完成。') && !document.querySelector('[aria-label="停止当前任务"]')`,
    );
    await clickLabel("返回对话列表");
    await until(
      `document.querySelector('button[data-session-id="${session.id}"]')?.textContent.includes('运行中')`,
    );
    await window.webContents.executeJavaScript(
      `document.querySelector('button[data-session-id="${session.id}"]').click()`,
    );
    await clickLabel("停止当前任务");
    await until(
      `!document.querySelector('[aria-label="停止当前任务"]') && document.querySelector('[role="log"]')?.textContent.includes('A 长任务。')`,
    );
    if (webMode) await verifyWebTools(fauxAssistantMessage, fauxToolCall, session.id);
    await capture("desktop.png");
    const history = await fixture.desktop.history(fixture.projectId, session.id);
    await fixture.runtime.close();
    await fixture.runtime.open(fixture.directory);
    // JSONL omits optional metadata fields whose in-memory value is undefined.
    assert.deepEqual(
      JSON.parse(JSON.stringify(await fixture.desktop.history(fixture.projectId, session.id))),
      JSON.parse(JSON.stringify(history)),
    );
    assert.equal(
      (await fixture.desktop.listSessions(fixture.projectId)).sessions[0].title,
      "M5 验收对话",
    );
    assert.deepEqual(rendererErrors, []);
    await writeFile(
      path.join(output, "report.json"),
      JSON.stringify(
        {
          passed: true,
          checks: [
            "real preload and IPC",
            "material RAG",
            "explicit approval",
            "native write and edit",
            "opened manuscript refresh",
            "title update",
            "settings navigation retention",
            "project reopen",
            "parallel sessions in UI",
            "independent stop control",
            ...(webMode
              ? [
                  "public web search in UI",
                  "native HTML extraction in UI",
                  "stored web continuation in UI",
                ]
              : []),
          ],
          historyEntries: history.length,
        },
        null,
        2,
      ),
    );
    await fixture.close();
    window.destroy();
    app.exit(0);
  } catch (error) {
    console.error(error);
    await writeFile(path.join(output, "error.log"), String(error.stack ?? error));
    if (window && !window.isDestroyed())
      await writeFile(
        path.join(output, "failure.png"),
        (await window.webContents.capturePage()).toPNG(),
      ).catch(() => undefined);
    await fixture?.close().catch(() => undefined);
    app.exit(1);
  }
});

async function capture(name) {
  // Capture a fully painted hidden window after fonts and animation frames settle.
  await window.webContents.executeJavaScript(
    `document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))`,
  );
  await writeFile(
    path.join(output, name),
    (
      await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    ).toPNG(),
  );
}

async function until(expression) {
  // Bound each observable UI step and keep the failed expression in the validation evidence.
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (await window.webContents.executeJavaScript(`Boolean(${expression})`)) return;
    await setTimeout(50);
  }
  throw new Error(`Timed out: ${expression}`);
}
async function clickText(text) {
  // Find the intended visible button and use the browser's normal click dispatch.
  await until(
    `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`,
  );
  await window.webContents.executeJavaScript(
    `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled).click()`,
  );
}
async function clickLabel(label) {
  await window.webContents.executeJavaScript(
    `document.querySelector('[aria-label="${label}"]').click()`,
  );
}
async function submit(text) {
  // Update the controlled textarea before submitting through its actual form.
  await window.webContents.executeJavaScript(
    `(() => { const input = document.querySelector('textarea[aria-label="聊天输入"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input, ${JSON.stringify(text)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
  );
  await until(`!document.querySelector('[aria-label="发送消息"]').disabled`);
  await window.webContents.executeJavaScript(
    `document.querySelector('textarea[aria-label="聊天输入"]').form.requestSubmit()`,
  );
}

async function verifyWebTools(assistant, toolCall, sessionId) {
  // Exercise the real extension through the renderer while replacing external transport only.
  // 1. Provide public search and HTML fixtures through the upstream Exa and fetch adapters.
  // 2. Submit search and page-reading turns through the actual controlled composer.
  // 3. Read the native response reference and retrieve its next page without approval.
  const url = "https://93.184.216.34/article";
  globalThis.fetch = async (input) => {
    // Supply deterministic upstream HTTP data inside the actual Electron process.
    // 1. Return a cited result from the Exa MCP endpoint.
    // 2. Return a substantial article for the public page destination.
    // 3. Reject every unplanned external request.
    if (String(input).startsWith("https://mcp.exa.ai/mcp"))
      return globalThis.Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                results: [{ title: "灯塔公开资料", url, text: "灯塔历史与航海记录" }],
              }),
            },
          ],
        },
      });
    if (String(input) === url)
      return new globalThis.Response(
        `<html><head><title>灯塔公开资料</title></head><body><article><h1>灯塔公开资料</h1><p>${"守卫在暴风雨前收到一封信。".repeat(400)}</p></article></body></html>`,
        { headers: { "content-type": "text/html" } },
      );
    throw new Error("Unexpected web validation request");
  };
  fixture.faux.setResponses([
    assistant(toolCall("web_search", { query: "灯塔历史" })),
    assistant("网页搜索验证完成。"),
  ]);
  await submit("搜索灯塔公开资料。");
  await until(
    `document.querySelector('[role="log"]')?.textContent.includes('网页搜索验证完成。') && !document.querySelector('[aria-label="停止当前任务"]')`,
  );
  fixture.faux.setResponses([
    assistant(toolCall("fetch_content", { url })),
    assistant("网页正文读取完成。"),
  ]);
  await submit("读取搜索结果的网页正文。");
  await until(
    `document.querySelector('[role="log"]')?.textContent.includes('网页正文读取完成。') && !document.querySelector('[aria-label="停止当前任务"]')`,
  );
  const history = await fixture.desktop.history(fixture.projectId, sessionId);
  const fetched = history.findLast(
    (entry) =>
      entry.type === "message" && entry.role === "tool" && entry.toolName === "fetch_content",
  );
  assert.equal(fetched?.isError, false);
  assert.match(fetched.text, /灯塔公开资料/u);
  fixture.faux.setResponses([
    assistant(
      toolCall("get_search_content", {
        responseId: fetched.details.responseId,
        urlIndex: 0,
        offset: 1200,
        limit: 400,
      }),
    ),
    assistant("网页后续内容读取完成。"),
  ]);
  await submit("继续读取网页后面的内容。");
  await until(
    `document.querySelector('[role="log"]')?.textContent.includes('网页后续内容读取完成。') && !document.querySelector('[aria-label="停止当前任务"]')`,
  );
  assert.equal(
    await window.webContents.executeJavaScript(
      `document.querySelectorAll('button[title*="本次程序运行期间"]').length`,
    ),
    0,
  );
  const continued = (await fixture.desktop.history(fixture.projectId, sessionId))
    .filter((entry) => entry.type === "message" && entry.role === "tool")
    .at(-1);
  assert.equal(continued?.toolName, "get_search_content");
  assert.equal(continued.isError, false);
  assert.match(continued.text, /暴风雨/u);
  assert.equal(
    await window.webContents.executeJavaScript(`(() => {
      const summaries = [...document.querySelectorAll('[role="log"] details > summary')];
      return [["web_search", "${url}"], ["fetch_content", "灯塔公开资料"], ["get_search_content", "暴风雨"]].every(([name, text]) => {
        const summary = summaries.find((item) => item.textContent.trim() === "工具结果：" + name);
        if (!summary) return false;
        summary.parentElement.open = true;
        const content = summary.parentElement.querySelector('pre');
        return content?.getBoundingClientRect().height > 0 && content.textContent.includes(text);
      });
    })()`),
    true,
  );
  await capture("web.png");
}
