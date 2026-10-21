import { MessageSquareText } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  DesktopChatMessageEvent,
  DesktopSessionItem,
  DesktopSessionEntry,
  DesktopProjectState,
  DesktopToolApprovalChoice,
} from "../../../../shared/desktop-api.js";
import { DesktopChatClient } from "../../desktop-chat-client.js";
import { ChatComposer } from "./ChatComposer.js";
import { SessionChat } from "./SessionChat.js";
import { SessionList } from "./SessionList.js";
import {
  createOptimisticUserMessage,
  updateStreamingAssistantMessage,
} from "./chat-stream-state.js";

type ApprovalEvent = Extract<DesktopChatMessageEvent, { type: "tool-approval-requested" }>;
interface SessionView {
  readonly entries: readonly DesktopSessionEntry[];
  readonly draft: string;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly approvals: readonly ApprovalEvent[];
  readonly resolvingApprovalId: string | null;
  readonly requestId: string | null;
  readonly activity: string | null;
  readonly reasoningMessageId: string | null;
}
function emptyView(): SessionView {
  // Create independent transient view state for one native session.
  return {
    entries: [],
    draft: "",
    loaded: false,
    error: null,
    approvals: [],
    resolvingApprovalId: null,
    requestId: null,
    activity: null,
    reasoningMessageId: null,
  };
}

export interface ChatPanelProps {
  readonly projectState: DesktopProjectState;
}

