import { useEffect, useRef, useState, type ReactNode } from "react";

import type { DesktopSessionEntry } from "../../../../shared/desktop-api.js";

export interface SessionHistoryEntryViewProps {
  readonly entry: DesktopSessionEntry;
  readonly reasoningStreaming?: boolean;
}

export function SessionHistoryEntryView({
  entry,
  reasoningStreaming = false,
}: SessionHistoryEntryViewProps): ReactNode {
  // Render a visible entry with user-controlled or stream-controlled assistant reasoning.
  // 1. Normalize reasoning and track whether its live stream has just completed.
  // 2. Force live reasoning open, then force its first completed render closed.
  // 3. Preserve ordinary manual disclosure behavior for persisted messages.
  // 4. Keep all reasoning content outside the assistant content bubble.
  const [reasoningExpanded, setReasoningExpanded] = useState(false);
  const wasReasoningStreaming = useRef(false);
  const reasoning = entry.type === "message" ? (entry.reasoning?.trim() ?? "") : "";
  const displayedReasoningExpanded = resolveReasoningExpanded(
    reasoningStreaming,
    wasReasoningStreaming.current,
    reasoningExpanded,
  );

  useEffect(() => {
    if (reasoningStreaming) setReasoningExpanded(true);
    else if (wasReasoningStreaming.current) setReasoningExpanded(false);
    wasReasoningStreaming.current = reasoningStreaming;
  }, [reasoningStreaming]);

  if (entry.type === "compaction")
    return (
      <details className="mb-4 rounded-md border border-border p-3 text-[11px] text-muted-foreground">
        <summary>上下文已压缩 · 原始历史仍保留</summary>
        <p className="whitespace-pre-wrap break-words">{entry.summary}</p>
      </details>
    );
  if (entry.role === "tool")
    return (
      <details className="mb-4 rounded-md border border-border p-3 text-[11px]">
        <summary className={entry.isError ? "text-destructive" : "text-muted-foreground"}>
          工具结果：{entry.toolName ?? "工具"}
          {entry.isError ? "（未完成）" : ""}
        </summary>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words">{entry.text}</pre>
      </details>
    );

  return (
    <article
      className={`mb-4 grid ${entry.role === "user" ? "justify-items-end" : "justify-items-start"}`}
    >
      {entry.role === "assistant" && reasoning !== "" ? (
        <div className="mb-1.5 w-[88%]">
          <button
            type="button"
            className="flex items-center gap-1 bg-transparent p-0 text-[7.33px] text-muted-foreground hover:text-foreground"
            aria-expanded={displayedReasoningExpanded}
            aria-controls={`reasoning-${entry.id}`}
            onClick={() => setReasoningExpanded((expanded) => !expanded)}
          >
            <span>思考</span>
            <span aria-hidden="true">{displayedReasoningExpanded ? "▾" : "▸"}</span>
          </button>
          {displayedReasoningExpanded ? (
            <div
              id={`reasoning-${entry.id}`}
              className="mt-[7px] border-l border-border pl-2 text-[9px] leading-relaxed text-muted-foreground whitespace-pre-wrap break-words"
            >
              {reasoning}
            </div>
          ) : null}
        </div>
      ) : null}
      {entry.text.trim() !== "" ? (
        <div
          className={`max-w-[88%] whitespace-pre-wrap break-words border px-3 py-2.5 text-[11px] leading-relaxed ${
            entry.role === "user"
              ? "rounded-[13px_4px_13px_13px] border-primary/60 bg-primary text-primary-foreground"
              : "rounded-[4px_13px_13px_13px] border-border bg-secondary text-foreground"
          }`}
        >
          {entry.text}
        </div>
      ) : null}
      {entry.toolCalls?.map((call) => (
        <details key={call.id} className="mt-2 max-w-full text-[11px] text-muted-foreground">
          <summary>工具调用：{call.name}</summary>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">
            {JSON.stringify(call.arguments, null, 2)}
          </pre>
        </details>
      ))}
      {entry.errorMessage ? (
        <p
          className={`mt-2 text-[11px] ${entry.stopReason === "aborted" ? "text-muted-foreground" : "text-destructive"}`}
        >
          {entry.errorMessage.replace(/^[A-Z][A-Z0-9_]+:\s*/u, "")}
        </p>
      ) : null}
    </article>
  );
}

export function resolveReasoningExpanded(
  reasoningStreaming: boolean,
  wasReasoningStreaming: boolean,
  userExpanded: boolean,
): boolean {
  if (reasoningStreaming) return true;
  if (wasReasoningStreaming) return false;
  return userExpanded;
}
