import { readdir } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterEach, describe, expect, it } from "vitest";

import { createChatFixture, type ChatFixture } from "../../../test/pi-chat-fixture.js";

const fixtures: ChatFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup(idleTimeoutMs?: number): Promise<ChatFixture> {
  const fixture = await createChatFixture(undefined, { idleTimeoutMs });
  fixtures.push(fixture);
  return fixture;
}

function gate(): { promise: Promise<void>; release: () => void } {
  // Let a test control a long operation without relying on provider timing.
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe("concurrent session lifecycle", () => {
  // Verify observable isolation, continuation and reclamation across session lifetimes.
  // 1. Run independent native conversations and change settings between their operations.
  // 2. Exercise cancellation, project shutdown and idle eviction.
  // 3. Inspect histories and files through the production project use cases.
  it("runs separate sessions with isolated events and fixed settings while later turns pick up model changes", async () => {
    // Keep one native turn running while another starts with updated settings.
    // 1. Hold session A before a tool call and change the selected model and credential.
    // 2. Finish session B and then release A, checking independent output and settings.
    // 3. Continue A with the new model while retaining its earlier messages.
    const fixture = await setup();
    await fixture.runtime.documents.save("chapter.md", "原稿");
    const first = fixture.chat.create();
    const second = fixture.chat.create();
    const started = gate();
    const release = gate();
    const oldKey = fixture.credentials.key;
    const events: string[] = [];
    fixture.faux.setResponses([
      async () => {
        started.release();
        await release.promise;
        return fauxAssistantMessage([fauxToolCall("read", { path: "chapter.md" })]);
      },
      fauxAssistantMessage("B 完成"),
      fauxAssistantMessage("A 完成"),
      fauxAssistantMessage("A 使用新模型继续"),
    ]);
    const running = fixture.chat.send({
      sessionId: first.id,
      text: "A 长任务",
      onEvent: (event) => {
        events.push(event.sessionId);
      },
    });
    await started.promise;
    try {
      const provider = fixture.config.llm.providers["openai-compatible"]!;
      provider.models["writer-next"] = { ...provider.models.writer!, displayName: "Next writer" };
      fixture.config.llm.selectedModel = "writer-next";
      fixture.credentials.key = "new-explicit-test-key";
      expect(() => fixture.chat.send({ sessionId: first.id, text: "重复" })).toThrow("正在生成");
      const result = await fixture.chat.send({ sessionId: second.id, text: "B 独立任务" });
      expect(result.text).toBe("B 完成");
      expect(fixture.requests[1]!.model.id).toBe("writer-next");
      expect(fixture.requests[1]!.options?.apiKey).toBe(fixture.credentials.key);
    } finally {
      release.release();
    }
    expect((await running).text).toBe("A 完成");
    expect(new Set(events)).toEqual(new Set([first.id]));
    expect(fixture.requests[2]!.model.id).toBe("writer");
    expect(fixture.requests[2]!.options?.apiKey).toBe(oldKey);
    expect((await fixture.chat.send({ sessionId: first.id, text: "A 继续" })).text).toBe(
      "A 使用新模型继续",
    );
    const continuation = JSON.stringify(fixture.requests[3]!.context.messages);
    expect(fixture.requests[3]!.model.id).toBe("writer-next");
    expect(continuation).toContain("A 长任务");
    expect(continuation).not.toContain("B 独立任务");
    expect((await fixture.chat.list()).sessions.map((session) => session.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
  });

  it("cancels one running session independently and settles the others before project close", async () => {
    // Keep two native requests active and cancel them through different lifecycle boundaries.
    // 1. Start independent long requests with cancellable fake responses.
    // 2. Cancel A and verify B still runs with its own signal.
    // 3. Close the project and restore both accepted user turns from their JSONL files.
    const fixture = await setup();
    const first = fixture.chat.create();
    const second = fixture.chat.create();
    const ready = [gate(), gate()];
    fixture.faux.setResponses(
      ready.map((started) => async (_context, options) => {
        started.release();
        await new Promise<void>((resolve) =>
          options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      }),
    );
    const a = fixture.chat.send({ sessionId: first.id, text: "A 尚未完成" });
    await ready[0]!.promise;
    const b = fixture.chat.send({ sessionId: second.id, text: "B 尚未完成" });
    const resultB = b.catch((error: unknown) => error);
    await ready[1]!.promise;
    expect(await fixture.chat.cancel(first.id)).toBe(true);
    expect((await a).status).toBe("cancelled");
    expect(fixture.requests[1]!.options?.signal?.aborted).toBe(false);
    await fixture.service.close();
    expect(await resultB).toMatchObject({ code: "GENERATION_CANCELLED" });
    await fixture.reopen();
    expect(JSON.stringify(await fixture.chat.history(first.id))).toContain("A 尚未完成");
    expect(JSON.stringify(await fixture.chat.history(second.id))).toContain("B 尚未完成");
  });

  it("expires empty idle sessions and restores saved sessions without changing their identity", async () => {
    // Release idle cache entries without creating or deleting conversation files.
    // 1. Save a real conversation and create a metadata-only draft.
    // 2. Wait beyond the configured idle timeout and verify the draft has expired.
    // 3. Restore and continue the saved conversation from its original JSONL file.
    const fixture = await setup(150);
    fixture.faux.setResponses([fauxAssistantMessage("已保存"), fauxAssistantMessage("恢复后继续")]);
    const saved = fixture.chat.create();
    await fixture.chat.send({ sessionId: saved.id, text: "记住这一轮" });
    await fixture.chat.rename(saved.id, "保留标题");
    const empty = fixture.chat.create();
    await fixture.chat.rename(empty.id, "未开始的草稿");
    await new Promise((resolve) => setTimeout(resolve, 450));
    await expect(fixture.chat.history(empty.id)).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
    });
    expect(JSON.stringify(await fixture.chat.history(saved.id))).toContain("记住这一轮");
    expect((await fixture.chat.send({ sessionId: saved.id, text: "继续" })).text).toBe(
      "恢复后继续",
    );
    expect((await fixture.chat.list()).sessions).toMatchObject([
      { id: saved.id, title: "保留标题" },
    ]);
    expect(
      (await readdir(path.join(fixture.directory, ".cleo", "sessions"))).filter((name) =>
        name.endsWith(".jsonl"),
      ),
    ).toHaveLength(1);
  });

  it("never evicts a running session when its task exceeds the idle timeout", async () => {
    // An active request remains usable even when unrelated idle drafts expire.
    // 1. Hold a native request beyond the configured idle threshold.
    // 2. Observe its history and cancellation through the same session identity.
    // 3. Continue the preserved conversation after cancellation.
    const fixture = await setup(150);
    const session = fixture.chat.create();
    const started = gate();
    fixture.faux.setResponses([
      async (_context, options) => {
        started.release();
        await new Promise<void>((resolve) =>
          options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
    ]);
    const running = fixture.chat.send({ sessionId: session.id, text: "长时间运行" });
    await started.promise;
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(JSON.stringify(await fixture.chat.history(session.id))).toContain("长时间运行");
    expect(await fixture.chat.cancel(session.id)).toBe(true);
    expect((await running).status).toBe("cancelled");
    fixture.faux.setResponses([fauxAssistantMessage("继续完成")]);
    expect((await fixture.chat.send({ sessionId: session.id, text: "继续" })).text).toBe(
      "继续完成",
    );
  });

  it("cancels native compaction and continues without replacing the original messages", async () => {
    // Preserve the dialogue when a user cancels a manual native summary request.
    // 1. Build enough history to enter native compaction.
    // 2. Cancel the pending summary through the ordinary session cancellation use case.
    // 3. Verify the original history remains available and the same session can continue.
    const fixture = await setup();
    const session = fixture.chat.create();
    for (let turn = 0; turn < 2; turn++) {
      fixture.faux.setResponses([fauxAssistantMessage("原始正文内容。".repeat(100))]);
      await fixture.chat.send({ sessionId: session.id, text: `原始委托 ${turn}` });
    }
    const original = await fixture.chat.history(session.id);
    const started = gate();
    fixture.faux.setResponses([
      async (_context, options) => {
        started.release();
        await new Promise<void>((resolve) =>
          options?.signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
    ]);
    const pending = fixture.chat
      .compact({ sessionId: session.id })
      .catch((error: unknown) => error);
    await started.promise;
    expect(await fixture.chat.cancel(session.id)).toBe(true);
    expect(await pending).toMatchObject({ code: "GENERATION_CANCELLED" });
    expect(await fixture.chat.history(session.id)).toEqual(original);
    fixture.faux.setResponses([fauxAssistantMessage("取消压缩后继续")]);
    expect((await fixture.chat.send({ sessionId: session.id, text: "继续" })).text).toBe(
      "取消压缩后继续",
    );
  });

  it("drops metadata-only drafts when the project closes", async () => {
    // A title alone does not make an empty draft a persisted conversation.
    const fixture = await setup();
    const session = fixture.chat.create();
    await fixture.chat.rename(session.id, "没有消息");
    await fixture.reopen();
    expect((await fixture.chat.list()).sessions).toEqual([]);
    await expect(fixture.chat.history(session.id)).rejects.toMatchObject({
      code: "SESSION_NOT_FOUND",
    });
    expect(
      (await readdir(path.join(fixture.directory, ".cleo", "sessions"))).filter((name) =>
        name.endsWith(".jsonl"),
      ),
    ).toEqual([]);
  });
});
