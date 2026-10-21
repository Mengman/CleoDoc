import { open, readdir } from "node:fs/promises";
import path from "node:path";
import type {
  SessionManager,
  SessionInfo,
  SessionHeader,
  FileEntry,
} from "@earendil-works/pi-coding-agent";
import { AppError } from "../../contracts/src/index.js";
import { resolveInsideProject } from "../../filesystem/src/index.js";
import { validateSessionFile } from "./session-validation.js";

export interface SessionFileProblem {
  readonly fileName: string;
  readonly error: AppError;
}

export async function checkpointSession(
  root: string,
  projectId: string,
  directory: string,
  manager: SessionManager,
): Promise<void> {
  // Verify and sync the native transcript without maintaining a second storage model.
  // 1. Skip deferred empty files and check the project boundary.
  // 2. Compare persisted native entries with memory and sync the file.
  // 3. Report a stable error so the caller can discard unsafe runtime state.
  if (!hasConversation(manager)) return;
  try {
    const file = manager.getSessionFile();
    if (file === undefined) throw new Error("Missing persisted session file");
    const target = await resolveInsideProject(root, path.relative(root, file));
    const sessionDirectory = await resolveInsideProject(root, path.relative(root, directory));
    const validated = await validateSessionFile(target.absolutePath, projectId);
    if (
      path.dirname(target.absolutePath) !== sessionDirectory.absolutePath ||
      JSON.stringify(validated.entries) !==
        JSON.stringify([manager.getHeader(), ...manager.getEntries()])
    )
      throw new Error("Native session memory does not match persisted entries");
    const handle = await open(target.absolutePath, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw new AppError("IO_ERROR", "Session 保存失败，已停止本次运行，请重新打开后检查记录。", {
      cause: error,
    });
  }
}

export interface SessionFileScan {
  readonly valid: {
    file: string;
    validated: { header: SessionHeader; entries: FileEntry[] };
    info: SessionInfo;
  }[];
  readonly invalid: SessionFileProblem[];
}

export async function scanSessionFiles(
  root: string,
  projectId: string,
  directory: string,
): Promise<SessionFileScan> {
  // Validate files independently, then exclude every copy of a duplicate session ID.
  // 1. Resolve candidates through the shared project path boundary.
  // 2. Retain safe diagnostics without leaking absolute paths.
  // 3. Reject ambiguous identities without choosing an arbitrary file.
  await resolveInsideProject(root, ".cleo/sessions");
  const valid: { file: string; validated: Awaited<ReturnType<typeof validateSessionFile>> }[] = [];
  const invalid: SessionFileProblem[] = [];
  const names = await readdir(directory).catch((error: unknown) => {
    throw new AppError("IO_ERROR", "无法读取当前项目的 Session 目录。", { cause: error });
  });
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    try {
      const target = await resolveInsideProject(root, `.cleo/sessions/${name}`);
      valid.push({
        file: target.absolutePath,
        validated: await validateSessionFile(target.absolutePath, projectId),
      });
    } catch (error) {
      invalid.push({
        fileName: name,
        error: new AppError("SESSION_INVALID", "Session 无法使用，原文件已保留。", {
          cause: error,
        }),
      });
    }
  }
  const counts = new Map<string, number>();
  for (const item of valid)
    counts.set(item.validated.header.id, (counts.get(item.validated.header.id) ?? 0) + 1);
  const unique = valid.filter((item) => {
    // Exclude every ambiguous file and expose a local diagnostic for each copy.
    if (counts.get(item.validated.header.id) === 1) return true;
    invalid.push({
      fileName: path.basename(item.file),
      error: new AppError("SESSION_INVALID", "多个 Session 文件使用了相同 ID。"),
    });
    return false;
  });
  return {
    valid: unique.map((item) => ({ ...item, info: describeSession(item.file, item.validated) })),
    invalid,
  };
}

function describeSession(
  file: string,
  validated: Awaited<ReturnType<typeof validateSessionFile>>,
): SessionInfo {
  // Project validated native entries into the SDK's transient discovery shape.
  // 1. Read the latest native title and user/assistant text without loading damaged neighbors.
  // 2. Keep native identity, timestamps and message counts; persist no secondary catalog.
  // 3. Leave branch-aware history and compacted context to SessionManager.
  const messages = validated.entries.filter((entry) => entry.type === "message");
  const text: string[] = [];
  let firstMessage = "";
  for (const entry of messages) {
    if (
      entry.type !== "message" ||
      (entry.message.role !== "user" && entry.message.role !== "assistant")
    )
      continue;
    const content = entry.message.content;
    const value =
      typeof content === "string"
        ? content
        : content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("");
    if (!firstMessage && entry.message.role === "user") firstMessage = value;
    text.push(value);
  }
  const info = validated.entries.filter((entry) => entry.type === "session_info").at(-1);
  return {
    path: file,
    id: validated.header.id,
    cwd: validated.header.cwd,
    ...(info?.type === "session_info" && info.name ? { name: info.name } : {}),
    created: new Date(validated.header.timestamp),
    modified: new Date(validated.entries.at(-1)!.timestamp),
    messageCount: messages.length,
    firstMessage,
    allMessagesText: text.join(" "),
  };
}

export function hasConversation(manager: SessionManager): boolean {
  // Match pi's deferred-file rule using only public native entries.
  return manager
    .getEntries()
    .some(
      (entry) =>
        entry.type === "message" &&
        (entry.message.role === "user" || entry.message.role === "assistant"),
    );
}
