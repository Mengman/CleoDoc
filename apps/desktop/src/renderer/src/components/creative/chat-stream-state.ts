import type { DesktopSessionEntry, DesktopSessionMessage } from "../../../../shared/desktop-api.js";

export function createOptimisticUserMessage(
  requestId: string,
  text: string,
): DesktopSessionMessage {
  // Display the accepted draft while the complete native history is being saved.
  return {
    type: "message",
    id: `optimistic-${requestId}`,
    parentId: null,
    role: "user",
    text,
    createdAt: new Date().toISOString(),
  };
}

export function updateStreamingAssistantMessage(
  entries: readonly DesktopSessionEntry[],
  messageId: string,
  eventType: "reasoning-delta" | "text-delta",
  text: string,
): readonly DesktopSessionEntry[] {
  // Append live deltas without changing persisted native history or neighboring tool entries.
  // 1. Create the temporary assistant entry only when its first delta arrives.
  // 2. Keep reasoning and generated text in their original separate fields.
  // 3. Preserve native order and replace the temporary entries from saved history after settlement.
  const existing = entries.find((entry) => entry.id === messageId);
  if (existing === undefined)
    return [
      ...entries,
      {
        type: "message",
        id: messageId,
        parentId: entries.at(-1)?.id ?? null,
        role: "assistant",
        text: eventType === "text-delta" ? text : "",
        reasoning: eventType === "reasoning-delta" ? text : "",
        createdAt: new Date().toISOString(),
      },
    ];
  return entries.map((entry) =>
    entry.id !== messageId || entry.type !== "message"
      ? entry
      : {
          ...entry,
          text: eventType === "text-delta" ? entry.text + text : entry.text,
          reasoning:
            eventType === "reasoning-delta" ? (entry.reasoning ?? "") + text : entry.reasoning,
        },
  );
}
