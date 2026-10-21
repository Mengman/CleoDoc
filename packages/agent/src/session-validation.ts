import { readFile } from "node:fs/promises";

import { type FileEntry, type SessionHeader } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

import { AppError } from "../../contracts/src/index.js";

const headerSchema = z.object({
  type: z.literal("session"),
  version: z.literal(3),
  id: z.uuid(),
  timestamp: z.iso.datetime(),
  cwd: z.string().min(1),
});
const entrySchema = z.object({
  type: z.string(),
  id: z.string().min(1),
  parentId: z.string().nullable(),
  timestamp: z.iso.datetime(),
});
const contentBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("thinking"), thinking: z.string() }),
  z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() }),
  z.object({
    type: z.literal("toolCall"),
    id: z.string(),
    name: z.string(),
    arguments: z.record(z.string(), z.unknown()),
  }),
]);

export async function validateSessionFile(
  file: string,
  projectId: string,
): Promise<{
  header: SessionHeader;
  entries: FileEntry[];
}> {
  // Inspect complete UTF-8 JSONL before pi's permissive loader can touch the file.
  // 1. Require a current native header and fully terminated, nonempty JSON lines.
  // 2. Validate native entry fields, unique IDs and backward tree references.
  // 3. Require exactly one immutable CleoDoc ownership marker.
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
    if (!text.endsWith("\n")) throw new Error("Unterminated JSONL");
    const lines: unknown[] = text
      .slice(0, -1)
      .split("\n")
      .map((line) => JSON.parse(line));
    const header = headerSchema.parse(lines[0]);
    const ids = new Set<string>();
    let ownership = 0;
    for (const value of lines.slice(1)) {
      const entry = entrySchema.parse(value);
      if (ids.has(entry.id) || (entry.parentId !== null && !ids.has(entry.parentId)))
        throw new Error("Invalid session tree");
      const data = value as Record<string, unknown>;
      validateEntry(data, ids);
      if (data.type === "custom" && data.customType === "cleodoc-project") {
        const owner = z
          .object({ schemaVersion: z.literal(1), projectId: z.literal(projectId) })
          .parse(data.data);
        if (owner.projectId !== projectId || ++ownership !== 1)
          throw new Error("Invalid ownership");
      }
      ids.add(entry.id);
    }
    if (ownership !== 1) throw new Error("Missing ownership");
    return { header, entries: lines as FileEntry[] };
  } catch (error) {
    throw new AppError(
      "SESSION_INVALID",
      "Session 文件损坏、格式不支持或不属于当前项目；原文件已保留。",
      { cause: error },
    );
  }
}

function validateEntry(entry: Record<string, unknown>, previousIds: Set<string>): void {
  // Validate the fields consumed by the pinned native loader and its context projection.
  // 1. Check the minimum payload of each supported native entry type.
  // 2. Reject broken auxiliary references as well as broken parent chains.
  // 3. Reject unknown entry types rather than silently discarding them.
  const string = z.string();
  const reference = (value: unknown): void => {
    if (typeof value !== "string" || !previousIds.has(value))
      throw new Error("Invalid entry reference");
  };
  switch (entry.type) {
    case "message": {
      const message = z
        .object({
          role: z.enum(["user", "assistant", "toolResult", "system", "bashExecution", "custom"]),
          timestamp: z.number().finite(),
        })
        .passthrough()
        .parse(entry.message);
      if (message.role === "bashExecution") {
        string.parse(message.command);
        string.parse(message.output);
      } else {
        z.union([string, z.array(contentBlock)]).parse(message.content);
        if (message.role === "assistant") {
          z.array(contentBlock).parse(message.content);
          string.parse(message.api);
          string.parse(message.provider);
          string.parse(message.model);
          z.enum(["pending", "stop", "length", "toolUse", "error", "aborted", "deferred"]).parse(
            message.stopReason,
          );
          z.object({
            input: z.number(),
            output: z.number(),
            cacheRead: z.number(),
            cacheWrite: z.number(),
            totalTokens: z.number(),
            cost: z.object({ total: z.number() }).passthrough(),
          }).parse(message.usage);
        }
        if (message.role === "toolResult") {
          string.parse(message.toolCallId);
          string.parse(message.toolName);
          z.boolean().parse(message.isError);
        }
      }
      break;
    }
    case "model_change":
      string.parse(entry.provider);
      string.parse(entry.modelId);
      break;
    case "thinking_level_change":
      string.parse(entry.thinkingLevel);
      break;
    case "session_info":
      string.optional().parse(entry.name);
      break;
    case "custom":
      string.parse(entry.customType);
      break;
    case "custom_message":
      string.parse(entry.customType);
      z.boolean().parse(entry.display);
      z.union([string, z.array(contentBlock)]).parse(entry.content);
      break;
    case "compaction":
      string.parse(entry.summary);
      z.number().finite().nonnegative().parse(entry.tokensBefore);
      if (entry.firstKeptEntryId !== null) reference(entry.firstKeptEntryId);
      break;
    case "branch_summary":
      string.parse(entry.summary);
      if (entry.fromId !== null) reference(entry.fromId);
      break;
    case "label":
      reference(entry.targetId);
      string.optional().parse(entry.label);
      break;
    case "context_edit":
      reference(entry.targetId);
      z.union([z.null(), z.object({ content: z.unknown() })]).parse(entry.replacement);
      break;
    case "usage":
      string.parse(entry.kind);
      string.parse(entry.provider);
      string.parse(entry.model);
      z.record(string, z.unknown()).parse(entry.usage);
      break;
    default:
      throw new Error("Unknown session entry");
  }
}
