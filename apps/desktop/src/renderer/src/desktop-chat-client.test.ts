import { describe, expect, it } from "vitest";
import type { CleoDocDesktopApi, DesktopChatMessageEvent } from "../../shared/desktop-api.js";
import { DesktopChatClient } from "./desktop-chat-client.js";

describe("DesktopChatClient", () => {
  // Verify transport isolation and listener lifetime through public chat behavior.
  // 1. Run concurrent session requests on one shared event channel.
  // 2. Reject unrelated project, session and request events.
  // 3. Dispose subscriptions after success, failure and compaction.
  it("routes parallel replies by project, session and request and removes completed listeners", async () => {
    // Deliver events from both active requests while rejecting all stale identities.
    // 1. Subscribe two independent requests before invoking their IPC commands.
    // 2. Deliver matching and mismatched identity combinations on the same channel.
    // 3. Verify each recipient and release listeners after generation and compaction.
    const listeners = new Set<(event: DesktopChatMessageEvent) => void>();
    const api: Pick<
      CleoDocDesktopApi,
      "sendChatMessage" | "compactSession" | "onChatMessageEvent"
    > = {
      sendChatMessage: async (input) => ({
        outcome: "success",
        sessionId: input.sessionId,
        status: "completed",
        text: "回答",
      }),
      compactSession: async () => ({ outcome: "success" }),
      onChatMessageEvent: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const client = new DesktopChatClient(api);
    const events: string[] = [];
    const a = client.continueSession("project", "A", "长任务", (event) =>
      events.push(`A:${event.type}`),
    );
    const b = client.continueSession("project", "B", "新任务", (event) =>
      events.push(`B:${event.type}`),
    );
    for (const event of [
      { projectId: "project", sessionId: "A", requestId: a.requestId },
      { projectId: "project", sessionId: "B", requestId: b.requestId },
      { projectId: "old-project", sessionId: "A", requestId: a.requestId },
      { projectId: "project", sessionId: "B", requestId: a.requestId },
      { projectId: "project", sessionId: "A", requestId: "old-request" },
    ])
      for (const listener of listeners) listener({ ...event, type: "text-delta", text: "回答" });
    await Promise.all([a.result, b.result]);
    expect(events).toEqual(["A:text-delta", "B:text-delta"]);
    expect(listeners.size).toBe(0);
    const compact = client.compactSession("project", "A", () => undefined);
    await compact.result;
    expect(listeners.size).toBe(0);
  });
  it("releases the listener when invoking IPC throws", async () => {
    // A synchronous bridge failure must not leave a stale event subscription alive.
    let disposed = false;
    const client = new DesktopChatClient({
      sendChatMessage: () => {
        throw new Error("bridge unavailable");
      },
      compactSession: async () => ({ outcome: "success" }),
      onChatMessageEvent: () => () => {
        disposed = true;
      },
    });
    await expect(
      client.continueSession("project", "session", "继续", () => undefined).result,
    ).rejects.toThrow("bridge unavailable");
    expect(disposed).toBe(true);
  });
});
