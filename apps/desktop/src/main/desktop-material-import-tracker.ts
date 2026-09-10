import { randomUUID } from "node:crypto";

import type {
  MaterialImportTask,
  MaterialImportTaskStage,
  MaterialImportProgressEvent,
} from "../shared/desktop-api.js";

const maximumTrackedImports = 50;

interface MaterialImportFailure {
  readonly code: string;
  readonly message: string;
  readonly sourceId: string | null;
  readonly requiresCleanup: boolean;
}

/**
 * Keeps the material import history of one active project session in memory and publishes whole
 * snapshots so a late-mounted panel or a window reload cannot miss a stage transition.
 */
export class DesktopMaterialImportTracker {
  // 1. Store rows in insertion order and drop the oldest row beyond the configured history size.
  // 2. Freeze a row once it leaves the running state so a cancelled task cannot rewrite its result.
  // 3. Publish a snapshot through the single registered listener after every accepted change.
  private rows = new Map<string, MaterialImportTask>();
  private projectId: string | null = null;
  private listener: ((event: MaterialImportProgressEvent) => void) | undefined;

  /**
   * Start tracking one import for the given project and publish the new history snapshot.
   * 1. Forget the rows of a previous project session before recording the new import.
   * 2. Insert the running row and trim the oldest rows beyond the configured history size.
   * 3. Publish the snapshot and return the identifier used by later stage updates.
   */
  begin(projectId: string, fileName: string): string {
    if (this.projectId !== projectId) {
      this.rows.clear();
      this.projectId = projectId;
    }
    const taskId = randomUUID();
    this.rows.set(taskId, {
      taskId,
      fileName,
      sourceId: null,
      stage: "sync",
      status: "running",
      requiresCleanup: false,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    });
    while (this.rows.size > maximumTrackedImports) {
      const oldestTaskId = this.rows.keys().next().value as string | undefined;
      if (oldestTaskId === undefined) break;
      this.rows.delete(oldestTaskId);
    }
    this.publish();
    return taskId;
  }

  /** Move a running import to the next displayed stage without repeating an equal stage. */
  markStage(taskId: string, stage: MaterialImportTaskStage): void {
    const row = this.rows.get(taskId);
    if (row === undefined || row.status !== "running" || row.stage === stage) return;
    this.rows.set(taskId, { ...row, stage });
    this.publish();
  }

  /** Remember the material identifier so a later failure can offer to delete the imported file. */
  markSource(taskId: string, sourceId: string): void {
    this.changeIfRunning(taskId, (row) => this.rows.set(taskId, { ...row, sourceId }));
  }

  /** Finish one import successfully and clear any staging error information. */
  succeed(taskId: string): void {
    this.changeIfRunning(taskId, (row) =>
      this.rows.set(taskId, {
        ...row,
        stage: null,
        status: "succeeded",
        requiresCleanup: false,
        error: null,
        finishedAt: new Date().toISOString(),
      }),
    );
  }

  /** Finish one import with a failure and record whether its imported material can be cleaned. */
  fail(taskId: string, failure: MaterialImportFailure): void {
    this.changeIfRunning(taskId, (row) =>
      this.rows.set(taskId, {
        ...row,
        status: "failed",
        sourceId: failure.sourceId ?? row.sourceId,
        requiresCleanup: failure.requiresCleanup && (failure.sourceId ?? row.sourceId) !== null,
        error: { code: failure.code, message: failure.message },
        finishedAt: new Date().toISOString(),
      }),
    );
  }

  /** Mark a failed import as cleaned so its material is no longer offered for removal. */
  markCleaned(taskId: string): void {
    const row = this.rows.get(taskId);
    if (row === undefined || row.status !== "failed") return;
    this.rows.set(taskId, { ...row, status: "cleaned", requiresCleanup: false });
    this.publish();
  }

  /** Report whether any tracked import of the active session is still running. */
  hasRunning(): boolean {
    for (const row of this.rows.values()) if (row.status === "running") return true;
    return false;
  }

  /** Return one tracked import, or null when it does not belong to the active session. */
  find(taskId: string): MaterialImportTask | null {
    return this.rows.get(taskId) ?? null;
  }

  /** Return the newest tracked import first for the history list. */
  list(): readonly MaterialImportTask[] {
    return [...this.rows.values()].reverse();
  }

  /** Forget every tracked import, used when the active project session is released. */
  clear(): void {
    if (this.rows.size === 0 && this.projectId === null) return;
    this.rows.clear();
    this.projectId = null;
    this.publish();
  }

  /** Register the single snapshot listener and return its disposer. */
  subscribe(listener: (event: MaterialImportProgressEvent) => void): () => void {
    this.listener = listener;
    return () => {
      if (this.listener === listener) this.listener = undefined;
    };
  }

  private changeIfRunning(taskId: string, change: (row: MaterialImportTask) => void): void {
    const row = this.rows.get(taskId);
    if (row === undefined || row.status !== "running") return;
    change(row);
    this.publish();
  }

  private publish(): void {
    this.listener?.({
      kind: "material-import",
      projectId: this.projectId ?? "",
      tasks: [...this.rows.values()].reverse(),
    });
  }
}
