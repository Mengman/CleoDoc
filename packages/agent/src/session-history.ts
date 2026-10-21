import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionHistoryEntry, SessionSummary } from "../../contracts/src/index.js";

export function summarizeSession(manager: SessionManager): SessionSummary {
  // Project native session metadata.
  const header = manager.getHeader()!;
  const entries = manager.getBranch();
  return {
    id: manager.getSessionId(),
    title: manager.getSessionName() ?? null,
    createdAt: header.timestamp,
    updatedAt: entries.at(-1)?.timestamp ?? header.timestamp,
    messageCount: entries.filter((entry) => entry.type === "message").length,
  };
}

export function projectSessionHistory(manager: SessionManager): SessionHistoryEntry[] {
  // Project the complete current branch, never the compacted model working context or sibling branches.
  // 1. Preserve original native IDs, message order and compaction boundaries.
  // 2. Map actual messages and tool evidence into transport-neutral view data.
  // 3. Leave native storage and model-context reconstruction entirely with pi.
  const history: SessionHistoryEntry[] = [];
  for (const entry of manager.getBranch()) {
    const base = { id: entry.id, parentId: entry.parentId, createdAt: entry.timestamp };
    if (entry.type === "compaction") {
      history.push({
        ...base,
        type: "compaction",
        summary: entry.summary,
        firstKeptEntryId: entry.firstKeptEntryId,
        tokensBefore: entry.tokensBefore,
      });
    }
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "toolResult")
      continue;
    const content =
      typeof message.content === "string"
        ? [{ type: "text" as const, text: message.content }]
        : message.content;
    const text = content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("");
    history.push({
      ...base,
      type: "message",
      role: message.role === "toolResult" ? "tool" : message.role,
      text,
      ...(message.role === "assistant"
        ? {
            reasoning: message.content
              .filter((part) => part.type === "thinking")
              .map((part) => part.thinking)
              .join(""),
            toolCalls: message.content
              .filter((part) => part.type === "toolCall")
              .map((part) => ({
                id: part.id,
                name: part.name,
                arguments: structuredClone(part.arguments),
              })),
            providerId: message.provider,
            modelId: message.model,
            stopReason: message.stopReason,
            usage: {
              inputTokens: message.usage.input + message.usage.cacheRead + message.usage.cacheWrite,
              outputTokens: message.usage.output,
              totalTokens: message.usage.totalTokens,
            },
            ...(message.errorMessage === undefined ? {} : { errorMessage: message.errorMessage }),
          }
        : {}),
      ...(message.role === "toolResult"
        ? {
            toolCallId: message.toolCallId,
            toolName: message.toolName,
            isError: message.isError,
            details: structuredClone(message.details),
          }
        : {}),
    });
  }
  return history;
}
