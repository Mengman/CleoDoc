import { mkdir, open, readdir } from "node:fs/promises";
import path from "node:path";

import {
  SessionManager,
  type AgentSession,
  type SessionInfo,
} from "@earendil-works/pi-coding-agent";

import { AppError } from "../../contracts/src/index.js";
import { resolveInsideProject } from "../../filesystem/src/index.js";
import { validateSessionFile } from "./session-validation.js";

export interface SessionFileProblem {
  readonly fileName: string;
  readonly error: AppError;
}

export class SessionStore {
  private readonly managers = new Map<string, SessionManager>();
  private readonly agents = new Map<SessionManager, AgentSession>();
  private closed = false;
  private closing: Promise<void> | undefined;
  private unbindCancellation = (): void => undefined;

  private constructor(
    readonly root: string,
    readonly projectId: string,
    readonly directory: string,
  ) {}

  static async open(root: string, projectId: string, signal: AbortSignal): Promise<SessionStore> {
    // Open the scoped native adapter with validated dependencies.
    const directory = (await resolveInsideProject(root, ".cleo/sessions")).absolutePath;
    await mkdir(directory, { recursive: true });
    signal.throwIfAborted();
    const store = new SessionStore(root, projectId, directory);
    const cancel = (): void => {
      void store.close().catch(() => undefined);
    };
    signal.addEventListener("abort", cancel, { once: true });
    store.unbindCancellation = () => signal.removeEventListener("abort", cancel);
    return store;
  }

  create(): SessionManager {
    // Keep an empty native session in memory until the first real conversation message.
    this.assertOpen();
    const manager = SessionManager.create(this.root, this.directory);
    manager.appendCustomEntry("cleodoc-project", { schemaVersion: 1, projectId: this.projectId });
    this.managers.set(manager.getSessionId(), manager);
    return manager;
  }

  async list(): Promise<{ sessions: SessionInfo[]; invalid: SessionFileProblem[] }> {
    // Discover only this project's directory and report damaged files separately.
    // 1. Validate every candidate and reject duplicate native session identities.
    // 2. Use native listing when the directory is healthy, including after a project move.
    // 3. Describe healthy files individually when a damaged neighbor prevents native listing.
    this.assertOpen();
    const scan = await this.scan();
    if (scan.invalid.length === 0)
      return { sessions: await SessionManager.listAll(this.directory), invalid: [] };
    const sessions = scan.valid.map(({ file, validated }) => describeSession(file, validated));
    return { sessions, invalid: scan.invalid };
  }

  async resume(sessionId: string): Promise<SessionManager> {
    // Resolve a native ID from validated local files without accepting caller-supplied paths.
    this.assertOpen();
    const scan = await this.scan();
    const candidate = scan.valid.find(({ validated }) => validated.header.id === sessionId);
    if (candidate === undefined)
      throw new AppError("SESSION_NOT_FOUND", "当前项目中找不到可用的 Session。");
    const existing = this.managers.get(sessionId);
    if (existing !== undefined) return existing;
    const manager = SessionManager.open(candidate.file, this.directory, this.root);
    this.managers.set(sessionId, manager);
    return manager;
  }

  async rename(sessionId: string, title: string): Promise<void> {
    // Append the native title and sync it when the session already has real messages.
    const empty = this.managers.get(sessionId);
    const manager =
      empty !== undefined && !hasConversation(empty) ? empty : await this.resume(sessionId);
    this.assertOwned(manager);
    try {
      manager.appendSessionInfo(title);
      await this.checkpoint(manager);
    } catch (error) {
      await this.invalidate(manager);
      throw error;
    }
  }

