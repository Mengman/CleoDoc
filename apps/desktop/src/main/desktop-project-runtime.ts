import path from "node:path";

import { AppStateService } from "@cleodoc/config";
import { AppError, asAppError } from "@cleodoc/contracts";
import {
  acquireProjectWriteLock,
  recoverProjectDatabase,
  ProjectDatabase,
} from "@cleodoc/database";
import { createMaterialCapabilities } from "@cleodoc/material";
import {
  type ProjectRuntime,
  type ChatService,
  type DocumentChangedEvent,
  ProjectService,
  type MaterialImportWithIndexResult,
  type MaterialServiceOptions,
  type ProjectTask,
  type ProjectTaskContext,
} from "@cleodoc/project";
import {
  desktopProjectStateSchema,
  type DesktopProjectState,
  type ManuscriptDocumentsChangedEvent,
  type MaterialImportProgressEvent,
  type MaterialImportTask,
} from "../shared/desktop-api.js";

export type DesktopProjectTaskContext = ProjectTaskContext;
export type DesktopProjectTask<T> = ProjectTask<T>;

export type DesktopMaterialImportTaskResult = MaterialImportWithIndexResult;

interface DesktopProjectServices {
  readonly chat?: ChatService;
  readonly documentCount: number;
  readonly watcherError?: unknown;
  close(): Promise<void>;
}

type ActiveProject = ProjectRuntime<ProjectDatabase, DesktopProjectServices>;

export interface DesktopProjectRuntimeOptions {
  readonly busyTimeoutMs: number;
  readonly appStateService?: AppStateService;
  readonly materials: MaterialServiceOptions;
  readonly openChat?: (runtime: ProjectRuntime<ProjectDatabase>) => Promise<ChatService>;
}

export class DesktopProjectRuntime {
  private readonly appStateService: AppStateService;
  private readonly projectService: ProjectService<ProjectDatabase, DesktopProjectServices>;
  private readonly materialImportListeners = new Set<
    (event: MaterialImportProgressEvent) => void
  >();
  private readonly manuscriptDocumentsChangedListeners = new Set<
    (event: ManuscriptDocumentsChangedEvent) => void
  >();
  private readonly documentChangedListeners = new Set<(event: DocumentChangedEvent) => void>();

  constructor(private readonly options: DesktopProjectRuntimeOptions) {
    // Inject technical adapters and window-state persistence into the project lifecycle.
    this.appStateService = options.appStateService ?? new AppStateService();
    this.projectService = new ProjectService({
      openDatabase: (root, projectId) =>
        ProjectDatabase.open(root, { busyTimeoutMs: options.busyTimeoutMs, projectId }),
      acquireWriteLock: acquireProjectWriteLock,
      recoverDatabase: (root, projectId) =>
        recoverProjectDatabase(root, projectId, options.busyTimeoutMs),
      materials: options.materials,
      createMaterialCapabilities: (project, database) =>
        createMaterialCapabilities(project, database, options.materials),
      openServices: (runtime) => this.createProjectServices(runtime),
      beforeActivate: async (runtime) => {
        await this.appStateService.setCurrentProject(runtime.project.root);
      },
    });
  }

  private get activeProject(): ActiveProject | undefined {
    return this.projectService.current;
  }

  getState(): DesktopProjectState {
    // Build the renderer-safe state projection for the current project session.
    const active = this.activeProject;
    if (active === undefined) return { status: "closed" };

    return desktopProjectStateSchema.parse({
      status: "open",
      project: {
        id: active.project.manifest.id,
        name: active.project.manifest.name,
        folderName: path.basename(active.project.root),
        language: active.project.manifest.language,
        documentCount: active.services!.documentCount,
        database: "ok",
      },
    });
  }

