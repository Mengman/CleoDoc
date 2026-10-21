import { ArrowLeft, Pencil, Scissors, Square } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { DesktopSessionItem, DesktopSessionEntry } from "../../../../shared/desktop-api.js";
import { Button } from "../ui/button.js";
import { SessionHistoryEntryView } from "./SessionHistoryEntryView.js";

export interface SessionChatProps {
  readonly session: DesktopSessionItem;
  readonly entries: readonly DesktopSessionEntry[];
  readonly busy: boolean;
  readonly activity: string | null;
  readonly onRename: (title: string) => void;
  readonly onCompact: () => void;
  readonly onCancel: () => void;
  readonly loading: boolean;
  readonly error: string | null;
  readonly streamingReasoningMessageId: string | null;
  readonly onBack: () => void;
}

export function SessionChat({
  session,
  entries,
  busy,
  activity,
  onRename,
  onCompact,
  onCancel,
  loading,
  error,
  streamingReasoningMessageId,
  onBack,
}: SessionChatProps): ReactNode {
  // Keep the selected session title fixed and its newest messages in view.
  // 1. Scroll to the bottom after messages finish loading or a reply completes.
  // 2. Keep navigation outside the scrollable message stream.
  // 3. Render loading, error, empty, or current message states in the stream.
  const streamReference = useRef<HTMLDivElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");

  useEffect(() => {
    if (!loading && error === null) {
      streamReference.current?.scrollTo({ top: streamReference.current.scrollHeight });
    }
  }, [error, loading, entries]);

  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">
      <header className="flex min-h-[52px] items-center gap-2.5 border-b border-border bg-surface px-[18px]">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onBack}
          aria-label="返回对话列表"
        >
          <ArrowLeft />
        </Button>
        {renaming ? (
          <form
            className="flex min-w-0 flex-1 gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) {
                onRename(title.trim());
                setRenaming(false);
              }
            }}
          >
            <input
              autoFocus
              value={title}
              maxLength={200}
              aria-label="对话标题"
              onChange={(event) => setTitle(event.target.value)}
              className="min-w-0 flex-1 rounded border border-input bg-background px-2 text-xs"
            />
            <Button size="sm" disabled={busy || !title.trim()} type="submit">
              保存
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setRenaming(false)}>
              取消
            </Button>
          </form>
        ) : (
          <>
            <h2 className="m-0 min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] text-foreground">
              {session.title?.trim() || session.firstMessage?.slice(0, 60) || "未命名对话"}
            </h2>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              aria-label="重命名对话"
              onClick={() => {
                setTitle(session.title ?? "");
                setRenaming(true);
              }}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={busy || entries.length === 0}
              aria-label="压缩上下文"
              onClick={onCompact}
            >
              <Scissors />
            </Button>
            {busy ? (
              <Button variant="ghost" size="icon-sm" aria-label="停止当前任务" onClick={onCancel}>
                <Square />
              </Button>
            ) : null}
          </>
        )}
      </header>
      <div
        ref={streamReference}
        className="min-h-0 overflow-x-hidden overflow-y-auto p-[18px] [scrollbar-gutter:stable]"
        role="log"
        aria-label="当前对话"
      >
        {loading ? (
          <p className="my-6 text-center text-[10px] text-muted-foreground">正在加载对话…</p>
        ) : null}
        {error !== null ? (
          <p className="my-6 text-center text-[10px] text-destructive">{error}</p>
        ) : null}
        {!loading && error === null && entries.length === 0 ? (
          <p className="my-6 text-center text-[10px] text-muted-foreground">
            当前对话暂无可显示的消息
          </p>
        ) : null}
        {activity !== null ? (
          <p role="status" className="text-[11px] text-muted-foreground">
            {activity}
          </p>
        ) : null}
        {entries.map((message) => (
          <SessionHistoryEntryView
            key={message.id}
            entry={message}
            reasoningStreaming={message.id === streamingReasoningMessageId}
          />
        ))}
      </div>
    </div>
  );
}
