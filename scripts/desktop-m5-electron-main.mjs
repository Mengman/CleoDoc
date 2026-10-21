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
    fixture = await createDesktopChatFixture();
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
    await capture("desktop.png");
    const history = await fixture.desktop.history(fixture.projectId, session.id);
    await fixture.runtime.close();
    await fixture.runtime.open(fixture.directory);
    assert.deepEqual(await fixture.desktop.history(fixture.projectId, session.id), history);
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