  async run<T>(
    manager: SessionManager,
    session: AgentSession,
    operation: () => Promise<T>,
  ): Promise<T> {
    // Bind SDK persistence failures and project shutdown to the actual native instance.
    // 1. Reject foreign handles and remember the bound SDK session for shutdown.
    // 2. Execute the native operation and sync its real JSONL before reporting success.
    // 3. Stop and discard the in-memory instance on any failure.
    this.assertOwned(manager);
    const existing = this.agents.get(manager);
    if (session.sessionManager !== manager || (existing !== undefined && existing !== session))
      throw new AppError("SESSION_INVALID", "SDK 实例与当前 Session 不匹配。");
    this.agents.set(manager, session);
    try {
      const result = await operation();
      await this.checkpoint(manager);
      return result;
    } catch (error) {
      await this.invalidate(manager);
      throw error;
    }
  }

  async checkpoint(manager: SessionManager): Promise<void> {
    // Sync the actual native file; setup-only sessions have no file to save.
    // 1. Verify ownership and the local path before reading the file.
    // 2. Validate the completed JSONL and sync its file descriptor.
    // 3. Stop the associated native instance if validation or persistence fails.
    this.assertOwned(manager);
    if (!hasConversation(manager)) return;
    try {
      const file = manager.getSessionFile();
      if (file === undefined) throw new Error("Missing persisted session file");
      const target = await resolveInsideProject(this.root, path.relative(this.root, file));
      const validated = await validateSessionFile(target.absolutePath, this.projectId);
      if (
        path.dirname(target.absolutePath) !== this.directory ||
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
      await this.invalidate(manager);
      throw new AppError("IO_ERROR", "Session 保存失败，已停止本次运行，请重新打开后检查记录。", {
        cause: error,
      });
    }
  }

  close(): Promise<void> {
    // Begin cancellation immediately so project tasks can settle before lifecycle cleanup waits.
    if (this.closing !== undefined) return this.closing;
    this.closed = true;
    this.unbindCancellation();
    this.closing = this.stopAgents();
    return this.closing;
  }

  private async stopAgents(): Promise<void> {
    // Stop every bound native instance before releasing the project write lock.
    const results = await Promise.allSettled(
      [...this.managers.values()].map((manager) => this.invalidate(manager)),
    );
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }

  private async invalidate(manager: SessionManager): Promise<void> {
    // Dispose a failed native instance before forgetting its ahead-of-disk state.
    const session = this.agents.get(manager);
    this.agents.delete(manager);
    this.managers.delete(manager.getSessionId());
    if (session !== undefined) {
      try {
        await session.abort();
        await session.waitForIdle();
      } finally {
        session.dispose();
      }
    }
  }

  private async scan() {
    // Validate files independently, then exclude every copy of a duplicate session ID.
    // 1. Resolve candidates through the shared project path boundary.
    // 2. Retain safe diagnostics without leaking absolute paths.
    // 3. Reject ambiguous identities without choosing an arbitrary file.
    await resolveInsideProject(this.root, ".cleo/sessions");
    const valid: { file: string; validated: Awaited<ReturnType<typeof validateSessionFile>> }[] =
      [];
    const invalid: SessionFileProblem[] = [];
    for (const name of await readdir(this.directory)) {
      if (!name.endsWith(".jsonl")) continue;
      try {
        const target = await resolveInsideProject(this.root, `.cleo/sessions/${name}`);
        valid.push({
          file: target.absolutePath,
          validated: await validateSessionFile(target.absolutePath, this.projectId),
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
    return { valid: unique, invalid };
  }

  private assertOpen(): void {
    if (this.closed) throw new AppError("GENERATION_CANCELLED", "项目 Session 存储已关闭。");
  }

  private assertOwned(manager: SessionManager): void {
    this.assertOpen();
    if (this.managers.get(manager.getSessionId()) !== manager)
      throw new AppError("SESSION_INVALID", "Session 实例不属于当前运行。");
  }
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

function hasConversation(manager: SessionManager): boolean {
  // Match pi's deferred-file rule using only public native entries.
  return manager
    .getEntries()
    .some(
      (entry) =>
        entry.type === "message" &&
        (entry.message.role === "user" || entry.message.role === "assistant"),
    );
}
