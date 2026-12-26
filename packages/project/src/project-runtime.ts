import { randomUUID } from "node:crypto";

import { AppError } from "@cleodoc/contracts";
import { ProjectInstructions } from "./project-instructions.js";
import { DocumentService } from "./document-service.js";
import type { MaterialService } from "./material-service.js";
import type { OpenProject, ProjectStorage } from "./project-service.js";

export interface ProjectTaskContext {
  readonly projectId: string;
  readonly projectRoot: string;
  readonly signal: AbortSignal;
}

export interface ProjectTask<T> {
  readonly id: string;
  readonly promise: Promise<T>;
  readonly cancel: () => void;
}

export interface ProjectRuntimeServices {
  close(): Promise<void>;
}

export class ProjectRuntime<
  TStorage extends ProjectStorage = ProjectStorage,
  TServices extends ProjectRuntimeServices = ProjectRuntimeServices,
> {
  private hostServices: TServices | undefined;
  readonly documents: DocumentService;
  readonly instructions: ProjectInstructions;
  private readonly controller = new AbortController();
  private readonly tasks = new Map<string, Promise<unknown>>();
  private closing: Promise<void> | undefined;

  constructor(
    readonly project: OpenProject,
    readonly database: TStorage,
    readonly materials: MaterialService,
    private readonly writeLock: { close(): Promise<void> },
  ) {
    this.instructions = new ProjectInstructions(project.root);
    this.documents = new DocumentService(project.root, project.manifest.id);
  }

  get services(): TServices | undefined {
    return this.hostServices;
  }

  attachServices(services: TServices): void {
    this.hostServices = services;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  startTask<T>(operation: (context: ProjectTaskContext) => Promise<T>): ProjectTask<T> {
    // Bind accepted work to this project and reject queued work after shutdown starts.
    // 1. Reject a closed runtime and forward project cancellation to the task controller.
    // 2. Track the operation until settlement, checking cancellation before it starts.
    // 3. Remove cancellation listeners and pending references after either outcome.
    this.signal.throwIfAborted();
    const id = randomUUID();
    const controller = new AbortController();
    const abortForClose = (): void => controller.abort(this.signal.reason);
    this.signal.addEventListener("abort", abortForClose, { once: true });
    const promise = Promise.resolve().then(() => {
      // Check shutdown before starting accepted project work.
      controller.signal.throwIfAborted();
      return operation({
        projectId: this.project.manifest.id,
        projectRoot: this.project.root,
        signal: controller.signal,
      });
    });
    this.tasks.set(id, promise);
    const cleanUp = (): void => {
      this.signal.removeEventListener("abort", abortForClose);
      this.tasks.delete(id);
    };
    void promise.then(cleanUp, cleanUp);
    return {
      id,
      promise,
      cancel: () => controller.abort(new AppError("GENERATION_CANCELLED", "操作已取消。")),
    };
  }

  cancelTasks(): void {
    this.controller.abort(new AppError("GENERATION_CANCELLED", "项目已关闭。"));
  }

  close(): Promise<void> {
    if (this.closing !== undefined) return this.closing;
    this.cancelTasks();
    this.closing = this.release();
    return this.closing;
  }

  private async release(): Promise<void> {
    // Settle project tasks and close every resource even if an earlier close fails.
    await Promise.allSettled(this.tasks.values());
    try {
      await this.services?.close();
    } finally {
      try {
        await this.materials.close();
      } finally {
        try {
          await this.instructions.close();
        } finally {
          try {
            await this.database.close();
          } finally {
            await this.writeLock.close();
          }
        }
      }
    }
  }
}
