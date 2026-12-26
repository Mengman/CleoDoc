import { ApplicationApprovals } from "@cleodoc/agent-tools";
import {
  AppError,
  type ChatEvent,
  type ChatRunResult,
  type SessionList,
  type SessionSummary,
  type SessionHistoryEntry,
  type ToolApprovalRequest,
  type ToolApprovalChoice,
} from "@cleodoc/contracts";
import type { ChatService } from "@cleodoc/project";
import type {
  DesktopChatMessageEvent,
  DesktopSessionOperationInput,
  ResolveDesktopToolApprovalInput,
  SendDesktopChatMessageInput,
} from "../shared/desktop-api.js";

interface ChatRoute {
  readonly projectId: string;
  readonly requestId: string;
  readonly emit: (event: DesktopChatMessageEvent) => void;
}
interface PendingApproval {
  readonly request: ToolApprovalRequest;
  readonly signal: AbortSignal;
  readonly resolve: (choice: ToolApprovalChoice) => void;
}

export class DesktopChatService {
  readonly approvals = new ApplicationApprovals((request, signal) =>
    this.requestApproval(request, signal),
  );
  private readonly routes = new Map<string, ChatRoute>();
  private readonly pendingApprovals = new Map<string, PendingApproval>();
  private readonly activityListeners = new Set<() => void>();

  constructor(private readonly runtime: { getChat(projectId: string): ChatService }) {}

  onActivityChanged(listener: () => void): () => void {
    this.activityListeners.add(listener);
    return () => {
      this.activityListeners.delete(listener);
    };
  }

  getActivitySummary(projectId: string): {
    readonly activeChatCount: number;
    readonly pendingApprovalCount: number;
  } {
    // Count active runs and pending approvals scoped to the requested project.
    let activeChatCount = 0;
    for (const route of this.routes.values()) {
      if (route.projectId === projectId) activeChatCount += 1;
    }
    let pendingApprovalCount = 0;
    for (const pending of this.pendingApprovals.values()) {
      if (pending.request.projectId === projectId && !pending.signal.aborted) {
        pendingApprovalCount += 1;
      }
    }
    return { activeChatCount, pendingApprovalCount };
  }

  private notifyActivity(): void {
    for (const listener of this.activityListeners) listener();
  }

  createSession(projectId: string): SessionSummary {
    return this.runtime.getChat(projectId).create();
  }

  listSessions(projectId: string): Promise<SessionList> {
    return this.runtime.getChat(projectId).list();
  }

  history(projectId: string, sessionId: string): Promise<SessionHistoryEntry[]> {
    return this.runtime.getChat(projectId).history(sessionId);
  }

  rename(projectId: string, sessionId: string, title: string): Promise<void> {
    return this.runtime.getChat(projectId).rename(sessionId, title);
  }

  send(input: SendDesktopChatMessageInput, emit: ChatRoute["emit"]): Promise<ChatRunResult> {
    return this.run(input, emit, (chat, onEvent) =>
      chat.send({ sessionId: input.sessionId, text: input.prompt, onEvent }),
    );
  }

  compact(input: DesktopSessionOperationInput, emit: ChatRoute["emit"]): Promise<void> {
    return this.run(input, emit, (chat, onEvent) =>
      chat.compact({ sessionId: input.sessionId, onEvent }),
    );
  }

  async cancel(input: DesktopSessionOperationInput): Promise<boolean> {
    const chat = this.runtime.getChat(input.projectId);
    const route = this.routes.get(routeKey(input));
    if (route?.requestId !== input.requestId) return false;
    return chat.cancel(input.sessionId);
  }

  resolveToolApproval(input: ResolveDesktopToolApprovalInput): boolean {
    // Accept only a live approval in the active project and matching session.
    this.runtime.getChat(input.projectId);
    const pending = this.pendingApprovals.get(input.approvalId);
    if (
      pending === undefined ||
      pending.signal.aborted ||
      pending.request.projectId !== input.projectId ||
      pending.request.sessionId !== input.sessionId
    )
      return false;
    this.pendingApprovals.delete(input.approvalId);
    this.notifyActivity();
    pending.resolve(input.choice);
    return true;
  }

  private async run<T>(
    input: DesktopSessionOperationInput,
    emit: ChatRoute["emit"],
    operation: (chat: ChatService, onEvent: (event: ChatEvent) => void) => Promise<T>,
  ): Promise<T> {
    // Bind transport correlation to the project use case without owning another agent lifecycle.
    const chat = this.runtime.getChat(input.projectId);
    const key = routeKey(input);
    if (this.routes.has(key))
      throw new AppError("PROJECT_BUSY", "当前 Session 正在运行，请等待完成或先取消。");
    const route = { projectId: input.projectId, requestId: input.requestId, emit };
    this.routes.set(key, route);
    this.notifyActivity();
    try {
      return await operation(chat, (event) => emit({ ...event, requestId: input.requestId }));
    } finally {
      this.routes.delete(key);
      this.notifyActivity();
    }
  }

  private async requestApproval(
    request: ToolApprovalRequest,
    signal: AbortSignal,
  ): Promise<ToolApprovalChoice> {
    // Bridge one native tool approval to its invoking renderer and end it on cancellation.
    // 1. Require a live correlated operation before exposing the developer's message.
    // 2. Wait for an exact approval ID while observing native and project cancellation.
    // 3. Remove the pending request and notify the renderer on every outcome.
    signal.throwIfAborted();
    const route = this.routes.get(routeKey(request));
    if (route === undefined)
      throw new AppError("TOOL_AUTHORIZATION_DENIED", "当前工具没有可用的授权窗口。");
    const base = {
      projectId: request.projectId,
      sessionId: request.sessionId,
      requestId: route.requestId,
      approvalId: request.requestId,
    };
    let cancel = (): void => undefined;
    try {
      return await new Promise<ToolApprovalChoice>((resolve, reject) => {
        // Register before emitting so an immediate renderer decision cannot be lost.
        cancel = () => reject(new AppError("GENERATION_CANCELLED", "工具授权已取消。"));
        signal.addEventListener("abort", cancel, { once: true });
        this.pendingApprovals.set(request.requestId, { request, signal, resolve });
        this.notifyActivity();
        route.emit({
          ...base,
          type: "tool-approval-requested",
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          message: request.message,
        });
      });
    } finally {
      signal.removeEventListener("abort", cancel);
      this.pendingApprovals.delete(request.requestId);
      this.notifyActivity();
      route.emit({ ...base, type: "tool-approval-ended" });
    }
  }
}

function routeKey(input: { projectId: string; sessionId: string }): string {
  return JSON.stringify([input.projectId, input.sessionId]);
}
