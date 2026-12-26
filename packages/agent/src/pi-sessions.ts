import { mkdir } from "node:fs/promises";
import {
  SessionManager,
  type AgentSession,
  type AgentSessionEvent,
  type ToolDefinition,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import type { SoftwareConfig } from "@cleodoc/config";
import {
  AppError,
  type AgentSessions,
  type AgentRunInput,
  type ChatEvent,
  type ChatRunResult,
  type SessionSummary,
  type SessionList,
  type SessionHistoryEntry,
} from "@cleodoc/contracts";
import { resolveInsideProject } from "@cleodoc/filesystem";
import { checkpointSession, hasConversation, scanSessionFiles } from "./session-files.js";
import { projectSessionHistory, summarizeSession } from "./session-history.js";
import { createConfiguredAgentSession } from "./configured-agent-session.js";
import { configurePiModel, type PiModelOptions } from "./pi-model.js";
import { providerFailure } from "./pi-stream-errors.js";

export interface PiSessionsOptions {
  readonly root: string;
  readonly projectId: string;
  readonly signal: AbortSignal;
  readonly agentDir: string;
  readonly tools: readonly ToolDefinition[];
  readonly extensions?: {
    readonly factories: readonly ExtensionFactory[];
    readonly toolNames: readonly string[];
  };
  readonly getConfig: () => SoftwareConfig;
  readonly readApiKey: PiModelOptions["readApiKey"];
  readonly streamSimple?: PiModelOptions["streamSimple"];
  readonly idleTimeoutMs?: number;
}

interface SessionRunState {
  readonly input?: AgentRunInput;
  readonly controller: AbortController;
  readonly signal: AbortSignal;
  completion: Promise<void>;
  timeoutHandle?: ReturnType<typeof setTimeout>;
  maxToolRounds: number;
  toolRounds: number;
  error?: AppError;
}

interface CachedSession {
  readonly manager: SessionManager;
  agent: AgentSession | undefined;
  runState: SessionRunState | undefined;
  lastUsedAt: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export class PiSessions implements AgentSessions {
  private readonly sessions = new Map<string, CachedSession>();
  private closed = false;
  private closing: Promise<void> | undefined;
  private idleCleanup: Promise<void> = Promise.resolve();
  private idleTimer: ReturnType<typeof setInterval> | undefined;
  private unbindCancellation = (): void => undefined;

  private constructor(
    private readonly options: PiSessionsOptions,
    private readonly directory: string,
  ) {}

  static async open(options: PiSessionsOptions): Promise<PiSessions> {
    // Open the project session directory and start bounded idle reclamation.
    // 1. Validate the host policy and project directory boundary.
    // 2. Bind project shutdown before exposing the adapter.
    // 3. Reclaim idle records periodically without keeping the process alive.
    const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs <= 0)
      throw new AppError("CONFIG_ERROR", "Session 闲置回收时间必须为正整数。");
    const directory = (await resolveInsideProject(options.root, ".cleo/sessions")).absolutePath;
    await mkdir(directory, { recursive: true });
    options.signal.throwIfAborted();
    const adapter = new PiSessions(options, directory);
    const cancel = (): void => {
      void adapter.close().catch(() => undefined);
    };
    options.signal.addEventListener("abort", cancel, { once: true });
    adapter.unbindCancellation = () => options.signal.removeEventListener("abort", cancel);
    adapter.idleTimer = setInterval(
      () => adapter.reclaimIdle(idleTimeoutMs),
      Math.min(idleTimeoutMs, 60000),
    );
    adapter.idleTimer.unref();
    return adapter;
  }

  create(): SessionSummary {
    // Keep an empty native record in memory until a real user or assistant message is appended.
    this.assertOpen();
    const manager = SessionManager.create(this.options.root, this.directory);
    manager.appendCustomEntry("cleodoc-project", {
      schemaVersion: 1,
      projectId: this.options.projectId,
    });
    this.sessions.set(manager.getSessionId(), {
      manager,
      agent: undefined,
      runState: undefined,
      lastUsedAt: Date.now(),
    });
    return summarizeSession(manager);
  }

  async list(): Promise<SessionList> {
    // Discover validated saved records without initializing models or reviving idle sessions.
    // 1. Validate directory contents before asking pi to list healthy native records.
    // 2. Project native metadata and report invalid neighbors without loading models.
    this.assertOpen();
    const scan = await scanSessionFiles(this.options.root, this.options.projectId, this.directory);
    this.assertOpen();
    const records =
      scan.invalid.length === 0
        ? await SessionManager.listAll(this.directory)
        : scan.valid.map((item) => item.info);
    return {
      sessions: records.map((record) => ({
        id: record.id,
        title: record.name ?? null,
        firstMessage: record.firstMessage,
        createdAt: record.created.toISOString(),
        updatedAt: record.modified.toISOString(),
        messageCount: record.messageCount,
      })),
      invalid: scan.invalid.map((problem) => ({
        fileName: problem.fileName,
        message: problem.error.message,
      })),
    };
  }

  async rename(sessionId: string, title: string): Promise<void> {
    // Serialize metadata writes with generation on the same native record, without loading a model.
    const cached = await this.loadSession(sessionId);
    const state = this.beginRun(cached, this.options.signal);
    const pending = (async (): Promise<void> => {
      // Persist the native title and discard ahead-of-disk state on failure.
      try {
        cached.manager.appendSessionInfo(title);
        await this.checkpoint(cached);
      } catch (error) {
        await this.discard(sessionId, cached);
        if (error instanceof AppError) throw error;
        throw new AppError("IO_ERROR", "Session 标题保存失败，请重新打开后检查记录。", {
          cause: error,
        });
      } finally {
        this.endRun(cached, state);
      }
    })();
    this.trackCompletion(state, pending);
    return pending;
  }

  async history(sessionId: string): Promise<SessionHistoryEntry[]> {
    const cached = await this.loadSession(sessionId);
    return projectSessionHistory(cached.manager);
  }

  async prompt(input: AgentRunInput & { readonly text: string }): Promise<ChatRunResult> {
    // Run native generation and read its final result after persistence has settled.
    // 1. Preserve cancellation before prompt submission without losing an empty record.
    // 2. Let native generation handle tools and automatic compaction.
    // 3. Return the final text and cancellation outcome after save confirmation.
    const agent = await this.runOperation(input, async (agent, state) => {
      // Submit only an uncancelled prompt and retain a safe terminal provider failure.
      if (input.signal.aborted) return undefined;
      state.signal.throwIfAborted();
      await agent.prompt(input.text);
      const last = agent.messages.findLast((message) => message.role === "assistant");
      if (!state.signal.aborted && last?.role === "assistant" && last.stopReason === "error")
        state.error ??= providerFailure(last.errorMessage);
      return agent;
    });
    if (agent === undefined) return { sessionId: input.sessionId, status: "cancelled", text: "" };
    const last = agent.messages.findLast((message) => message.role === "assistant");
    return {
      sessionId: input.sessionId,
      status:
        input.signal.aborted || (last?.role === "assistant" && last.stopReason === "aborted")
          ? "cancelled"
          : "completed",
      text: agent.getLastAssistantText() ?? "",
    };
  }

  compact(input: AgentRunInput): Promise<void> {
    // Reject empty records before credential access and delegate the summary entirely to pi.
    return this.runOperation(
      input,
      async (agent, state) => {
        state.signal.throwIfAborted();
        await agent.compact();
      },
      (manager) => {
        if (!hasConversation(manager))
          throw new AppError("VALIDATION_ERROR", "当前 Session 还没有可压缩的消息。");
      },
    );
  }

  close(): Promise<void> {
    // Stop admission and every active session before releasing native objects.
    if (this.closing !== undefined) return this.closing;
    this.closed = true;
    clearInterval(this.idleTimer);
    this.unbindCancellation();
    for (const cached of this.sessions.values()) cached.runState?.controller.abort();
    this.closing = this.finishClose();
    return this.closing;
  }

  private async finishClose(): Promise<void> {
    // Wait for all accepted operations and release every record even after a save failure.
    const results = await Promise.allSettled(
      [...this.sessions.values()]
        .map((cached) => cached.runState?.completion)
        .concat(this.idleCleanup),
    );
    await Promise.all([...this.sessions.values()].map((cached) => this.releaseAgent(cached.agent)));
    this.sessions.clear();
    const failure = results.find(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof AppError &&
        result.reason.code === "IO_ERROR",
    );
    if (failure?.status === "rejected") throw failure.reason;
  }

  private reclaimIdle(timeoutMs: number): void {
    // Evict inactive native objects while preserving saved history and cleanup completion.
    // 1. Select records with no current operation and an idle native agent.
    // 2. Remove their runtime records while retaining every saved JSONL file.
    // 3. Retain cleanup completion so project close waits for extension teardown.
    const cutoff = Date.now() - timeoutMs;
    for (const [id, cached] of this.sessions) {
      if (
        cached.runState !== undefined ||
        cached.lastUsedAt > cutoff ||
        cached.agent?.isIdle === false
      )
        continue;
      this.sessions.delete(id);
      this.idleCleanup = Promise.all([this.idleCleanup, this.releaseAgent(cached.agent)]).then(
        () => undefined,
      );
    }
  }

  private async loadSession(sessionId: string): Promise<CachedSession> {
    // Resolve only validated project records, rechecking the cache after asynchronous discovery.
    // 1. Retain unpersisted native identities while checking the directory boundary.
    // 2. Validate saved IDs and reject ambiguous or foreign files.
    // 3. Reuse a concurrently loaded record or open exactly one native manager.
    this.assertOpen();
    const current = this.sessions.get(sessionId);
    if (
      current !== undefined &&
      (!hasConversation(current.manager) || current.runState !== undefined)
    ) {
      await resolveInsideProject(this.options.root, ".cleo/sessions");
      this.assertOpen();
      if (this.sessions.get(sessionId) !== current)
        throw new AppError("SESSION_NOT_FOUND", "空白 Session 已回收，请新建对话。");
      current.lastUsedAt = Date.now();
      return current;
    }
    const scan = await scanSessionFiles(this.options.root, this.options.projectId, this.directory);
    this.assertOpen();
    const candidate = scan.valid.find((item) => item.validated.header.id === sessionId);
    if (candidate === undefined)
      throw new AppError("SESSION_NOT_FOUND", "当前项目中找不到可用的 Session。");
    const existing = this.sessions.get(sessionId);
    if (existing !== undefined) {
      existing.lastUsedAt = Date.now();
      return existing;
    }
    let manager: SessionManager;
    try {
      manager = SessionManager.open(candidate.file, this.directory, this.options.root);
      if (manager.getSessionId() !== sessionId) throw new Error("Session identity changed");
    } catch (error) {
      throw new AppError("SESSION_INVALID", "Session 无法恢复，请检查原始记录。", { cause: error });
    }
    const cached: CachedSession = {
      manager,
      agent: undefined,
      runState: undefined,
      lastUsedAt: Date.now(),
    };
    this.sessions.set(sessionId, cached);
    return cached;
  }

  private beginRun(
    cached: CachedSession,
    signal: AbortSignal,
    input?: AgentRunInput,
  ): SessionRunState {
    // Claim this record before any model preparation so other sessions remain independent.
    this.assertOpen();
    signal.throwIfAborted();
    if (cached.runState !== undefined)
      throw new AppError("PROJECT_BUSY", "当前 Session 正在生成、压缩或保存，请等待完成或先取消。");
    const controller = new AbortController();
    const state: SessionRunState = {
      input,
      controller,
      signal: AbortSignal.any([signal, this.options.signal, controller.signal]),
      completion: Promise.resolve(),
      toolRounds: 0,
      maxToolRounds: 0,
    };
    cached.runState = state;
    cached.lastUsedAt = Date.now();
    return state;
  }

  private trackCompletion(state: SessionRunState, pending: Promise<unknown>): void {
    state.completion = pending.then(() => undefined);
    void state.completion.catch(() => undefined);
  }

  private endRun(cached: CachedSession, state: SessionRunState): void {
    clearTimeout(state.timeoutHandle);
    cached.runState = undefined;
    cached.lastUsedAt = Date.now();
  }

  private checkpoint(cached: CachedSession): Promise<void> {
    // Validate and synchronize the native record at an operation boundary.
    return checkpointSession(
      this.options.root,
      this.options.projectId,
      this.directory,
      cached.manager,
    );
  }

  private async discard(id: string, cached: CachedSession): Promise<void> {
    // Drop failed runtime state without rewriting or deleting the native transcript.
    try {
      await cached.agent?.abort();
    } finally {
      await this.releaseAgent(cached.agent);
      if (this.sessions.get(id) === cached) this.sessions.delete(id);
    }
  }

  private async releaseAgent(agent: AgentSession | undefined): Promise<void> {
    // Run native extension cleanup before invalidating its context and releasing the session.
    if (agent === undefined) return;
    try {
      await agent.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    } finally {
      agent.dispose();
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new AppError("GENERATION_CANCELLED", "项目 Session 已关闭。");
  }

  private async ensureAgent(cached: CachedSession, config: SoftwareConfig): Promise<AgentSession> {
    // Lazily construct one agent and bind its persistent callbacks to this record.
    if (cached.agent !== undefined) return cached.agent;
    const agent = await createConfiguredAgentSession({
      extensions: this.options.extensions,
      ...this.options,
      manager: cached.manager,
      config,
      getInstructions: () => cached.runState!.input!.instructions,
    });
    if (this.closed) {
      await this.releaseAgent(agent);
      this.assertOpen();
    }
    cached.agent = agent;
    this.bindAgent(cached);
    return agent;
  }

  private async syncConfiguration(cached: CachedSession, config: SoftwareConfig): Promise<void> {
    // Apply changes only at this session's next operation boundary, retaining its native identity.
    // 1. Refresh isolated provider registration and memory credentials.
    // 2. Reload changed instructions and reapply memory settings after native reload.
    // 3. Set the explicit model and reasoning preference without replacing the agent.
    const agent = cached.agent!;
    const { model, thinkingLevel } = await configurePiModel(agent.modelRuntime, {
      ...this.options,
      config,
    });
    const instructions = cached.runState!.input!.instructions;
    const expectedAppend = [
      ...(instructions.project === "" ? [] : [instructions.project]),
      ...(instructions.skills ?? []).filter((skill) => skill.trim() !== ""),
    ];
    if (
      agent.resourceLoader.getSystemPrompt() !== instructions.system ||
      JSON.stringify(agent.resourceLoader.getAppendSystemPrompt()) !==
        JSON.stringify(expectedAppend)
    )
      await agent.reload();
    agent.settingsManager.applyOverrides({
      compaction: config.agent.compaction,
      retry: {
        enabled: false,
        provider: { maxRetries: 0, timeoutMs: config.llm.timeouts.connectionMs },
      },
      cacheWarming: "off",
    });
    if (JSON.stringify(agent.model) !== JSON.stringify(model)) await agent.setModel(model);
    agent.setThinkingLevel(thinkingLevel);
  }

  private bindAgent(cached: CachedSession): void {
    // Install callbacks once and resolve the current run state through this cache entry.
    // 1. Preserve native turn scheduling while counting this operation's tool rounds.
    // 2. End at the configured budget and retain the completed tool results.
    // 3. Forward native events through the same persistent subscription.
    const agent = cached.agent!;
    const finishTurn = agent.agent.finishTurn;
    agent.agent.finishTurn = async (turn, signal) => {
      // Preserve native scheduling and limit only this session's current tool rounds.
      const decision = await finishTurn?.(turn, signal);
      const state = cached.runState;
      if (
        state !== undefined &&
        turn.toolResults.length > 0 &&
        ++state.toolRounds >= state.maxToolRounds
      ) {
        state.error = new AppError(
          "TOOL_EXECUTION_FAILED",
          "已达到本次工具轮数上限，已保存结果；可在当前 Session 继续。",
        );
        return { action: "end" };
      }
      return decision ?? undefined;
    };
    agent.subscribe((event) => this.forwardEvent(cached, event));
  }

  private forwardEvent(cached: CachedSession, event: AgentSessionEvent): void {
    // Route native events to the active receiver for this record only.
    // 1. Ignore events outside a model operation.
    // 2. Project native text, tools and compaction with the correct project and session IDs.
    // 3. Capture safe compaction failures without changing native summary behavior.
    const operation = cached.runState;
    if (operation?.input === undefined) return;
    const sessionId = cached.manager.getSessionId();
    const base = { projectId: this.options.projectId, sessionId };
    let projected: ChatEvent | undefined;
    if (event.type === "message_update") {
      const delta = event.assistantMessageEvent;
      if (delta.type === "text_delta" || delta.type === "thinking_delta")
        projected = {
          ...base,
          type: delta.type === "text_delta" ? "text-delta" : "reasoning-delta",
          text: delta.delta,
        };
    } else if (event.type === "tool_execution_start")
      projected = {
        ...base,
        type: "tool-start",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
      };
    else if (event.type === "tool_execution_end")
      projected = {
        ...base,
        type: "tool-end",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        isError: event.isError,
      };
    else if (event.type === "compaction_start")
      projected = { ...base, type: "compaction-start", reason: event.reason };
    else if (event.type === "compaction_end")
      projected = {
        ...base,
        type: "compaction-end",
        reason: event.reason,
        succeeded: event.result !== undefined && !event.aborted,
      };
    if (event.type === "compaction_end" && event.errorMessage !== undefined)
      operation.error ??= /Nothing to compact|Already compacted/u.test(event.errorMessage)
        ? new AppError("VALIDATION_ERROR", "当前 Session 可压缩内容不足，无需压缩。")
        : operation.signal.aborted
          ? new AppError("GENERATION_CANCELLED", "压缩已取消。")
          : providerFailure(event.errorMessage);
    if (projected !== undefined) {
      try {
        operation.input?.onEvent?.(projected);
      } catch {
        /* Observers cannot interrupt persistence. */
      }
    }
  }

  private async runOperation<T>(
    input: AgentRunInput,
    action: (agent: AgentSession, state: SessionRunState) => Promise<T>,
    validate?: (manager: SessionManager) => void,
  ): Promise<T> {
    const cached = await this.loadSession(input.sessionId);
    const state = this.beginRun(cached, input.signal, input);
    const pending = this.performOperation(cached, state, action, validate);
    this.trackCompletion(state, pending);
    return pending;
  }

  private async performOperation<T>(
    cached: CachedSession,
    state: SessionRunState,
    action: (agent: AgentSession, state: SessionRunState) => Promise<T>,
    validate?: (manager: SessionManager) => void,
  ): Promise<T> {
    // Prepare and execute one record independently of all other session operations.
    // 1. Validate early, fix the configuration snapshot and start cancellable operation limits.
    // 2. Lazily prepare or update the native agent and execute the explicit action.
    // 3. Confirm saved history and release only this operation's resources on every outcome.
    let unbind = (): void => undefined;
    let saved = false;
    try {
      validate?.(cached.manager);
      const config = structuredClone(this.options.getConfig());
      state.maxToolRounds = config.agent.maxToolRounds;
      state.timeoutHandle = setTimeout(() => {
        state.error ??= providerFailure("timeout");
        state.controller.abort();
      }, config.llm.timeouts.overallMs);
      const existed = cached.agent !== undefined;
      const agent = await this.ensureAgent(cached, config);
      if (existed) await this.syncConfiguration(cached, config);
      const cancel = (): void => {
        void agent.abort().catch(() => undefined);
      };
      state.signal.addEventListener("abort", cancel, { once: true });
      unbind = () => state.signal.removeEventListener("abort", cancel);
      const result = await action(agent, state);
      await agent.waitForIdle();
      await this.checkpoint(cached);
      saved = true;
      if (this.closed) throw new AppError("GENERATION_CANCELLED", "项目任务已取消。");
      if (state.error !== undefined) throw state.error;
      return result;
    } catch (error) {
      await cached.agent?.abort();
      try {
        if (error instanceof AppError && error.code === "IO_ERROR") throw error;
        if (!saved) await this.checkpoint(cached);
      } catch (saveError) {
        await this.discard(cached.manager.getSessionId(), cached);
        throw saveError;
      }
      if (state.error !== undefined) throw state.error;
      if (error instanceof AppError) throw error;
      if (state.signal.aborted) throw new AppError("GENERATION_CANCELLED", "操作已取消。");
      if (error instanceof Error && /Nothing to compact|Already compacted/u.test(error.message))
        throw new AppError("VALIDATION_ERROR", "当前 Session 可压缩内容不足，无需压缩。");
      throw providerFailure(error instanceof Error ? error.message : "");
    } finally {
      unbind();
      this.endRun(cached, state);
    }
  }
}
