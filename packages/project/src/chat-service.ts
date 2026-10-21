import {
  AppError,
  type AgentRunInput,
  type AgentSessions,
  type ChatEvent,
  type ChatRunResult,
  type SessionSummary,
  type SessionList,
  type SessionHistoryEntry,
} from "../../contracts/src/index.js";
import type { ProjectRuntime } from "./project-runtime.js";

export class ChatService {
  private readonly running = new Map<
    string,
    { cancel(): void; readonly promise: Promise<unknown> }
  >();

  constructor(
    private readonly runtime: Pick<
      ProjectRuntime,
      "project" | "instructions" | "startTask" | "signal"
    >,
    private readonly agent: AgentSessions,
    private readonly readSystemInstructions: () => Promise<string>,
  ) {}

  create(): SessionSummary {
    this.runtime.signal.throwIfAborted();
    return this.agent.create();
  }

  list(): Promise<SessionList> {
    this.runtime.signal.throwIfAborted();
    return this.agent.list();
  }

  async rename(sessionId: string, title: string): Promise<void> {
    // Store one bounded user title through the native session metadata port.
    this.assertIdle(sessionId);
    if (typeof title !== "string" || title.trim() === "" || title.trim().length > 200)
      throw new AppError("VALIDATION_ERROR", "Session 标题需要为 1～200 个字符。");
    await this.runtime.startTask(() => this.agent.rename(sessionId, title.trim())).promise;
  }

  history(sessionId: string): Promise<SessionHistoryEntry[]> {
    this.runtime.signal.throwIfAborted();
    return this.agent.history(sessionId);
  }

  send(input: {
    sessionId: string;
    text: string;
    onEvent?: (event: ChatEvent) => void;
  }): Promise<ChatRunResult> {
    if (typeof input.text !== "string" || input.text.trim() === "")
      throw new AppError("VALIDATION_ERROR", "请输入本次委托内容。");
    return this.run(input, (request) => this.agent.prompt({ ...request, text: input.text }));
  }

  compact(input: { sessionId: string; onEvent?: (event: ChatEvent) => void }): Promise<void> {
    return this.run(input, (request) => this.agent.compact(request));
  }

  async cancel(sessionId: string): Promise<boolean> {
    // Cancel only the matching in-flight request and wait until native work and persistence settle.
    const running = this.running.get(sessionId);
    if (running === undefined) return false;
    running.cancel();
    await running.promise.catch(() => undefined);
    return true;
  }

  async close(): Promise<void> {
    // Settle accepted work before releasing the underlying native sessions.
    for (const task of this.running.values()) task.cancel();
    await Promise.allSettled([...this.running.values()].map((task) => task.promise));
    await this.agent.close();
  }

  private run<T>(
    input: { sessionId: string; onEvent?: (event: ChatEvent) => void },
    operation: (request: AgentRunInput) => Promise<T>,
  ): Promise<T> {
    // Serialize model operations within each session and refresh both explicit instructions per run.
    // 1. Reject overlapping work only for the same session.
    // 2. Read the current system and project instructions within the project task lifetime.
    // 3. Clear the busy state only after the adapter has settled and checked persistence.
    this.assertIdle(input.sessionId);
    if (typeof input.sessionId !== "string" || input.sessionId.trim() === "")
      throw new AppError("VALIDATION_ERROR", "Session ID 无效。");
    const task = this.runtime.startTask(async ({ signal }) => {
      // Load explicit instruction snapshots without scanning or uploading the rest of the project.
      const [system, project] = await Promise.all([
        this.readSystemInstructions(),
        this.runtime.instructions.read(),
      ]);
      signal.throwIfAborted();
      return operation({ ...input, instructions: { system, project: project.content }, signal });
    });
    const promise = task.promise.finally(() => {
      this.running.delete(input.sessionId);
    });
    this.running.set(input.sessionId, { cancel: task.cancel, promise });
    return promise;
  }

  private assertIdle(sessionId: string): void {
    this.runtime.signal.throwIfAborted();
    if (this.running.has(sessionId))
      throw new AppError("PROJECT_BUSY", "当前 Session 正在生成或压缩，请等待完成或先取消。");
  }
}
