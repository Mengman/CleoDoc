import { copyFile, mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createChatFixture, type ChatFixture } from "../../../test/pi-chat-fixture.js";
import { readSystemInstructions, SoftwareConfigService } from "../../config/src/index.js";
import { createPiSessionFixture } from "../../../test/pi-session-fixture.js";
import { checkpointSession, scanSessionFiles } from "./session-files.js";

const fixtures: ChatFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup() {
  const fixture = await createChatFixture();
  fixtures.push(fixture);
  return fixture;
}

describe("native pi session files", () => {
  it("aborts generation on project close and releases the write lock", async () => {
    // Verify project cancellation settles SDK work before a project can reopen.
    // 1. Hold a native prompt until its signal is cancelled.
    // 2. Close the project and observe the public cancellation result.
    // 3. Reopen the project to prove ownership was released.
    const fixture = await setup();
    const created = fixture.chat.create();
    let started = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    fixture.faux.setResponses([
      async (_context, options) => {
        started();
        await new Promise<void>((resolve) =>
          options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
    ]);
    const running = fixture.chat.send({ sessionId: created.id, text: "开始长任务" });
    const rejected = expect(running).rejects.toMatchObject({ code: "GENERATION_CANCELLED" });
    await ready;
    await fixture.service.close();
    await rejected;
    await fixture.service.open(fixture.directory);
  });

  it("preserves native turns, title and compaction when a closed project moves", async () => {
    // Verify native identity and complete history survive compaction and relocation.
    // 1. Generate real fake-backed turns and compact the same session.
    // 2. Move the closed project without rewriting its transcript.
    // 3. Reopen and continue from the native ID in the new working directory.
    const fixture = await setup();
    const created = fixture.chat.create();
    await fixture.chat.rename(created.id, "空 Session 的原生标题");
    expect((await fixture.chat.list()).sessions).toEqual([]);
    for (let turn = 0; turn < 5; turn++) {
      fixture.faux.setResponses([
        fauxAssistantMessage(`第${turn}轮：${"灯塔守卫发现线索。".repeat(100)}`),
      ]);
      await fixture.chat.send({ sessionId: created.id, text: `第${turn}轮` });
    }
    await fixture.chat.rename(created.id, "灯塔长篇");
    const count = (await fixture.chat.history(created.id)).filter(
      (entry) => entry.type === "message",
    ).length;
    fixture.faux.setResponses(
      Array.from({ length: 4 }, () => fauxAssistantMessage("保留灯塔与信件线索。")),
    );
    await fixture.chat.compact({ sessionId: created.id });
    const history = await fixture.chat.history(created.id);
    expect(history.filter((entry) => entry.type === "message")).toHaveLength(count);
    const manager = await fixture.manager(created.id);
    expect(manager.buildSessionContext().messages.length).toBeLessThan(count);
    const fileName = path.basename(manager.getSessionFile()!);
    const original = await readFile(manager.getSessionFile()!, "utf8");
    await fixture.service.close();
    const moved = path.join(fixture.root, "moved-project");
    await rename(fixture.directory, moved);
    const reopened = await fixture.service.open(moved);
    expect(await reopened.services!.chat.history(created.id)).toEqual(history);
    expect(await readFile(path.join(moved, ".cleo", "sessions", fileName), "utf8")).toBe(original);
    expect((await reopened.services!.chat.list()).sessions[0]?.title).toBe("灯塔长篇");
    fixture.faux.setResponses([fauxAssistantMessage("移动后继续创作。")]);
    expect((await reopened.services!.chat.send({ sessionId: created.id, text: "继续" })).text).toBe(
      "移动后继续创作。",
    );
  }, 30000);

  it("preserves damaged and foreign JSONL, rejects duplicate IDs and keeps healthy sessions usable", async () => {
    // Verify corrupt neighbors and ambiguous identities never bypass project isolation.
    // 1. Save one native session and create controlled damaged or foreign files.
    // 2. Check public discovery and history without modifying rejected originals.
    // 3. Duplicate the healthy ID and reject every ambiguous candidate.
    const fixture = await setup();
    const created = fixture.chat.create();
    fixture.faux.setResponses([fauxAssistantMessage("真实响应")]);
    await fixture.chat.send({ sessionId: created.id, text: "真实请求" });
    const manager = await fixture.manager(created.id);
    const original = await readFile(manager.getSessionFile()!, "utf8");
    const directory = path.dirname(manager.getSessionFile()!);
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
    for (const [name, text] of Object.entries(mutations))
      await writeFile(path.join(directory, `${name}.jsonl`), text);
    const list = await fixture.chat.list();
    expect(list.sessions.map((session) => session.id)).toEqual([created.id]);
    expect(list.invalid).toHaveLength(Object.keys(mutations).length);
    expect((await fixture.chat.history(created.id)).length).toBeGreaterThan(0);
    for (const [name, text] of Object.entries(mutations))
      expect(await readFile(path.join(directory, `${name}.jsonl`), "utf8")).toBe(text);
    await expect(fixture.chat.history("../outside")).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
    });
    await copyFile(manager.getSessionFile()!, path.join(directory, "duplicate.jsonl"));
    expect((await fixture.chat.list()).sessions).toEqual([]);
    await expect(fixture.chat.history(created.id)).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
    });
  });

  it("checkpoints sessions through a project directory alias without accepting a different directory", async () => {
    // Verify canonical project identity without weakening session directory isolation.
    // 1. Create a project root alias using a directory link (a junction on Windows).
    // 2. Persist a native session through the alias and verify its checkpoint.
    // 3. Reject an unrelated directory even when the transcript itself is valid.
    const fixture = await setup();
    const target = path.join(fixture.directory, "canonical-project");
    const root = path.join(fixture.directory, "project-alias");
    await mkdir(target);
    await symlink(target, root, process.platform === "win32" ? "junction" : "dir");
    const directory = path.join(root, ".cleo", "sessions");
    const projectId = fixture.runtime.project.manifest.id;
    const manager = SessionManager.create(root, directory);
    manager.appendCustomEntry("cleodoc-project", { schemaVersion: 1, projectId });
    manager.appendMessage({ role: "user", content: "通过项目别名保存", timestamp: Date.now() });
    await expect(checkpointSession(root, projectId, directory, manager)).resolves.toBeUndefined();
    const unrelated = path.join(root, "other-sessions");
    await mkdir(unrelated);
    await expect(checkpointSession(root, projectId, unrelated, manager)).rejects.toMatchObject({
      code: "IO_ERROR",
    });
  });

  it("checks complete native entries and rejects a transcript missing a saved message", async () => {
    // Verify branch projection and persistence checks against native data.
    // 1. Create two branches in a real native transcript.
    // 2. Confirm the current branch differs from the complete entry history.
    // 3. Remove one saved entry and reject memory that is ahead of disk.
    const fixture = await setup();
    const directory = path.join(fixture.directory, ".cleo", "sessions");
    const projectId = fixture.runtime.project.manifest.id;
    const manager = SessionManager.create(fixture.directory, directory);
    manager.appendCustomEntry("cleodoc-project", { schemaVersion: 1, projectId });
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
    await checkpointSession(fixture.directory, projectId, directory, manager);
    expect((await scanSessionFiles(fixture.directory, projectId, directory)).invalid).toEqual([]);
    const lines = (await readFile(manager.getSessionFile()!, "utf8")).trimEnd().split("\n");
    await writeFile(manager.getSessionFile()!, `${lines.slice(0, -1).join("\n")}\n`);
    await expect(
      checkpointSession(fixture.directory, projectId, directory, manager),
    ).rejects.toMatchObject({ code: "IO_ERROR" });
    const created = fixture.chat.create();
    fixture.faux.setResponses([fauxAssistantMessage("保存成功的起点")]);
    await fixture.chat.send({ sessionId: created.id, text: "正常开始" });
    const saved = await fixture.manager(created.id);
    const baseline = await readFile(saved.getSessionFile()!, "utf8");
    fixture.faux.setResponses([
      async () => {
        // Simulate a lost native write before the assistant response is appended.
        const lines = (await readFile(saved.getSessionFile()!, "utf8")).trimEnd().split("\n");
        await writeFile(saved.getSessionFile()!, `${lines.slice(0, -1).join("\n")}\n`);
        return fauxAssistantMessage("内存响应");
      },
    ]);
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "未落盘请求" }),
    ).rejects.toMatchObject({ code: "IO_ERROR" });
    await expect(fixture.chat.history(created.id)).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
    });
    await writeFile(saved.getSessionFile()!, baseline);
    fixture.faux.setResponses([fauxAssistantMessage("从已保存记录恢复")]);
    await fixture.chat.send({ sessionId: created.id, text: "恢复后继续" });
    expect(JSON.stringify(await fixture.chat.history(created.id))).not.toContain("未落盘请求");
  });

  it("refreshes explicit system and project instructions without ambient context files", async () => {
    // Verify explicit resource snapshots can refresh on an existing native host.
    // 1. Load default system and project instructions with ambient discovery disabled.
    // 2. Change the override and project instructions, then reload the same session.
    // 3. Reject an unreadable override instead of falling back.
    const fixture = await setup();
    const home = path.join(fixture.root, "instruction-home");
    await mkdir(home);
    const bundledFile = path.join(fixture.root, "system.md");
    await writeFile(bundledFile, "DEFAULT_SYSTEM_SENTINEL");
    await writeFile(path.join(home, "custom.md"), "CUSTOM_SYSTEM_SENTINEL");
    await writeFile(path.join(fixture.directory, "AGENTS.md"), "UNWANTED_CONTEXT");
    const config = new SoftwareConfigService({ environment: { CLEODOC_HOME: home } });
    const instructions = fixture.runtime.instructions;
    await instructions.save("PROJECT_FIRST", (await instructions.read()).contentHash);
    let snapshot = {
      system: await readSystemInstructions({
        bundledFile,
        homeDirectory: home,
        systemInstructionFile: null,
      }),
      project: (await instructions.read()).content,
    };
    const host = await createPiSessionFixture({
      root: fixture.root,
      cwd: fixture.directory,
      getInstructions: () => snapshot,
    });
    try {
      expect(host.session.systemPrompt).toContain("DEFAULT_SYSTEM_SENTINEL");
      expect(host.session.systemPrompt).toContain("PROJECT_FIRST");
      expect(host.session.systemPrompt).not.toContain("UNWANTED_CONTEXT");
      await config.saveSystemInstructionFile("custom.md");
      await instructions.save("PROJECT_NEXT", (await instructions.read()).contentHash);
      expect(host.session.systemPrompt).toContain("PROJECT_FIRST");
      snapshot = {
        system: await readSystemInstructions({
          bundledFile,
          homeDirectory: home,
          systemInstructionFile: (await config.load()).config.agent.systemInstructionFile,
        }),
        project: (await instructions.read()).content,
      };
      await host.session.reload();
      expect(host.session.systemPrompt).toContain("CUSTOM_SYSTEM_SENTINEL");
      expect(host.session.systemPrompt).toContain("PROJECT_NEXT");
      expect(host.session.systemPrompt).not.toContain("DEFAULT_SYSTEM_SENTINEL");
      await config.saveSystemInstructionFile("missing.md");
      await expect(
        readSystemInstructions({
          bundledFile,
          homeDirectory: home,
          systemInstructionFile: (await config.load()).config.agent.systemInstructionFile,
        }),
      ).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    } finally {
      host.session.dispose();
    }
  });
});
