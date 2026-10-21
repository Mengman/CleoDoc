import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_PROJECT_OPTIONS } from "../../../test/runtime-options.js";
import { readSystemInstructions, SoftwareConfigService } from "../../config/src/index.js";
import type { ProjectDatabase } from "../../database/src/index.js";
import { ProjectService } from "../../project/src/index.js";
import { createValidationHost } from "./pi-validation/host.js";
import { createSessionResources } from "./session-resources.js";
import { SessionStore } from "./session-store.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe("M2 native pi session storage", () => {
  // Verify that the operation M2 native pi session storage.
  it("aborts a bound native generation when the project closes and releases the write lock", async () => {
    // Verify project cancellation settles SDK work before storage and lock release.
    // 1. Hold a real native prompt inside a project-owned task until its signal is aborted.
    // 2. Close the project and observe cancellation instead of waiting for the provider forever.
    // 3. Reopen the same project to prove all resources and ownership were released.
    const fixture = await projectFixture();
    const store = fixture.runtime.services!;
    const manager = store.create();
    const host = await createValidationHost({
      root: fixture.root,
      cwd: fixture.runtime.project.root,
      manager,
    });
    let started = (): void => undefined;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    host.faux.setResponses([
      async (_context, options) => {
        started();
        await new Promise<void>((resolve) =>
          options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
    ]);
    const task = fixture.runtime.startTask(() =>
      store.run(manager, host.session, () => host.session.prompt("开始长任务")),
    );
    const rejected = expect(task.promise).rejects.toMatchObject({ code: "GENERATION_CANCELLED" });
    await requestStarted;
    await fixture.service.close();
    await rejected;
    expect(host.session.isStreaming).toBe(false);
    await fixture.service.open(fixture.runtime.project.root);
    await fixture.service.close();
  });

  it("persists real turns, title, cancellation and compaction, then resumes after moving the closed project", async () => {
    // Verify that the operation persists real turns, title, cancellation and compaction, then resumes after moving the closed project.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const fixture = await projectFixture();
    const store = fixture.runtime.services!;
    const manager = store.create();
    const id = manager.getSessionId();
    const host = await createValidationHost({
      root: fixture.root,
      cwd: fixture.runtime.project.root,
      manager,
    });
    const file = manager.getSessionFile()!;
    try {
      await store.rename(id, "空 Session 的原生标题");
      expect((await store.list()).sessions).toEqual([]);
      for (let turn = 0; turn < 5; turn++) {
        host.faux.setResponses([
          fauxAssistantMessage(`第${turn}轮正文：${"灯塔守卫发现线索。".repeat(100)}`),
        ]);
        await store.run(manager, host.session, () => host.session.prompt(`第${turn}轮。`));
      }
      await store.rename(id, "灯塔长篇");
      let started = (): void => undefined;
      const requestStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      host.faux.setResponses([
        async (_context, options) => {
          started();
          await new Promise<void>((resolve) =>
            options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
          );
          return fauxAssistantMessage("", { stopReason: "aborted" });
        },
      ]);
      const prompt = store.run(manager, host.session, () => host.session.prompt("取消这轮"));
      await requestStarted;
      await host.session.abort();
      await prompt;
      const count = manager.getBranch().filter((entry) => entry.type === "message").length;
      host.faux.setResponses([
        fauxAssistantMessage("保留守卫、灯塔与信件线索。"),
        fauxAssistantMessage("保留守卫、灯塔与信件线索。"),
      ]);
      await store.run(manager, host.session, () => host.session.compact("保留中文创作进度。"));
      expect(manager.getBranch().filter((entry) => entry.type === "message")).toHaveLength(count);
      expect(manager.buildSessionContext().messages.length).toBeLessThan(count);
      expect((await store.list()).sessions).toEqual([
        expect.objectContaining({ id, name: "灯塔长篇" }),
      ]);
    } finally {
      await fixture.service.close();
    }
    const original = await readFile(file, "utf8");
    const moved = path.join(fixture.root, "moved-project");
    await rename(fixture.runtime.project.root, moved);
    const reopened = await fixture.service.open(moved);
    const resumedStore = reopened.services!;
    const resumedManager = await resumedStore.resume(id);
    expect(resumedManager.getCwd()).toBe(moved);
    expect(resumedManager.getHeader()?.cwd).toBe(fixture.runtime.project.root);
    const next = await createValidationHost({
      root: fixture.root,
      cwd: moved,
      manager: resumedManager,
    });
    try {
      expect(next.session.isStreaming).toBe(false);
      expect(resumedManager.getSessionName()).toBe("灯塔长篇");
      expect(await readFile(resumedManager.getSessionFile()!, "utf8")).toBe(original);
      next.faux.setResponses([fauxAssistantMessage("移动后继续创作。")]);
      await resumedStore.run(resumedManager, next.session, () => next.session.prompt("继续"));
      expect(next.session.getLastAssistantText()).toBe("移动后继续创作。");
      expect(resumedManager.getSessionId()).toBe(id);
    } finally {
      await fixture.service.close();
    }
  }, 30_000);

  it("preserves damaged and foreign JSONL, rejects duplicate IDs and keeps healthy sessions usable", async () => {
    // Verify that the operation preserves damaged and foreign JSONL, rejects duplicate IDs and keeps healthy sessions usable.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const fixture = await projectFixture();
    const store = fixture.runtime.services!;
    const manager = store.create();
    manager.appendMessage({ role: "user", content: "真实请求", timestamp: Date.now() });
    await store.checkpoint(manager);
    const original = await readFile(manager.getSessionFile()!, "utf8");
    const mutations = {
      truncated: original.slice(0, -3),
      unterminated: original.trimEnd(),
      middle: original.replace(/\n/, "\n{broken}\n"),
      foreign: original.replace(
        fixture.runtime.project.manifest.id,
        "00000000-0000-4000-8000-000000000099",
      ),
      ownership: original
        .split("\n")
        .filter((line) => !line.includes('"cleodoc-project"'))
        .join("\n"),
      reference: original.replace('"parentId":null', '"parentId":"missing"'),
    };
    try {
      for (const [name, text] of Object.entries(mutations))
        await writeFile(path.join(store.directory, `${name}.jsonl`), text);
      const list = await store.list();
      expect(list.sessions.map((session) => session.id)).toEqual([manager.getSessionId()]);
      expect(list.invalid).toHaveLength(Object.keys(mutations).length);
      const resumed = await store.resume(manager.getSessionId());
      expect(resumed.getBranch().filter((entry) => entry.type === "message")).toHaveLength(1);
      for (const [name, text] of Object.entries(mutations))
        expect(await readFile(path.join(store.directory, `${name}.jsonl`), "utf8")).toBe(text);
      await expect(store.resume("../outside")).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
      await copyFile(manager.getSessionFile()!, path.join(store.directory, "duplicate.jsonl"));
      expect((await store.list()).sessions).toEqual([]);
      await expect(store.resume(manager.getSessionId())).rejects.toMatchObject({
        code: "SESSION_NOT_FOUND",
      });
    } finally {
      await fixture.service.close();
    }
  });

  it("keeps branch history separate from model context and stops an instance whose persistence fails", async () => {
    // Verify that the operation keeps branch history separate from model context and stops an instance whose persistence fails.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const fixture = await projectFixture();
    const store = fixture.runtime.services!;
    const manager = store.create();
    const root = manager.appendMessage({
      role: "user",
      content: "共同起点",
      timestamp: Date.now(),
    });
    manager.appendMessage({ role: "user", content: "旧分支", timestamp: Date.now() });
    manager.branch(root);
    manager.appendMessage({ role: "user", content: "当前分支", timestamp: Date.now() });
    expect(manager.getBranch().filter((entry) => entry.type === "message")).toHaveLength(2);
    expect(manager.getEntries().filter((entry) => entry.type === "message")).toHaveLength(3);
    const host = await createValidationHost({
      root: fixture.root,
      cwd: fixture.runtime.project.root,
      manager,
    });
    try {
      host.faux.setResponses([fauxAssistantMessage("保存测试")]);
      await expect(
        store.run(manager, host.session, async () => {
          await host.session.prompt("生成一次");
          const lines = (await readFile(manager.getSessionFile()!, "utf8")).trimEnd().split("\n");
          await writeFile(manager.getSessionFile()!, `${lines.slice(0, -1).join("\n")}\n`);
        }),
      ).rejects.toMatchObject({ code: "IO_ERROR" });
      await expect(
        store.run(manager, host.session, () => host.session.prompt("不得从内存继续")),
      ).rejects.toMatchObject({ code: "SESSION_INVALID" });
      expect(host.session.isStreaming).toBe(false);
    } finally {
      await fixture.service.close();
    }
  });

  it("uses explicit system/project snapshots and refreshes only for the next generation", async () => {
    // Verify that the operation uses explicit system/project snapshots and refreshes only for the next generation.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const fixture = await projectFixture();
    const store = fixture.runtime.services!;
    const home = path.join(fixture.root, "home");
    await mkdir(home);
    const bundledFile = path.join(fixture.root, "system.md");
    await writeFile(bundledFile, "DEFAULT_SYSTEM_SENTINEL");
    await writeFile(path.join(home, "custom.md"), "CUSTOM_SYSTEM_SENTINEL");
    await writeFile(path.join(fixture.runtime.project.root, "AGENTS.md"), "UNWANTED_CONTEXT");
    const config = new SoftwareConfigService({ environment: { CLEODOC_HOME: home } });
    const instructions = fixture.runtime.instructions;
    await instructions.save("PROJECT_FIRST", (await instructions.read()).contentHash);
    let resources: Awaited<ReturnType<typeof createSessionResources>> | undefined;
    const manager = store.create();
    const host = await createValidationHost({
      root: fixture.root,
      cwd: fixture.runtime.project.root,
      manager,
      resources: async (settingsManager, agentDir) => {
        // Build and inspect isolated fixtures for the public behavior.
        resources = await createSessionResources({
          cwd: fixture.runtime.project.root,
          agentDir,
          settingsManager,
          instructions: {
            readProject: () => instructions.read(),
            readSystem: async () =>
              readSystemInstructions({
                bundledFile,
                homeDirectory: home,
                systemInstructionFile: (await config.load()).config.agent.systemInstructionFile,
              }),
          },
        });
        return resources.loader;
      },
    });
    try {
      expect(host.session.systemPrompt).toContain("DEFAULT_SYSTEM_SENTINEL");
      expect(host.session.systemPrompt).toContain("PROJECT_FIRST");
      expect(host.session.systemPrompt).not.toContain("UNWANTED_CONTEXT");
      await config.saveSystemInstructionFile("custom.md");
      await instructions.save("PROJECT_NEXT", (await instructions.read()).contentHash);
      expect(host.session.systemPrompt).toContain("PROJECT_FIRST");
      await resources!.refresh();
      await host.session.reload();
      expect(host.session.systemPrompt).toContain("CUSTOM_SYSTEM_SENTINEL");
      expect(host.session.systemPrompt).toContain("PROJECT_NEXT");
      expect(host.session.systemPrompt).not.toContain("DEFAULT_SYSTEM_SENTINEL");
      host.faux.setResponses([fauxAssistantMessage("指令已应用")]);
      await store.run(manager, host.session, () => host.session.prompt("开始"));
      await config.saveSystemInstructionFile("missing.md");
      await expect(resources!.refresh()).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    } finally {
      await fixture.service.close();
    }
  });
});

async function projectFixture() {
  // Open the actual project lifecycle with a native session adapter and deterministic material policy.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m2-session-"));
  directories.push(root);
  const service = new ProjectService<ProjectDatabase, SessionStore>({
    ...TEST_PROJECT_OPTIONS,
    openServices: (runtime) =>
      SessionStore.open(runtime.project.root, runtime.project.manifest.id, runtime.signal),
  });
  const runtime = await service.createAndOpen(path.join(root, "project"));
  return { root, service, runtime };
}