  async restorePreviousProject(): Promise<DesktopProjectState> {
    // Restore the remembered project and clear stale window state after an open failure.
    const state = await this.appStateService.read();
    if (state.currentProject === null) return this.getState();
    try {
      return await this.open(state.currentProject);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async open(directory: string): Promise<DesktopProjectState> {
    return this.publishState(await this.projectService.open(directory));
  }

  async create(directory: string): Promise<DesktopProjectState> {
    return this.publishState(await this.projectService.createAndOpen(directory));
  }

  async close(): Promise<DesktopProjectState> {
    await this.projectService.close();
    await this.appStateService.clearCurrentProject();
    return this.getState();
  }

  async getRecentDirectory(): Promise<string | null> {
    return (await this.appStateService.read()).recentDirectory;
  }

  async setRecentDirectory(directory: string): Promise<void> {
    await this.appStateService.setRecentDirectory(directory);
  }

  async getRecentProjects(): Promise<readonly string[]> {
    return (await this.appStateService.read()).recentProjects;
  }

  async removeRecentProject(projectRoot: string): Promise<void> {
    await this.appStateService.removeRecentProject(projectRoot);
  }

  async clearRecentProjects(): Promise<void> {
    await this.appStateService.clearRecentProjects();
  }

  startTask<T>(
    operation: (context: DesktopProjectTaskContext) => Promise<T>,
  ): DesktopProjectTask<T> {
    return this.requireActiveProject().startTask(operation);
  }

  async dispose(): Promise<void> {
    await this.projectService.close();
  }

  getChat(projectId: string): ChatService {
    // Resolve only the exact active project so delayed IPC cannot target a replacement project.
    const active = this.requireActiveProject();
    if (active.project.manifest.id !== projectId)
      throw new AppError("PROJECT_NOT_FOUND", "项目已切换或关闭，请刷新当前工作区。");
    const chat = active.services!.chat;
    if (chat === undefined) throw new AppError("FEATURE_UNAVAILABLE", "当前项目未装配对话服务。");
    return chat;
  }

  listManuscriptDocuments() {
    const active = this.requireActiveProject();
    return active.startTask(() => active.documents.listReadableDocumentPaths()).promise;
  }

  onManuscriptDocumentsChanged(
    listener: (event: ManuscriptDocumentsChangedEvent) => void,
  ): () => void {
    this.manuscriptDocumentsChangedListeners.add(listener);
    return () => {
      this.manuscriptDocumentsChangedListeners.delete(listener);
    };
  }

  onDocumentChanged(listener: (event: DocumentChangedEvent) => void): () => void {
    this.documentChangedListeners.add(listener);
    return () => {
      this.documentChangedListeners.delete(listener);
    };
  }

  listMaterials() {
    const active = this.requireActiveProject();
    return active.startTask(async () => active.materials.list()).promise;
  }

  readMaterial(title: string) {
    const active = this.requireActiveProject();
    return active.startTask(() => active.materials.readByTitle(title)).promise;
  }

  async importMaterial(filePath: string): Promise<DesktopMaterialImportTaskResult> {
    const runtime = this.requireActiveProject();
    return await runtime.startTask(({ signal }) =>
      runtime.materials.importMaterial(filePath, signal),
    ).promise;
  }

  listMaterialImportHistory(): readonly MaterialImportTask[] {
    return this.activeProject?.materials.importHistory.list() ?? [];
  }

  hasRunningMaterialImports(): boolean {
    return this.activeProject?.materials.importHistory.hasRunning() ?? false;
  }

  onMaterialImportProgress(listener: (event: MaterialImportProgressEvent) => void): () => void {
    this.materialImportListeners.add(listener);
    return () => {
      this.materialImportListeners.delete(listener);
    };
  }

  async cleanupMaterialImport(taskId: string): Promise<void> {
    const runtime = this.requireActiveProject();
    await runtime.startTask(() => runtime.materials.cleanupMaterialImport(taskId)).promise;
  }

  async renameMaterial(title: string, newTitle: string) {
    const active = this.requireActiveProject();
    return await active.startTask(() => active.materials.renameByTitle(title, newTitle)).promise;
  }

  async deleteMaterial(title: string) {
    const active = this.requireActiveProject();
    return await active.startTask(() => active.materials.removeByTitle(title)).promise;
  }

  readManuscriptDocument(relativePath: string) {
    const active = this.requireActiveProject();
    return active.startTask(() => active.documents.readReadableDocument(relativePath)).promise;
  }

  private publishState(runtime: ActiveProject): DesktopProjectState {
    // Publish an initial watcher failure after the project becomes active.
    const error = runtime.services!.watcherError;
    if (error !== undefined) {
      const event: ManuscriptDocumentsChangedEvent = {
        outcome: "error",
        projectId: runtime.project.manifest.id,
        error: toDesktopOperationError(error),
      };
      for (const listener of this.manuscriptDocumentsChangedListeners) listener(event);
    }
    return this.getState();
  }

  private async createProjectServices(runtime: ActiveProject): Promise<DesktopProjectServices> {
    // Bind window notifications to the project prepared by ProjectService.
    // 1. Count readable manuscript paths without reading file contents.
    // 2. Subscribe to material history, document mutations, and manuscript directory changes.
    // 3. Return host resource cleanup, releasing subscriptions if preparation fails.
    let unsubscribeImports = (): void => undefined;
    let unsubscribeDocumentChanges = (): void => undefined;
    let stopManuscriptWatcher = (): void => undefined;
    let chat: ChatService | undefined;
    const projectId = runtime.project.manifest.id;
    try {
      chat = await this.options.openChat?.(runtime);
      const paths = await runtime.documents.listReadableDocumentPaths();
      unsubscribeImports = runtime.materials.importHistory.subscribe((event) => {
        if (this.activeProject !== runtime) return;
        for (const listener of this.materialImportListeners) listener(event);
      });
      unsubscribeDocumentChanges = runtime.documents.onDocumentChanged((event) => {
        if (this.activeProject !== runtime || runtime.signal.aborted) return;
        for (const listener of this.documentChangedListeners) listener(event);
      });
      let watcherError: unknown;
      try {
        stopManuscriptWatcher = await runtime.documents.watchReadableDocumentPaths(
          paths,
          (nextPaths) => {
            if (this.activeProject !== runtime || runtime.signal.aborted) return;
            const event: ManuscriptDocumentsChangedEvent = {
              outcome: "success",
              projectId,
              documents: [...nextPaths],
            };
            for (const listener of this.manuscriptDocumentsChangedListeners) listener(event);
          },
          (error) => {
            if (this.activeProject !== runtime || runtime.signal.aborted) return;
            const event: ManuscriptDocumentsChangedEvent = {
              outcome: "error",
              projectId,
              error: toDesktopOperationError(error),
            };
            for (const listener of this.manuscriptDocumentsChangedListeners) listener(event);
          },
        );
      } catch (error) {
        watcherError = error;
      }
      return {
        documentCount: paths.length,
        chat,
        ...(watcherError === undefined ? {} : { watcherError }),
        async close() {
          // Release native sessions even if watcher cleanup fails.
          try {
            unsubscribeImports();
            unsubscribeDocumentChanges();
            stopManuscriptWatcher();
          } finally {
            await chat?.close();
          }
        },
      };
    } catch (error) {
      unsubscribeImports();
      unsubscribeDocumentChanges();
      stopManuscriptWatcher();
      await chat?.close();
      throw error;
    }
  }

  private requireActiveProject(): ActiveProject {
    if (this.activeProject === undefined) {
      throw new AppError("PROJECT_NOT_FOUND", "请先打开一个 CleoDoc 项目。");
    }
    return this.activeProject;
  }
}

export function toDesktopOperationError(error: unknown): { code: string; message: string } {
  const appError = asAppError(error);
  return { code: appError.code, message: appError.message };
}
