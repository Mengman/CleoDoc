import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  X as CloseIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import type { MaterialImportTask } from "../../../../shared/desktop-api.js";
import { importStageLabels, materialImportStatusLabel } from "../../lib/material-import-labels.js";

export interface MaterialImportHistoryProps {
  readonly tasks: readonly MaterialImportTask[];
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onCleanup: (taskId: string) => Promise<boolean>;
}

export function MaterialImportHistory({
  tasks,
  expanded,
  onToggle,
  onCleanup,
}: MaterialImportHistoryProps): ReactNode {
  // Show the import history of the active project with one row per imported file.
  // 1. Keep one compact header row that collapses the history to the bottom of the sidebar.
  // 2. Show the newest import first and animate only the row that is currently running.
  // 3. Offer cleanup for the failed row whose material is still stored in the project.
  const [cleaningTaskId, setCleaningTaskId] = useState<string | null>(null);

  async function cleanup(taskId: string): Promise<void> {
    if (cleaningTaskId !== null) return;
    setCleaningTaskId(taskId);
    try {
      await onCleanup(taskId);
    } finally {
      setCleaningTaskId(null);
    }
  }

  return (
    <section className="border-t border-border pt-1.5" aria-label="导入历史">
      <HistoryHeader expanded={expanded} onToggle={onToggle} />
      {expanded ? (
        tasks.length === 0 ? (
          <p className="m-0 px-1 py-3 text-[10px] text-muted-foreground">暂无导入记录</p>
        ) : (
          <ul className="m-0 mt-1 grid max-h-[196px] content-start gap-1 overflow-auto p-0">
            {tasks.map((task) => (
              <li key={task.taskId}>
                <ImportHistoryRow
                  task={task}
                  cleaning={cleaningTaskId === task.taskId}
                  disabled={cleaningTaskId !== null}
                  onCleanup={() => void cleanup(task.taskId)}
                />
              </li>
            ))}
          </ul>
        )
      ) : undefined}
    </section>
  );
}

function HistoryHeader({
  expanded,
  onToggle,
}: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  // Render the single collapse control shared by the expanded and collapsed history states.
  return (
    <button
      type="button"
      className="flex w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-[10px] tracking-[0.04em] text-muted-foreground hover:text-foreground [&>svg]:size-3"
      aria-expanded={expanded}
      aria-label={expanded ? "折叠导入历史" : "展开导入历史"}
      onClick={onToggle}
    >
      {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
      <span>导入历史</span>
    </button>
  );
}

function ImportHistoryRow({
  task,
  cleaning,
  disabled,
  onCleanup,
}: {
  readonly task: MaterialImportTask;
  readonly cleaning: boolean;
  readonly disabled: boolean;
  readonly onCleanup: () => void;
}): ReactNode {
  // Render one history row with the current stage of a running import or the final result.
  // 1. Animate only the running row so finished rows stay visually quiet.
  // 2. Show a short failure reason because failures are no longer reported in a dialog.
  // 3. Expose cleanup only for a failed row whose imported material still exists.
  const running = task.status === "running";
  const stageText = running && task.stage !== null ? importStageLabels[task.stage] : "";
  const resultText = importResultText(task);

  return (
    <div className="flex items-center gap-1.5 rounded-md bg-surface-raised px-2 py-[6px]">
      <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[10px] text-foreground">
        {task.fileName}
      </span>
      {running ? (
        <span className="import-stage-shimmer shrink-0 text-[10px]">{stageText}</span>
      ) : (
        <span
          className={`shrink-0 text-[10px] ${
            task.status === "failed" ? "text-destructive" : "text-muted-foreground"
          }`}
        >
          {resultText}
        </span>
      )}
      {task.status === "failed" && task.requiresCleanup ? (
        <button
          type="button"
          className="grid size-[18px] flex-none place-items-center rounded-md text-muted-foreground hover:bg-destructive hover:text-destructive-foreground disabled:cursor-default disabled:opacity-50 [&>svg]:size-[11px]"
          aria-label={"清理 " + task.fileName}
          title="清理导入失败的资料"
          disabled={disabled}
          onClick={onCleanup}
        >
          <CloseIcon />
        </button>
      ) : cleaning ? (
        <span className="shrink-0 text-[10px] text-muted-foreground">清理中…</span>
      ) : undefined}
    </div>
  );
}

function importResultText(task: MaterialImportTask): string {
  // Build the static result text for one finished import history row.
  if (task.status === "failed") {
    return "失败 · " + (task.error === null ? "导入失败" : task.error.message);
  }
  if (task.status === "succeeded") return materialImportStatusLabel.succeeded;
  if (task.status === "cleaned") return materialImportStatusLabel.cleaned;
  return "";
}