export function ChatPanel({ projectState }: ChatPanelProps): ReactNode {
  // Keep independent session views while project use cases own execution and persistence.
  // 1. Load native session metadata and retain per-session drafts and live output.
  // 2. Correlate parallel tasks and approvals without a global sending flag.
  // 3. Replace temporary output with saved native history after every outcome.
  const projectId = projectState.status === "open" ? projectState.project.id : null;
  const client = useRef(new DesktopChatClient(window.cleodoc)).current;
  const mounted = useRef(true);
  const requests = useRef(new Map<string, string>());
  const [sessions, setSessions] = useState<readonly DesktopSessionItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [views, setViews] = useState<Readonly<Record<string, SessionView>>>({});
  const [newDraft, setNewDraft] = useState("");
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [listScrollTop, setListScrollTop] = useState(0);

  useEffect(() => {
    mounted.current = true;
    if (projectId !== null) void loadList();
    return () => {
      mounted.current = false;
    };
  }, [projectId]);

  function updateView(sessionId: string, update: (view: SessionView) => SessionView): void {
    if (mounted.current)
      setViews((current) => ({
        ...current,
        [sessionId]: update(current[sessionId] ?? emptyView()),
      }));
  }

  async function loadList(): Promise<void> {
    // Refresh persisted metadata while retaining explicitly created in-memory drafts.
    // 1. Query native records within the captured project scope.
    // 2. Merge only unsaved local drafts and expose invalid-file diagnostics.
    // 3. Ignore unmounted views and settle list loading after every outcome.
    if (projectId === null) return;
    setLoading(true);
    try {
      const result = await window.cleodoc.listSessions({ projectId });
      if (!mounted.current) return;
      if (result.outcome === "error") setListError(result.error.message);
      else {
        setSessions((current) => [
          ...result.sessions,
          ...current.filter(
            (item) =>
              item.messageCount === 0 && !result.sessions.some((saved) => saved.id === item.id),
          ),
        ]);
        setListError(
          result.invalid.length > 0
            ? result.invalid.map((item) => `${item.fileName}：${item.message}`).join("；")
            : null,
        );
      }
    } catch {
      if (mounted.current) setListError("无法加载项目对话。");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }

  async function loadHistory(sessionId: string): Promise<void> {
    // Use the original ordered branch, including tools and compaction boundaries.
    if (projectId === null) return;
    try {
      const result = await window.cleodoc.getSessionHistory({ projectId, sessionId });
      if (result.outcome === "error")
        updateView(sessionId, (view) => ({ ...view, loaded: true, error: result.error.message }));
      else updateView(sessionId, (view) => ({ ...view, loaded: true, entries: result.entries }));
    } catch {
      updateView(sessionId, (view) => ({ ...view, error: "无法读取已保存的对话记录。" }));
    }
  }

  function openSession(session: DesktopSessionItem): void {
    setSelectedId(session.id);
    if (!views[session.id]?.loaded) void loadHistory(session.id);
  }

  async function startSession(prompt: string): Promise<void> {
    // Create a native draft before submitting its first turn without blocking other sessions.
    if (projectId === null || creating) return;
    setCreating(true);
    try {
      const result = await window.cleodoc.createSession({ projectId });
      if (!mounted.current) return;
      if (result.outcome === "error") {
        setListError(result.error.message);
        return;
      }
      setSessions((current) => [result.session, ...current]);
      setSelectedId(result.session.id);
      setNewDraft("");
      void perform(result.session, { kind: "send", prompt });
    } catch {
      if (mounted.current) setListError("无法创建新对话。");
    } finally {
      if (mounted.current) setCreating(false);
    }
  }

  async function perform(
    session: DesktopSessionItem,
    operation: { kind: "send"; prompt: string } | { kind: "compact" },
  ): Promise<void> {
    // Run one session independently and reconcile all outcomes with the JSONL fact source.
    // 1. Register the request before awaiting IPC and show only temporary live output.
    // 2. Preserve errors and unsent drafts without retrying a possibly committed action.
    // 3. Refresh native history, clear approvals and release this session's busy state.
    if (projectId === null || requests.current.has(session.id)) return;
    const request =
      operation.kind === "send"
        ? client.continueSession(projectId, session.id, operation.prompt, acceptEvent)
        : client.compactSession(projectId, session.id, acceptEvent);
    requests.current.set(session.id, request.requestId);
    updateView(session.id, (view) => ({
      ...view,
      loaded: true,
      error: null,
      requestId: request.requestId,
      activity: operation.kind === "compact" ? "正在压缩上下文…" : "正在生成…",
      draft: operation.kind === "send" ? "" : view.draft,
      entries:
        operation.kind === "send"
          ? [...view.entries, createOptimisticUserMessage(request.requestId, operation.prompt)]
          : view.entries,
    }));
    try {
      const result = await request.result;
      if (result.outcome === "error") {
        updateView(session.id, (view) => ({
          ...view,
          error: result.error.message,
          draft: operation.kind === "send" && view.draft === "" ? operation.prompt : view.draft,
        }));
      }
    } catch {
      updateView(session.id, (view) => ({
        ...view,
        error: "无法确认请求结果，请检查已保存记录后再决定是否继续。",
      }));
    } finally {
      if (mounted.current) {
        await loadHistory(session.id);
        await loadList();
        updateView(session.id, (view) => ({
          ...view,
          requestId: null,
          activity: null,
          approvals: [],
          reasoningMessageId: null,
        }));
      }
      requests.current.delete(session.id);
    }
  }

  function acceptEvent(event: DesktopChatMessageEvent): void {
    // Route each correlated native event into only its session's visible state.
    // 1. Queue simultaneous tool approvals and remove them by their unique approval IDs.
    // 2. Append text and reasoning independently without touching persisted entry order.
    // 3. Show native tool and compaction progress without changing other sessions.
    updateView(event.sessionId, (view) => {
      // Merge one native event without affecting another session's view.
      // 1. Queue or remove an exact approval request.
      // 2. Append live reasoning and text to this request's temporary entry.
      // 3. Update only transient tool and compaction progress.
      if (event.type === "tool-approval-requested")
        return { ...view, approvals: [...view.approvals, event] };
      if (event.type === "tool-approval-ended")
        return {
          ...view,
          approvals: view.approvals.filter((item) => item.approvalId !== event.approvalId),
        };
      if (event.type === "text-delta" || event.type === "reasoning-delta")
        return {
          ...view,
          entries: updateStreamingAssistantMessage(
            view.entries,
            `streaming-${event.requestId}`,
            event.type,
            event.text,
          ),
          reasoningMessageId:
            event.type === "reasoning-delta" ? `streaming-${event.requestId}` : null,
        };
      const activity =
        event.type === "tool-start"
          ? `正在执行：${event.toolName}`
          : event.type === "tool-end"
            ? `${event.toolName}：${event.isError ? "未完成" : "已完成"}`
            : event.type === "compaction-start"
              ? "正在压缩上下文…"
              : "压缩处理结束";
      return { ...view, activity, reasoningMessageId: null };
    });
  }

  async function resolveApproval(
    approval: ApprovalEvent,
    choice: DesktopToolApprovalChoice,
  ): Promise<void> {
    // Send the exact approval scope and keep the decision controls disabled until it settles.
    // 1. Prevent duplicate clicks on the currently displayed approval.
    // 2. Leave queue removal to the correlated ended event from Main.
    // 3. Restore interactive controls after transport failure so cancellation remains available.
    if (views[approval.sessionId]?.resolvingApprovalId === approval.approvalId) return;
    updateView(approval.sessionId, (view) => ({
      ...view,
      resolvingApprovalId: approval.approvalId,
    }));
    try {
      const result = await window.cleodoc.resolveToolApproval({
        projectId: approval.projectId,
        sessionId: approval.sessionId,
        approvalId: approval.approvalId,
        choice,
      });
      if (result.outcome === "error")
        updateView(approval.sessionId, (view) => ({ ...view, error: result.error.message }));
    } catch {
      updateView(approval.sessionId, (view) => ({
        ...view,
        error: "无法提交授权决定，请重试或停止本次任务。",
      }));
    } finally {
      updateView(approval.sessionId, (view) => ({ ...view, resolvingApprovalId: null }));
    }
  }

  async function cancel(sessionId: string): Promise<void> {
    // Stop only the request currently displayed for this session.
    const requestId = requests.current.get(sessionId);
    if (projectId === null || requestId === undefined) return;
    try {
      const result = await window.cleodoc.cancelChat({ projectId, sessionId, requestId });
      if (result.outcome === "error")
        updateView(sessionId, (view) => ({ ...view, error: result.error.message }));
    } catch {
      updateView(sessionId, (view) => ({ ...view, error: "无法停止任务，请稍后重试。" }));
    }
  }

  async function rename(sessionId: string, title: string): Promise<void> {
    // Update the title through the project use case and retain the native session identity.
    if (projectId === null) return;
    try {
      const result = await window.cleodoc.renameSession({ projectId, sessionId, title });
      if (result.outcome === "error")
        updateView(sessionId, (view) => ({ ...view, error: result.error.message }));
      else if (mounted.current)
        setSessions((current) =>
          current.map((item) => (item.id === sessionId ? { ...item, title } : item)),
        );
    } catch {
      updateView(sessionId, (view) => ({ ...view, error: "无法保存对话标题。" }));
    }
  }

  const selected = sessions.find((session) => session.id === selectedId) ?? null;
  const view = selected === null ? emptyView() : (views[selected.id] ?? emptyView());
  const approval = view.approvals[0];
  if (projectId === null)
    return (
      <aside className="grid place-content-center border-l border-border p-8 text-muted-foreground">
        <MessageSquareText />
        <p>打开项目后开始对话。</p>
      </aside>
    );
  return (
    <aside className="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] border-l border-border bg-surface">
      {selected === null ? (
        <SessionList
          sessions={sessions}
          loading={loading}
          error={listError}
          scrollTop={listScrollTop}
          onSelect={openSession}
          onScrollTopChange={setListScrollTop}
          states={Object.fromEntries(
            Object.entries(views).map(([id, value]) => [
              id,
              value.approvals.length > 0 ? "等待授权" : value.requestId !== null ? "运行中" : "",
            ]),
          )}
        />
      ) : (
        <SessionChat
          session={selected}
          entries={view.entries}
          loading={!view.loaded}
          error={view.error}
          activity={view.activity}
          busy={view.requestId !== null}
          streamingReasoningMessageId={view.reasoningMessageId}
          onBack={() => setSelectedId(null)}
          onRename={(title) => void rename(selected.id, title)}
          onCompact={() => void perform(selected, { kind: "compact" })}
          onCancel={() => void cancel(selected.id)}
        />
      )}
      <ChatComposer
        value={selected === null ? newDraft : view.draft}
        disabled={creating || (selected !== null && view.requestId !== null)}
        placeholder={selected === null ? "开始新的对话…" : "继续当前对话…"}
        approval={
          approval === undefined
            ? null
            : {
                approvalLabel: approval.message,
                disabled: view.resolvingApprovalId === approval.approvalId,
                onAllowOnce: () => void resolveApproval(approval, "allow_once"),
                onReject: () => void resolveApproval(approval, "reject"),
                onAllowUntilExit: () => void resolveApproval(approval, "allow_until_exit"),
              }
        }
        onChange={(draft) =>
          selected === null
            ? setNewDraft(draft)
            : updateView(selected.id, (current) => ({ ...current, draft }))
        }
        onSubmit={(prompt) =>
          void (selected === null
            ? startSession(prompt)
            : perform(selected, { kind: "send", prompt }))
        }
      />
    </aside>
  );
}
