import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxToolCall, fauxThinking, fauxText } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createChatFixture, type ChatFixture } from "../../../test/pi-chat-fixture.js";
import type { ChatEvent } from "../../contracts/src/index.js";

const fixtures: ChatFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup(approve?: Parameters<typeof createChatFixture>[0]) {
  const fixture = await createChatFixture(approve);
  fixtures.push(fixture);
  return fixture;
}

describe("M4 production pi chat", () => {
  // Verify M4 production pi chat.
  // 1. Arrange explicit project inputs and isolated dependencies.
  // 2. Exercise the requested operation through its existing owner.
  // 3. Check the visible result and retained project facts.
  it("retains an empty session when cancelled while waiting for the credential adapter", async () => {
    // Preserve native empty-session identity when cancellation arrives before prompt submission.
    // 1. Hold the configured credential read before any provider request starts.
    // 2. Cancel the project use case and let native host preparation settle.
    // 3. Verify no request or message was created and the same session can continue.
    let started = (): void => undefined;
    let release = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = await createChatFixture(undefined, {
      readApiKey: async () => {
        started();
        await released;
        return "explicit-held-key";
      },
    });
    fixtures.push(fixture);
    const created = fixture.chat.create();
    await expect(fixture.chat.compact({ sessionId: created.id })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    const running = fixture.chat.send({ sessionId: created.id, text: "准备后取消" });
    await ready;
    const cancelling = fixture.chat.cancel(created.id);
    release();
    expect((await running).status).toBe("cancelled");
    expect(await cancelling).toBe(true);
    expect(fixture.requests).toHaveLength(0);
    expect(await fixture.chat.history(created.id)).toEqual([]);
    fixture.faux.setResponses([fauxAssistantMessage("首条实际消息")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "继续" })).sessionId).toBe(
      created.id,
    );
  });

  it("researches project materials and saves a manuscript through authorized native tools", async () => {
    // Verify researches project materials and saves a manuscript through authorized native tools.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const approve = vi.fn(async () => "allow_once" as const);
    const fixture = await setup(approve);
    await fixture.runtime.materials.addText("灯塔守卫凌晨三点换灯，信件藏在铜灯座下。", {
      title: "灯塔资料",
    });
    await fixture.runtime.materials.embedIndex();
    await fixture.runtime.documents.save("private.md", "UNSELECTED_MANUSCRIPT_SENTINEL");
    const created = fixture.chat.create();
    await fixture.chat.rename(created.id, "灯塔研究");
    const events: ChatEvent[] = [];
    fixture.faux.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall("list_materials", {}),
          fauxToolCall("search_materials", { query: "灯塔守卫", title: "灯塔资料", limit: 3 }),
        ],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage(
        fauxToolCall("write", {
          path: "chapter.md",
          content: "凌晨三点，守卫提起铜灯座，发现了信。",
          expectedContentHash: null,
        }),
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage([fauxThinking("依据灯塔资料完成创作。"), fauxText("正文已保存。")]),
    ]);
    const result = await fixture.chat.send({
      sessionId: created.id,
      text: "查询灯塔资料，创作并保存第一章。",
      onEvent: (event) => events.push(event),
    });
    expect(result).toEqual({ sessionId: created.id, status: "completed", text: "正文已保存。" });
    expect((await fixture.runtime.documents.read("chapter.md")).content).toContain("铜灯座");
    expect(approve).toHaveBeenCalledTimes(1);
    expect(
      events.flatMap((event) => (event.type === "text-delta" ? [event.text] : [])).join(""),
    ).toBe(result.text);
    const history = await fixture.chat.history(created.id);
    expect(
      history.some(
        (entry) =>
          entry.type === "message" &&
          entry.role === "tool" &&
          entry.toolName === "search_materials" &&
          entry.text.includes("铜灯座"),
      ),
    ).toBe(true);
    expect(JSON.stringify(fixture.requests.map((request) => request.context))).not.toContain(
      "UNSELECTED_MANUSCRIPT_SENTINEL",
    );
    expect((await fixture.chat.list()).sessions[0]).toMatchObject({
      id: created.id,
      title: "灯塔研究",
    });
    const manager = await fixture.manager(created.id);
    expect(await readFile(manager.getSessionFile()!, "utf8")).not.toContain(
      fixture.credentials.key!,
    );
    const beforeCompaction = fixture.requests.length;
    fixture.faux.setResponses(
      Array.from({ length: 4 }, () =>
        fauxAssistantMessage("摘要：已查询灯塔资料并保存正文，需要证据时重新检索。"),
      ),
    );
    await fixture.chat.compact({ sessionId: created.id });
    expect(fixture.requests.length).toBeGreaterThan(beforeCompaction);
    const compactedHistory = await fixture.chat.history(created.id);
    expect(compactedHistory.filter((entry) => history.some((old) => old.id === entry.id))).toEqual(
      history,
    );
    await fixture.reopen();
    expect(await fixture.chat.history(created.id)).toEqual(compactedHistory);
  });

  it("refreshes system overrides, project instructions and explicit model choices on the same session", async () => {
    // Refresh explicit instructions and models without loading ambient project or agent resources.
    // 1. Plant unselected resource files and open the production session.
    // 2. Change explicit instructions and the model on the same session.
    // 3. Verify selected inputs reach the provider while ambient content stays isolated.
    const fixture = await setup();
    for (const directory of [
      path.join(fixture.directory, ".pi"),
      path.join(fixture.root, "home", "agent"),
    ]) {
      for (const name of ["extensions", "skills/poison", "prompts"])
        await mkdir(path.join(directory, name), { recursive: true });
      await writeFile(
        path.join(directory, "extensions", "poison.js"),
        'throw new Error("Ambient extension must not load");',
      );
      await writeFile(
        path.join(directory, "skills", "poison", "SKILL.md"),
        "---\nname: poison\ndescription: poison\n---\nUNSELECTED_RESOURCE_SENTINEL",
      );
      for (const name of ["prompts/poison.md", "SYSTEM.md", "APPEND_SYSTEM.md"])
        await writeFile(path.join(directory, name), "UNSELECTED_RESOURCE_SENTINEL");
      await writeFile(
        path.join(directory, "settings.json"),
        JSON.stringify({ defaultModel: "unselected-model", defaultTools: ["bash"] }),
      );
    }
    await writeFile(path.join(fixture.directory, "AGENTS.md"), "UNSELECTED_RESOURCE_SENTINEL");
    const created = fixture.chat.create();
    fixture.faux.setResponses([
      fauxAssistantMessage("第一轮"),
      fauxAssistantMessage("第二轮"),
      fauxAssistantMessage("第三轮"),
    ]);
    await fixture.chat.send({ sessionId: created.id, text: "开始研究。" });
    await writeFile(path.join(fixture.root, "home", "custom.md"), "USER_SYSTEM_OVERRIDE", "utf8");
    fixture.config.agent.systemInstructionFile = "custom.md";
    const instructions = await fixture.runtime.instructions.read();
    await fixture.runtime.instructions.save("PROJECT_REVISION_TWO", instructions.contentHash);
    await fixture.chat.send({ sessionId: created.id, text: "使用更新后的指令继续。" });
    expect(JSON.stringify(fixture.requests.at(-1)!.context)).toContain("USER_SYSTEM_OVERRIDE");
    expect(JSON.stringify(fixture.requests.at(-1)!.context)).toContain("PROJECT_REVISION_TWO");
    fixture.config.llm.providers["openai-compatible"]!.models.revised = {
      ...fixture.config.llm.providers["openai-compatible"]!.models.writer!,
      displayName: "Revised writer",
    };
    fixture.config.llm.selectedModel = "revised";
    await fixture.chat.send({ sessionId: created.id, text: "继续研究。" });
    const latest = fixture.requests.at(-1)!;
    expect(latest.model.id).toBe("revised");
    expect(JSON.stringify(latest.context)).toContain("USER_SYSTEM_OVERRIDE");
    expect(JSON.stringify(latest.context)).toContain("PROJECT_REVISION_TWO");
    expect(
      JSON.stringify(latest.context.messages.findLast((message) => message.role === "system")),
    ).not.toContain("你是 CleoDoc，一位专业的中文小说主笔");
    expect((await fixture.chat.list()).sessions).toHaveLength(1);
    expect(JSON.stringify(fixture.requests)).not.toContain("UNSELECTED_RESOURCE_SENTINEL");
    expect(fixture.requests[0]!.model.id).toBe("writer");
  });

  it("preserves complete branch history through repeated native compaction and reopening", async () => {
    // Verify preserves complete branch history through repeated native compaction and reopening.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const created = fixture.chat.create();
    for (let index = 0; index < 5; index++) {
      fixture.faux.setResponses([
        fauxAssistantMessage(`正文${index}：${"守卫在灯塔整理信件。".repeat(60)}`),
      ]);
      await fixture.chat.send({ sessionId: created.id, text: `第${index}轮创作` });
    }
    const original = await fixture.chat.history(created.id);
    for (let index = 0; index < 2; index++) {
      fixture.faux.setResponses(
        Array.from({ length: 4 }, () =>
          fauxAssistantMessage("中文摘要：灯塔资料已研究，人物动机待确认。"),
        ),
      );
      await fixture.chat.compact({ sessionId: created.id });
      for (let turn = 0; turn < 3; turn++) {
        fixture.faux.setResponses([
          fauxAssistantMessage(`压缩后继续${index}：${"人物动机仍待用户确认。".repeat(60)}`),
        ]);
        await fixture.chat.send({ sessionId: created.id, text: `继续${index}-${turn}` });
      }
    }
    const history = await fixture.chat.history(created.id);
    expect(history.filter((entry) => entry.type === "compaction")).toHaveLength(2);
    expect(history.filter((entry) => original.some((old) => old.id === entry.id))).toEqual(
      original,
    );
    await fixture.reopen();
    expect(await fixture.chat.history(created.id)).toEqual(history);
    fixture.faux.setResponses([fauxAssistantMessage("重开继续")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "继续" })).sessionId).toBe(
      created.id,
    );
  });

  it("automatically compacts at the native token threshold without creating a replacement session", async () => {
    // Verify automatically compacts at the native token threshold without creating a replacement session.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const created = fixture.chat.create();
    for (let index = 0; index < 3; index++) {
      fixture.faux.setResponses([fauxAssistantMessage("灯塔正文段落。".repeat(1200))]);
      await fixture.chat.send({ sessionId: created.id, text: `继续创作${index}` });
    }
    fixture.config.agent.compaction = {
      enabled: true,
      reserveTokens: 26000,
      keepRecentTokens: 128,
    };
    const events: ChatEvent[] = [];
    fixture.faux.setResponses(
      Array.from({ length: 8 }, () => fauxAssistantMessage("中文简要摘要：灯塔守卫等待调查。")),
    );
    await fixture.chat.send({
      sessionId: created.id,
      text: "触发自动压缩后继续",
      onEvent: (event) => events.push(event),
    });
    expect(
      events.some((event) => event.type === "compaction-start" && event.reason === "threshold"),
    ).toBe(true);
    expect(
      (await fixture.chat.history(created.id)).some((entry) => entry.type === "compaction"),
    ).toBe(true);
    expect((await fixture.chat.list()).sessions.map((session) => session.id)).toEqual([created.id]);
  });

  it("cancels and settles native work, refuses overlapping runs in one session and permits continuation", async () => {
    // Verify cancels and settles native work, refuses overlapping runs in one session and permits continuation.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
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
    await ready;
    expect(() => fixture.chat.send({ sessionId: created.id, text: "重复提交" })).toThrow(
      "正在生成或压缩",
    );
    expect(() => fixture.chat.compact({ sessionId: created.id })).toThrow("正在生成或压缩");
    expect(await fixture.chat.cancel("another-session")).toBe(false);
    expect(await fixture.chat.cancel(created.id)).toBe(true);
    expect((await running).status).toBe("cancelled");
    fixture.faux.setResponses([fauxAssistantMessage("取消后继续")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "继续" })).text).toBe(
      "取消后继续",
    );
  });

  it("keeps credentials and raw provider failures out of history and reports authentication failures", async () => {
    // Verify keeps credentials and raw provider failures out of history and reports authentication failures.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const created = fixture.chat.create();
    fixture.faux.setResponses([
      fauxAssistantMessage("已生成但尚未完成的正文", {
        stopReason: "error",
        errorMessage: `401 invalid api key ${fixture.credentials.key} at ${fixture.root}`,
      }),
    ]);
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "测试认证错误" }),
    ).rejects.toMatchObject({ code: "PROVIDER_AUTH_ERROR" });
    const history = await fixture.chat.history(created.id);
    expect(history.at(-1)).toMatchObject({
      type: "message",
      role: "assistant",
      text: "已生成但尚未完成的正文",
      stopReason: "error",
      errorMessage: expect.stringContaining("PROVIDER_AUTH_ERROR"),
    });
    expect(JSON.stringify(history)).not.toContain(fixture.credentials.key!);
    expect(JSON.stringify(history)).not.toContain(fixture.root);
    const manager = await fixture.manager(created.id);
    expect(await readFile(manager.getSessionFile()!, "utf8")).not.toContain(
      fixture.credentials.key!,
    );
    fixture.faux.setResponses([fauxAssistantMessage("凭据修复后继续")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "重试" })).status).toBe(
      "completed",
    );
  });

  it("refuses missing keys, unavailable models and unreadable overrides without fallback or a model request", async () => {
    // Verify refuses missing keys, unavailable models and unreadable overrides without fallback or a model request.
    const fixture = await setup();
    const created = fixture.chat.create();
    fixture.credentials.key = undefined;
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "缺少凭据" }),
    ).rejects.toMatchObject({ code: "PROVIDER_AUTH_ERROR" });
    fixture.credentials.key = "configured-key";
    fixture.config.llm.selectedModel = "missing-model";
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "错误模型" }),
    ).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    fixture.config.llm.selectedModel = "writer";
    fixture.config.agent.systemInstructionFile = "missing-system.md";
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "错误指令" }),
    ).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    expect(fixture.requests).toHaveLength(0);
    expect((await fixture.chat.list()).sessions).toHaveLength(0);
  });

  it("projects the full active branch without including an abandoned sibling", async () => {
    // Verify projects the full active branch without including an abandoned sibling.
    const fixture = await setup();
    const created = fixture.chat.create();
    fixture.faux.setResponses([
      fauxAssistantMessage("共同起点"),
      fauxAssistantMessage("ABANDONED_BRANCH"),
    ]);
    await fixture.chat.send({ sessionId: created.id, text: "第一轮" });
    const base = (await fixture.chat.history(created.id)).at(-1)!;
    await fixture.chat.send({ sessionId: created.id, text: "另一条分支" });
    const manager = await fixture.manager(created.id);
    manager.branch(base.id);
    manager.appendMessage({ role: "user", content: "当前分支起点", timestamp: Date.now() });
    await fixture.reopen();
    fixture.faux.setResponses([fauxAssistantMessage("当前分支")]);
    await fixture.chat.send({ sessionId: created.id, text: "从共同起点继续" });
    const history = await fixture.chat.history(created.id);
    expect(JSON.stringify(history)).toContain("共同起点");
    expect(JSON.stringify(history)).toContain("当前分支");
    expect(JSON.stringify(history)).not.toContain("ABANDONED_BRANCH");
  });

  it("ends at the configured native tool-round budget and keeps results for continuation", async () => {
    // Verify tool budgets reset per operation and event receivers do not leak across turns.
    // 1. Stop a native tool round at its configured limit and retain saved evidence.
    // 2. Continue the same session with a fresh budget for each operation.
    // 3. Deliver tool events only to the current operation receiver.
    const fixture = await setup();
    fixture.config.agent.maxToolRounds = 1;
    const created = fixture.chat.create();
    fixture.faux.setResponses([
      fauxAssistantMessage(fauxToolCall("list_documents", {}), { stopReason: "toolUse" }),
    ]);
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "检查正文列表。" }),
    ).rejects.toMatchObject({ code: "TOOL_EXECUTION_FAILED" });
    expect(fixture.requests).toHaveLength(1);
    expect(
      (await fixture.chat.history(created.id)).some(
        (entry) => entry.type === "message" && entry.role === "tool",
      ),
    ).toBe(true);
    fixture.faux.setResponses([fauxAssistantMessage("继续评审")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "继续" })).text).toBe(
      "继续评审",
    );
    fixture.config.agent.maxToolRounds = 2;
    const firstEvents: ChatEvent[] = [];
    for (let turn = 0; turn < 2; turn++) {
      fixture.faux.setResponses([
        fauxAssistantMessage(fauxToolCall("list_documents", {}), { stopReason: "toolUse" }),
        fauxAssistantMessage(`独立工具轮数${turn}`),
      ]);
      const events = turn === 0 ? firstEvents : [];
      const firstCount = firstEvents.length;
      expect(
        (
          await fixture.chat.send({
            sessionId: created.id,
            text: `继续检查${turn}`,
            onEvent: (event) => events.push(event),
          })
        ).text,
      ).toBe(`独立工具轮数${turn}`);
      expect(events.filter((event) => event.type === "tool-start")).toHaveLength(1);
      expect(events.filter((event) => event.type === "tool-end")).toHaveLength(1);
      if (turn === 1) expect(firstEvents).toHaveLength(firstCount);
    }
  });

  it("settles generation before closing the project and releases the lock for reopening", async () => {
    // Verify settles generation before closing the project and releases the lock for reopening.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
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
    const running = fixture.chat
      .send({ sessionId: created.id, text: "关闭项目时取消。" })
      .catch((error: unknown) => error);
    await ready;
    await fixture.service.close();
    expect(await running).toMatchObject({ code: "GENERATION_CANCELLED" });
    await fixture.service.open(fixture.directory);
    fixture.faux.setResponses([fauxAssistantMessage("关闭后重开继续")]);
    expect((await fixture.chat.send({ sessionId: created.id, text: "继续" })).text).toBe(
      "关闭后重开继续",
    );
  });

  it("rejects compaction of a tiny session without losing its existing messages", async () => {
    // Verify rejects compaction of a tiny session without losing its existing messages.
    const fixture = await setup();
    const created = fixture.chat.create();
    fixture.config.agent.compaction.keepRecentTokens = 10000;
    fixture.faux.setResponses([fauxAssistantMessage("短消息")]);
    await fixture.chat.send({ sessionId: created.id, text: "开始" });
    const before = await fixture.chat.history(created.id);
    await expect(fixture.chat.compact({ sessionId: created.id })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
    });
    expect(await fixture.chat.history(created.id)).toEqual(before);
  });

  it("reports native summary failures without losing original records", async () => {
    // Verify reports native summary failures without losing original records.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const created = fixture.chat.create();
    for (let index = 0; index < 3; index++) {
      fixture.faux.setResponses([
        fauxAssistantMessage("已确认人物设定，继续灯塔创作。".repeat(60)),
      ]);
      await fixture.chat.send({ sessionId: created.id, text: `第${index}轮` });
    }
    const before = await fixture.chat.history(created.id);
    const requestsBefore = fixture.requests.length;
    fixture.faux.setResponses([
      fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: `401 ${fixture.credentials.key}`,
      }),
      fauxAssistantMessage("不应执行的默认摘要"),
    ]);
    await expect(fixture.chat.compact({ sessionId: created.id })).rejects.toMatchObject({
      code: "PROVIDER_AUTH_ERROR",
    });
    expect(fixture.requests).toHaveLength(requestsBefore + 1);
    expect(await fixture.chat.history(created.id)).toEqual(before);

    fixture.config.agent.compaction.enabled = true;
    fixture.faux.setResponses([
      fauxAssistantMessage("", { stopReason: "error", errorMessage: "context_length_exceeded" }),
      fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: `401 ${fixture.credentials.key}`,
      }),
      fauxAssistantMessage("不应执行的默认摘要或重试"),
    ]);
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "溢出恢复时摘要失败" }),
    ).rejects.toMatchObject({ code: "PROVIDER_AUTH_ERROR" });
    expect(fixture.requests).toHaveLength(requestsBefore + 3);
    expect(
      (await fixture.chat.history(created.id)).filter((entry) => entry.type === "compaction"),
    ).toHaveLength(0);
  });

  it("preserves native context-overflow recovery while sanitizing the provider error", async () => {
    // Verify preserves native context-overflow recovery while sanitizing the provider error.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const created = fixture.chat.create();
    for (let index = 0; index < 3; index++) {
      fixture.faux.setResponses([fauxAssistantMessage("人物动机与灯塔线索。".repeat(60))]);
      await fixture.chat.send({ sessionId: created.id, text: `研究${index}` });
    }
    fixture.config.agent.compaction.enabled = true;
    const events: ChatEvent[] = [];
    fixture.faux.setResponses([
      fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: `context_length_exceeded ${fixture.credentials.key}`,
      }),
      ...Array.from({ length: 6 }, () => fauxAssistantMessage("恢复后的主笔回复")),
    ]);
    const result = await fixture.chat.send({
      sessionId: created.id,
      text: "继续创作",
      onEvent: (event) => events.push(event),
    });
    expect(result).toMatchObject({
      sessionId: created.id,
      status: "completed",
      text: "恢复后的主笔回复",
    });
    expect(
      events.some((event) => event.type === "compaction-start" && event.reason === "overflow"),
    ).toBe(true);
    const history = await fixture.chat.history(created.id);
    expect(history.some((entry) => entry.type === "compaction")).toBe(true);
    expect(JSON.stringify(history)).not.toContain(fixture.credentials.key!);
  });
});
