import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SessionList } from "./SessionList.js";
import { SessionHistoryEntryView } from "./SessionHistoryEntryView.js";
import { ChatComposer } from "./ChatComposer.js";

describe("native session desktop views", () => {
  // Verify the user's actual history and authorization information remains visible and inert.
  // 1. Distinguish unnamed sessions through native first-message previews.
  // 2. Render native tool evidence and compaction without losing their boundaries.
  // 3. Show complete resource messages and all three authorization decisions.
  it("uses native first-message previews and shows background operation state", () => {
    // Show an unnamed native record with its useful preview and pending authorization status.
    // 1. Render the native first message without manufacturing a stored title.
    // 2. Provide an independent background status for that session.
    // 3. Verify both labels appear in the rendered list.
    const html = renderToStaticMarkup(
      createElement(SessionList, {
        sessions: [
          {
            id: "session",
            title: null,
            firstMessage: "研究灯塔资料",
            createdAt: "2026-10-21T00:00:00Z",
            updatedAt: "2026-10-21T00:00:00Z",
            messageCount: 2,
          },
        ],
        states: { session: "等待授权" },
        loading: false,
        error: null,
        scrollTop: 0,
        onSelect: () => undefined,
        onScrollTopChange: () => undefined,
      }),
    );
    expect(html).toContain("研究灯塔资料");
    expect(html).toContain("等待授权");
  });
  it("keeps tool results, compaction summaries and cancellation visible as plain text", () => {
    // Model output and tool evidence are never executed as HTML in the native history view.
    // 1. Render native tool output, a compaction boundary and a cancelled partial answer.
    // 2. Keep evidence inert and distinguish summaries from original messages.
    // 3. Expose readable cancellation text without internal error-code prefixes.
    const base = { id: "a1b2c3d4", parentId: null, createdAt: "2026-10-21T00:00:00Z" };
    const tool = renderToStaticMarkup(
      createElement(SessionHistoryEntryView, {
        entry: {
          ...base,
          type: "message",
          role: "tool",
          toolName: "read",
          text: "<script>unsafe()</script>",
          isError: false,
        },
      }),
    );
    const compacted = renderToStaticMarkup(
      createElement(SessionHistoryEntryView, {
        entry: {
          ...base,
          type: "compaction",
          summary: "人物动机待确认",
          tokensBefore: 1000,
          firstKeptEntryId: "b2c3d4e5",
        },
      }),
    );
    const cancelled = renderToStaticMarkup(
      createElement(SessionHistoryEntryView, {
        entry: {
          ...base,
          type: "message",
          role: "assistant",
          text: "部分正文",
          stopReason: "aborted",
          errorMessage: "GENERATION_CANCELLED: 操作已取消。",
        },
      }),
    );
    expect(tool).toContain("工具结果：read");
    expect(tool).toContain("&lt;script&gt;");
    expect(tool).not.toContain("<script>");
    expect(compacted).toContain("原始历史仍保留");
    expect(compacted).toContain("人物动机待确认");
    expect(cancelled).toContain("部分正文");
    expect(cancelled).toContain("操作已取消");
    expect(cancelled).not.toContain("GENERATION_CANCELLED");
  });
  it("shows the complete operation scope and three explicit authorization choices", () => {
    // Expose the full developer resource message and all three explicit decisions.
    const message = 'LLM 请求修改 "manuscript/很长的目录/第一章.md"';
    const html = renderToStaticMarkup(
      createElement(ChatComposer, {
        value: "",
        disabled: true,
        placeholder: "等待授权",
        onChange: () => undefined,
        onSubmit: () => undefined,
        approval: {
          approvalLabel: message,
          disabled: false,
          onAllowOnce: () => undefined,
          onReject: () => undefined,
          onAllowUntilExit: () => undefined,
        },
      }),
    );
    expect(html).toContain("manuscript/很长的目录/第一章.md");
    for (const label of ["本次允许", "本次拒绝", "总是允许"]) expect(html).toContain(label);
    expect(html).toContain("本次程序运行期间");
  });
});
