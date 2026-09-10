import { useCallback, useEffect, useRef, useState } from "react";

import type { MaterialImportTask } from "../../../shared/desktop-api.js";
import { importStageLabels } from "../lib/material-import-labels.js";

const statusDismissDelayMs = 15_000;

export interface MaterialImportMonitor {
  readonly tasks: readonly MaterialImportTask[];
  readonly statusLabel: string | null;
  acknowledgeStatus(): void;
}

/**
 * Mirror the active project's material import history and decide when the status bar may show it.
 * 1. Follow pushed snapshots for the active project and read one snapshot when mounting.
 * 2. Discard the whole history when the project changes or closes so nothing crosses projects.
 * 3. Keep a finished import visible briefly and keep a failed one visible until it is acknowledged.
 */
export function useMaterialImports(projectId: string | null): MaterialImportMonitor {
  const [tasks, setTasks] = useState<readonly MaterialImportTask[]>([]);
  const [acknowledgedFailures, setAcknowledgedFailures] = useState(0);
  const [awaitingDismissal, setAwaitingDismissal] = useState(false);
  const wasRunning = useRef(false);
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Track one project session's import snapshots without retaining state across projects.
    // 1. Clear the visible history and any pending dismissal before subscribing again.
    // 2. Accept only events for the project identity captured by this effect run.
    // 3. Read the current snapshot so a late-mounted view still shows the true state.
    setTasks([]);
    setAcknowledgedFailures(0);
    setAwaitingDismissal(false);
    wasRunning.current = false;
    clearDismissalTimer();
    if (projectId === null) return () => undefined;
    let active = true;
    const stopListening = window.cleodoc.onMaterialImportProgress((event) => {
      if (!active || event.projectId !== projectId) return;
      applySnapshot(event.tasks);
    });
    void window.cleodoc
      .getMaterialImportHistory()
      .then((result) => {
        if (active && result.outcome === "success") applySnapshot(result.tasks);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      stopListening();
      clearDismissalTimer();
    };
  }, [projectId]);

  function clearDismissalTimer(): void {
    if (dismissTimer.current !== null) clearTimeout(dismissTimer.current);
    dismissTimer.current = null;
  }

  function applySnapshot(nextTasks: readonly MaterialImportTask[]): void {
    // Publish one snapshot and open the short post-import visibility window when work has finished.
    // 1. Show the row while an import is running and cancel any pending dismissal.
    // 2. After the last running import settles, hide the status bar unless a failure awaits attention.
    const running = nextTasks.some((task) => task.status === "running");
    setTasks(nextTasks);
    if (running) {
      wasRunning.current = true;
      clearDismissalTimer();
      setAwaitingDismissal(false);
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    if (nextTasks.some((task) => task.status === "failed")) {
      setAwaitingDismissal(false);
      return;
    }
    setAwaitingDismissal(true);
    clearDismissalTimer();
    dismissTimer.current = setTimeout(() => {
      dismissTimer.current = null;
      setAwaitingDismissal(false);
    }, statusDismissDelayMs);
  }

  const runningTask = tasks.find((task) => task.status === "running");
  const hasUnacknowledgedFailure =
    tasks.filter((task) => task.status === "failed").length > acknowledgedFailures;
  let statusLabel: string | null = null;
  if (runningTask !== undefined) {
    statusLabel =
      runningTask.stage === null
        ? "正在导入"
        : "正在导入 · " + importStageLabels[runningTask.stage];
  } else if (hasUnacknowledgedFailure) statusLabel = "导入失败";
  else if (awaitingDismissal) statusLabel = "导入完成";

  const acknowledgeStatus = useCallback(() => {
    // Accept the reported failures so the status bar may hide itself again.
    setAcknowledgedFailures(tasks.filter((task) => task.status === "failed").length);
    setAwaitingDismissal(false);
    clearDismissalTimer();
  }, [tasks]);

  return { tasks, statusLabel, acknowledgeStatus };
}
