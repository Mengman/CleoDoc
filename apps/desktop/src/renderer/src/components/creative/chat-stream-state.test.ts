import { describe, expect, it } from "vitest";
import {
  createOptimisticUserMessage,
  updateStreamingAssistantMessage,
} from "./chat-stream-state.js";
import { resolveReasoningExpanded } from "./SessionHistoryEntryView.js";

describe("desktop chat stream state", () => {
  // Verify live content preserves separate reasoning and native history order.
  // 1. Retain a branch longer than the old initial-page limit.
  // 2. Append reasoning and text to one temporary assistant entry.
  // 3. Keep disclosure state consistent when streaming stops.
  it("builds one assistant entry while retaining tool evidence and all earlier messages", () => {
    // A full branch can grow beyond twenty entries without discarding native evidence.
    const loaded = Array.from({ length: 25 }, (_, index) => ({
      ...createOptimisticUserMessage(`old-${index}`, `消息 ${index}`),
      id: `native${index}`,
    }));
    const user = createOptimisticUserMessage("request", "继续写");
    const reasoning = updateStreamingAssistantMessage(
      [...loaded, user],
      "streaming-request",
      "reasoning-delta",
      "先分析",
    );
    const content = updateStreamingAssistantMessage(
      reasoning,
      "streaming-request",
      "text-delta",
      "正文",
    );
    expect(content).toHaveLength(27);
    expect(content.at(-1)).toMatchObject({ role: "assistant", reasoning: "先分析", text: "正文" });
    expect(content.slice(0, 25)).toEqual(loaded);
  });
  it("expands active reasoning and collapses it when streaming completes", () => {
    expect(resolveReasoningExpanded(true, false, false)).toBe(true);
    expect(resolveReasoningExpanded(false, true, true)).toBe(false);
    expect(resolveReasoningExpanded(false, false, true)).toBe(true);
  });
});
