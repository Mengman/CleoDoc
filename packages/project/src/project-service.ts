import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import type { ProjectManifest, ProjectStatus } from "../../contracts/src/index.js";
import { AppError, projectManifestSchema } from "../../contracts/src/index.js";
import { writeJsonAtomic } from "../../filesystem/src/index.js";
import { DocumentService } from "./document-service.js";
import type { MaterialCapabilities } from "../../material/src/material-capabilities.js";
import type { MaterialServiceOptions } from "../../material/src/material-types.js";
import { MaterialService } from "./material-service.js";
import { ProjectRuntime, type ProjectRuntimeServices } from "./project-runtime.js";

const MANIFEST_NAME = "cleo.project.json";

export interface OpenProject {
  root: string;
  manifest: ProjectManifest;
}

export interface ProjectStorage {
  quickCheck(): boolean;
  close(): Promise<void>;
}

export interface ProjectServiceOptions<
  TStorage extends ProjectStorage,
  TServices extends ProjectRuntimeServices,
> {
  readonly openDatabase: (root: string) => Promise<TStorage>;
  readonly materials: MaterialServiceOptions;
  readonly createMaterialCapabilities: (
    project: OpenProject,
    database: TStorage,
  ) => MaterialCapabilities;
  readonly openServices?: (runtime: ProjectRuntime<TStorage, TServices>) => Promise<TServices>;
  readonly beforeActivate?: (runtime: ProjectRuntime<TStorage, TServices>) => Promise<void>;
}

export class ProjectService<
  TStorage extends ProjectStorage = ProjectStorage,
  TServices extends ProjectRuntimeServices = ProjectRuntimeServices,
