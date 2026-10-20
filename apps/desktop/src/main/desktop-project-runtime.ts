import path from "node:path";

import {
  ChatService,
  ConversationHistoryService,
  type ChatServiceOptions,
} from "../../../../packages/agent/src/index.js";
import { AppStateService } from "../../../../packages/config/src/index.js";
import {
  AppError,
  asAppError,
  type ModelMessageSender,
} from "../../../../packages/contracts/src/index.js";
import { ProjectDatabase } from "../../../../packages/database/src/index.js";
import { createMaterialCapabilities } from "../../../../packages/material/src/index.js";
import type { MaterialServiceOptions } from "../../../../packages/material/src/material-types.js";
import {
  type ProjectRuntime,
  ProjectService,
  type MaterialImportWithIndexResult,
  type ProjectTask,
  type ProjectTaskContext,
} from "../../../../packages/project/src/index.js";
import {
  desktopProjectStateSchema,
  type DesktopProjectState,
  type ManuscriptDocumentsChangedEvent,
  type MaterialImportProgressEvent,
  type MaterialImportTask,
} from "../shared/desktop-api.js";

export type DesktopProjectTaskContext = ProjectTaskContext;
export type DesktopProjectTask<T> = ProjectTask<T>;

export interface DesktopProjectChatContext {
  readonly projectId: string;
  readonly signal: AbortSignal;
  readonly chat: Pick<ChatService, "createConversation" | "send">;
  readonly conversations: Pick<ConversationHistoryService, "getConversation" | "getRecentHistory">;
}

export type DesktopMaterialImportTaskResult = MaterialImportWithIndexResult;

interface DesktopProjectServices {
  readonly documentCount: number;
  readonly conversations: ConversationHistoryService;
  readonly chat: ChatService;
  readonly watcherError?: unknown;
  close(): Promise<void>;
}

type ActiveProject = ProjectRuntime<ProjectDatabase, DesktopProjectServices>;

export interface DesktopProjectRuntimeOptions {
  readonly busyTimeoutMs: number;
  readonly appStateService?: AppStateService;
  readonly chat: Omit<ChatServiceOptions, "database">;
  readonly materials: MaterialServiceOptions;
  readonly provider: ModelMessageSender;
}

export class DesktopProjectRuntime {
  private readonly appStateService: AppStateService;
  private readonly projectService: ProjectService<ProjectDatabase, DesktopProjectServices>;
  private materialImportListener: ((event: MaterialImportProgressEvent) => void) | undefined;
  private manuscriptDocumentsChangedListener:
    ((event: ManuscriptDocumentsChangedEvent) => void) | undefined;

  constructor(private readonly options: DesktopProjectRuntimeOptions) {
    // Inject technical adapters and window-state persistence into the project lifecycle.
    this.appStateService = options.appStateService ?? new AppStateService();
    this.projectService = new ProjectService({
      openDatabase: (root) => ProjectDatabase.open(root, { busyTimeoutMs: options.busyTimeoutMs }),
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

  listConversations() {
    return this.requireActiveProject().services!.conversations.listConversations();
  }

  getRecentConversationHistory(conversationId: string) {
    return this.requireActiveProject().services!.conversations.getRecentHistory(conversationId, 20);
  }

  listManuscriptDocuments() {
    const active = this.requireActiveProject();
    return active.startTask(() => active.documents.listReadableDocumentPaths()).promise;
  }

  onManuscriptDocumentsChanged(
    listener: (event: ManuscriptDocumentsChangedEvent) => void,
  ): () => void {
    // Register the single-window manuscript listener and return its disposer.
    this.manuscriptDocumentsChangedListener = listener;
    return () => {
      if (this.manuscriptDocumentsChangedListener === listener) {
        this.manuscriptDocumentsChangedListener = undefined;
      }
    };
  }

  listMaterials() {
    const active = this.requireActiveProject();
    return active.startTask(() => active.materials.list()).promise;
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
    this.materialImportListener = listener;
    return () => {
      if (this.materialImportListener === listener) this.materialImportListener = undefined;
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

  runChatTask<T>(operation: (context: DesktopProjectChatContext) => Promise<T>): Promise<T> {
    // Run one chat use case against services owned by the current project session.
    const active = this.requireActiveProject();
    const task = this.startTask(async ({ projectId, signal }) => {
      // Bind the legacy chat operation to the active project services.
      return operation({
        projectId,
        signal,
        chat: active.services!.chat,
        conversations: active.services!.conversations,
      });
    });
    return task.promise;
  }

  private publishState(runtime: ActiveProject): DesktopProjectState {
    // Publish an initial watcher failure after the project becomes active.
    const error = runtime.services!.watcherError;
    if (error !== undefined)
      this.manuscriptDocumentsChangedListener?.({
        outcome: "error",
        error: toDesktopOperationError(error),
      });
    return this.getState();
  }

  private async createProjectServices(runtime: ActiveProject): Promise<DesktopProjectServices> {
    // Bind legacy chat and window notifications to the project prepared by ProjectService.
    // 1. Open chat using the supplied runtime and read initial document projections.
    // 2. Subscribe to material history and manuscript changes for the active runtime only.
    // 3. Return host resource cleanup, releasing chat if preparation fails.
    const chat = await ChatService.open(
      runtime,
      { database: { busyTimeoutMs: this.options.busyTimeoutMs }, ...this.options.chat },
      { provider: this.options.provider },
    );
    let unsubscribeImports = (): void => undefined;
    let stopManuscriptWatcher = (): void => undefined;
    try {
      const [documents, paths] = await Promise.all([
        runtime.documents.list(),
        runtime.documents.listReadableDocumentPaths(),
      ]);
      unsubscribeImports = runtime.materials.importHistory.subscribe((event) => {
        if (this.activeProject === runtime) this.materialImportListener?.(event);
      });
      let watcherError: unknown;
      try {
        stopManuscriptWatcher = await runtime.documents.watchReadableDocumentPaths(
          paths,
          (paths) => {
            if (this.activeProject !== runtime || runtime.signal.aborted) return;
            this.manuscriptDocumentsChangedListener?.({
              outcome: "success",
              documents: [...paths],
            });
          },
          (error) => {
            if (this.activeProject !== runtime || runtime.signal.aborted) return;
            this.manuscriptDocumentsChangedListener?.({
              outcome: "error",
              error: toDesktopOperationError(error),
            });
          },
        );
      } catch (error) {
        watcherError = error;
      }
      return {
        documentCount: documents.length,
        chat,
        conversations: new ConversationHistoryService(
          runtime.database,
          runtime.project.manifest.id,
        ),
        ...(watcherError === undefined ? {} : { watcherError }),
        async close() {
          // Stop window subscriptions before releasing the legacy chat adapter.
          unsubscribeImports();
          try {
            stopManuscriptWatcher();
          } finally {
            await chat.close();
          }
        },
      };
    } catch (error) {
      unsubscribeImports();
      try {
        stopManuscriptWatcher();
      } finally {
        await chat.close();
      }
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
