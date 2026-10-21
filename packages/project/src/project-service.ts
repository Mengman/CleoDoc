import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import type { ProjectManifest, ProjectStatus } from "../../contracts/src/index.js";
import { AppError, projectManifestSchema } from "../../contracts/src/index.js";
import {
  resolveInsideProject,
  writeFileAtomic,
  writeJsonAtomic,
} from "../../filesystem/src/index.js";
import { DocumentService } from "./document-service.js";
import { ProjectInstructions } from "./project-instructions.js";
import type { MaterialCapabilities } from "../../material/src/material-capabilities.js";
import type { MaterialServiceOptions } from "../../material/src/material-types.js";
import { MaterialService } from "./material-service.js";
import { ProjectRuntime, type ProjectRuntimeServices } from "./project-runtime.js";

const MANIFEST_NAME = ".cleo/project.json";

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
  readonly openDatabase: (root: string, projectId: string) => Promise<TStorage>;
  readonly recoverDatabase?: (
    root: string,
    projectId: string,
  ) => Promise<{ database: TStorage; backupDirectory: string }>;
  readonly acquireWriteLock: (root: string) => Promise<{ close(): Promise<void> }>;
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
      format: "cleodoc-project",
      schemaVersion: 2,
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
      mkdir(path.join(canonicalRoot, ".cleo", "sessions"), { recursive: true }),
      mkdir(path.join(canonicalRoot, ".cleo", "derived"), { recursive: true }),
      mkdir(path.join(canonicalRoot, ".cleo", "backups"), { recursive: true }),
    ]);
    const lock = await this.options.acquireWriteLock(canonicalRoot);
    try {
      const database = await this.options.openDatabase(canonicalRoot, manifest.id);
      await database.close();
      await writeFileAtomic(path.join(canonicalRoot, ".cleo", "INSTRUCTIONS.md"), "");
      await writeJsonAtomic(manifestPath, manifest);
    } finally {
      await lock.close();
    }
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
    await new ProjectInstructions(project.root).read();
    const lock = await this.options.acquireWriteLock(project.root);
    let database: TStorage | undefined;
    let materials: MaterialService | undefined;
    let runtime: ProjectRuntime<TStorage, TServices> | undefined;
    try {
      await MaterialService.validateFacts(project, this.options.materials);
      database = await this.options.openDatabase(project.root, project.manifest.id);
      if (!database.quickCheck())
        throw new AppError("DATABASE_ERROR", "项目数据库完整性检查失败。");
      materials = await MaterialService.open(
        project,
        this.options.materials,
        this.options.createMaterialCapabilities(project, database),
      );
      runtime = new ProjectRuntime<TStorage, TServices>(project, database, materials, lock);
      if (this.options.openServices !== undefined)
        runtime.attachServices(await this.options.openServices(runtime));
      await this.options.beforeActivate?.(runtime);
    } catch (error) {
      if (runtime !== undefined) await runtime.close();
      else {
        try {
          await materials?.close();
        } finally {
          try {
            await database?.close();
          } finally {
            await lock.close();
          }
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
    const manifestPath = (await resolveInsideProject(root, MANIFEST_NAME)).absolutePath;
    const content = await readFile(manifestPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      // Translate a missing manifest into the project-level error.
      if (error.code === "ENOENT") {
        throw new AppError("PROJECT_NOT_FOUND", "目录不是当前格式的 CleoDoc 项目，请创建新项目。", {
          cause: error,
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

  status(directory: string): Promise<ProjectStatus> {
    // Inspect a project under its lock without replacing the user's active project.
    // 1. Reuse active storage or validate facts before opening a temporary database.
    // 2. Release temporary storage before its independent write lock.
    // 3. Return the health and document count without publishing a runtime.
    return this.enqueue(async () => {
      // Inspect project health without changing the active runtime.
      // 1. Validate the project and acquire the scoped storage.
      // 2. Execute the requested database operation.
      // 3. Close temporary resources before releasing ownership.
      const project = await ProjectService.readProject(directory);
      let healthy: boolean;
      if (this.activeRuntime?.project.root === project.root)
        healthy = this.activeRuntime.database.quickCheck();
      else {
        const lock = await this.options.acquireWriteLock(project.root);
        let database: TStorage | undefined;
        try {
          await MaterialService.validateFacts(project, this.options.materials);
          database = await this.options.openDatabase(project.root, project.manifest.id);
          healthy = database.quickCheck();
        } finally {
          try {
            await database?.close();
          } finally {
            await lock.close();
          }
        }
      }
      return {
        root: project.root,
        manifest: project.manifest,
        database: healthy ? "ok" : "corrupt",
        documentCount: (await new DocumentService(project.root).list()).length,
      };
    });
  }

  recoverDatabase(directory: string) {
    // Rebuild derived storage only after an explicit recovery request.
    // 1. Validate current project facts before acquiring the exclusive project lock.
    // 2. Preserve old database files through the injected adapter and rebuild material indexes.
    // 3. Release all temporary services without changing the active project.
    return this.enqueue(async () => {
      // Rebuild the derived database only after an explicit recovery request.
      // 1. Validate the project and acquire the scoped storage.
      // 2. Execute the requested database operation.
      // 3. Close temporary resources before releasing ownership.
      const project = await ProjectService.readProject(directory);
      await MaterialService.validateFacts(project, this.options.materials);
      if (this.options.recoverDatabase === undefined)
        throw new AppError("FEATURE_UNAVAILABLE", "当前入口未配置数据库恢复能力。");
      const lock = await this.options.acquireWriteLock(project.root);
      let database: TStorage | undefined;
      let materials: MaterialService | undefined;
      try {
        const recovered = await this.options.recoverDatabase(project.root, project.manifest.id);
        database = recovered.database;
        materials = await MaterialService.open(
          project,
          this.options.materials,
          this.options.createMaterialCapabilities(project, database),
        );
        return {
          backupDirectory: recovered.backupDirectory,
          index: await materials.rebuildIndex(),
        };
      } finally {
        try {
          await materials?.close();
        } finally {
          try {
            await database?.close();
          } finally {
            await lock.close();
          }
        }
      }
    });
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