> {
  private activeRuntime: ProjectRuntime<TStorage, TServices> | undefined;
  private operationTail: Promise<void> = Promise.resolve();

  constructor(private readonly options: ProjectServiceOptions<TStorage, TServices>) {}

  get current(): ProjectRuntime<TStorage, TServices> | undefined {
    return this.activeRuntime;
  }

  create(directory: string, name?: string): Promise<OpenProject> {
    return this.enqueue(() => this.createProject(directory, name));
  }

  createAndOpen(directory: string, name?: string): Promise<ProjectRuntime<TStorage, TServices>> {
    return this.enqueue(async () => {
      const project = await this.createProject(directory, name);
      return await this.openProject(project.root);
    });
  }

  private async createProject(directory: string, name?: string): Promise<OpenProject> {
    // Create a project directory with its manifest and initial storage structure.
    // 1. Resolve the requested directory and reject an existing project or non-empty directory.
    // 2. Create the required fact-source and runtime directories, then persist the manifest.
    // 3. Initialize the project database once so its schema is ready for later use.
    const root = path.resolve(directory);
    await mkdir(root, { recursive: true });
    const canonicalRoot = await realpath(root);
    const manifestPath = path.join(canonicalRoot, MANIFEST_NAME);
    const existing = await readFile(manifestPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        return null;
      }
      throw error;
    });
    if (existing !== null) {
      throw new AppError("PROJECT_ALREADY_EXISTS", "该目录已经是 CleoDoc 项目。");
    }
    const entries = await readdir(canonicalRoot);
    if (entries.length > 0) {
      throw new AppError("PROJECT_DIRECTORY_NOT_EMPTY", "新项目目录必须为空。");
    }

    const now = new Date().toISOString();
    const manifest: ProjectManifest = {
      schemaVersion: 1,
      id: randomUUID(),
      name: name?.trim() || path.basename(canonicalRoot).replace(/\.cleo$/i, "") || "未命名作品",
      language: "zh-CN",
      createdAt: now,
      updatedAt: now,
    };
    projectManifestSchema.parse(manifest);

    await Promise.all([
      mkdir(path.join(canonicalRoot, "manuscript"), { recursive: true }),
      mkdir(path.join(canonicalRoot, "materials"), { recursive: true }),
      mkdir(path.join(canonicalRoot, "sources", "metadata"), { recursive: true }),
      mkdir(path.join(canonicalRoot, ".cleo", "blobs"), { recursive: true }),
      mkdir(path.join(canonicalRoot, ".cleo", "models"), { recursive: true }),
      mkdir(path.join(canonicalRoot, ".cleo", "backups"), { recursive: true }),
    ]);
    await writeJsonAtomic(manifestPath, manifest);

    const database = await this.options.openDatabase(canonicalRoot);
    await database.close();
    return { root: canonicalRoot, manifest };
  }

  open(directory: string): Promise<ProjectRuntime<TStorage, TServices>> {
    return this.enqueue(() => this.openProject(directory));
  }

  private async openProject(directory: string): Promise<ProjectRuntime<TStorage, TServices>> {
    // Prepare a complete project before replacing the active runtime.
    // 1. Validate the manifest and storage, then initialize material services.
    // 2. Open injected host services and persist activation state before publishing.
    // 3. Close a failed candidate, or release the previous runtime after success.
    const project = await ProjectService.readProject(directory);
    if (this.activeRuntime?.project.root === project.root && !this.activeRuntime.signal.aborted)
      return this.activeRuntime;
    const database = await this.options.openDatabase(project.root);
    let materials: MaterialService | undefined;
    let runtime: ProjectRuntime<TStorage, TServices> | undefined;
    try {
      if (!database.quickCheck())
        throw new AppError("DATABASE_ERROR", "项目数据库完整性检查失败。");
      materials = await MaterialService.open(
        project,
        this.options.materials,
        this.options.createMaterialCapabilities(project, database),
      );
      runtime = new ProjectRuntime<TStorage, TServices>(project, database, materials);
      if (this.options.openServices !== undefined)
        runtime.attachServices(await this.options.openServices(runtime));
      await this.options.beforeActivate?.(runtime);
    } catch (error) {
      if (runtime !== undefined) await runtime.close();
      else {
        try {
          await materials?.close();
        } finally {
          await database.close();
        }
      }
      throw error;
    }
    const previous = this.activeRuntime;
    this.activeRuntime = runtime;
    await previous?.close();
    return runtime;
  }

  static async readProject(directory: string): Promise<OpenProject> {
    // Read and validate one existing project manifest without opening its database.
    const requestedRoot = path.resolve(directory);
    const root = await realpath(requestedRoot).catch((error: unknown) => {
      throw new AppError("PROJECT_NOT_FOUND", "项目目录不存在。", { cause: error });
    });
    const manifestPath = path.join(root, MANIFEST_NAME);
    const content = await readFile(manifestPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      // Translate a missing manifest into the project-level error.
      if (error.code === "ENOENT") {
        throw new AppError("PROJECT_NOT_FOUND", "目录中没有 cleo.project.json。", {
          details: { directory: requestedRoot },
        });
      }
      throw error;
    });

    try {
      return { root, manifest: projectManifestSchema.parse(JSON.parse(content)) };
    } catch (error) {
      throw new AppError("VALIDATION_ERROR", "项目清单格式无效。", { cause: error });
    }
  }

  async status(directory: string): Promise<ProjectStatus> {
    // Read the project status after checking its database and manuscript list.
    // 1. Validate the project manifest and open injected storage.
    // 2. Check storage health and release the temporary handle.
    // 3. Count manuscript documents and return the project summary.
    const project = await ProjectService.readProject(directory);
    const database = await this.options.openDatabase(project.root);
    let healthy: boolean;
    try {
      healthy = database.quickCheck();
    } finally {
      await database.close();
    }
    const documents = await new DocumentService(project.root).list();
    return {
      root: project.root,
      manifest: project.manifest,
      database: healthy ? "ok" : "corrupt",
      documentCount: documents.length,
    };
  }

  close(): Promise<void> {
    // Cancel queued work immediately, then release the current runtime in lifecycle order.
    this.activeRuntime?.cancelTasks();
    return this.enqueue(async () => {
      const runtime = this.activeRuntime;
      this.activeRuntime = undefined;
      await runtime?.close();
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    // Serialize lifecycle operations and allow later requests after a failure.
    const pending = this.operationTail.then(operation, operation);
    this.operationTail = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }
}
