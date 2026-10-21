import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { backup, DatabaseSync } from "node:sqlite";

import { z } from "zod";
import { resolveInsideProject } from "../../filesystem/src/index.js";
import { AppError } from "../../contracts/src/index.js";
import { CURRENT_SCHEMA_SQL, CURRENT_SCHEMA_VERSION } from "./current-schema.js";

type DatabaseOperation<T> = (database: DatabaseSync) => T;

export class ProjectDatabase {
  readonly filePath: string;
  private readonly database: DatabaseSync;
  private writeTail: Promise<void> = Promise.resolve();
  private closed = false;

  private constructor(
    filePath: string,
    database: DatabaseSync,
    private readonly busyTimeoutMs: number,
    readonly projectId: string,
  ) {
    this.filePath = filePath;
    this.database = database;
  }

  static async open(
    projectRoot: string,
    options: { busyTimeoutMs: number; projectId: string },
  ): Promise<ProjectDatabase> {
    // Validate existing storage without changing it before acquiring a writable connection.
    // 1. Inspect an existing database read-only, including its identity and complete schema.
    // 2. Create only missing storage, then enable the current durability settings.
    // 3. Close failed handles and preserve every existing database byte.
    if (!z.uuid().safeParse(options.projectId).success)
      throw new AppError("VALIDATION_ERROR", "项目数据库缺少有效项目 ID。");
    const filePath = (await resolveInsideProject(projectRoot, ".cleo/project.sqlite")).absolutePath;
    for (const suffix of ["-wal", "-shm", "-journal"])
      await resolveInsideProject(projectRoot, `.cleo/project.sqlite${suffix}`);
    const exists = await stat(filePath).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      },
    );
    let database: DatabaseSync | undefined;
    try {
      if (exists) {
        await inspectDatabase(filePath, options.projectId);
      }
      await mkdir(path.dirname(filePath), { recursive: true });
      database = new DatabaseSync(filePath, { allowExtension: true });
      const instance = new ProjectDatabase(
        filePath,
        database,
        options.busyTimeoutMs,
        options.projectId,
      );
      if (!exists) {
        database.exec("BEGIN IMMEDIATE");
        try {
          database.exec(CURRENT_SCHEMA_SQL);
          database
            .prepare("INSERT INTO database_meta VALUES (1, 'cleodoc-project-db', ?, ?, ?)")
            .run(CURRENT_SCHEMA_VERSION, options.projectId, new Date().toISOString());
          database.exec("COMMIT");
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }
      }
      instance.configure();
      return instance;
    } catch (error) {
      try {
        database?.close();
      } catch {
        /* Preserve the original failure. */
      }
      if (error instanceof AppError) throw error;
      throw new AppError("DATABASE_ERROR", "无法打开项目数据库，原文件已保留。", { cause: error });
    }
  }

  assertProject(projectId: string): void {
    if (projectId !== this.projectId)
      throw new AppError("VALIDATION_ERROR", "请求不属于当前项目。");
  }

  read<T>(operation: DatabaseOperation<T>): T {
    this.assertOpen();
    return operation(this.database);
  }

  async write<T>(operation: DatabaseOperation<T>): Promise<T> {
    // Serialize business database writes and translate storage errors.
    this.assertOpen();
    const pending = this.writeTail.then(() => operation(this.database));
    this.writeTail = pending.then(
      () => undefined,
      () => undefined,
    );

    try {
      return await pending;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError("DATABASE_ERROR", "项目数据库写入失败。", { cause: error });
    }
  }

  async transaction<T>(operation: DatabaseOperation<T>): Promise<T> {
    // Commit one short database operation atomically.
    return this.write((database) => {
      // Commit one short database operation atomically.
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = operation(database);
        database.exec("COMMIT");
        return result;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    });
  }

  quickCheck(): boolean {
    // Check SQLite integrity without modifying the project.
    try {
      const row = this.database.prepare("PRAGMA quick_check").get() as
        Record<string, unknown> | undefined;
      return row !== undefined && Object.values(row)[0] === "ok";
    } catch {
      return false;
    }
  }

  async backup(): Promise<string> {
    // Create a consistent SQLite backup after queued writes settle.
    this.assertOpen();
    const backupDirectory = path.join(path.dirname(this.filePath), "backups");
    await mkdir(backupDirectory, { recursive: true });
    const timestamp = new Date().toISOString().replaceAll(":", "-");
    const destination = path.join(backupDirectory, `project-${timestamp}.sqlite`);
    await this.writeTail;
    await backup(this.database, destination);
    return destination;
  }

  async close(): Promise<void> {
    // Release queued work, database connections and lifecycle resources.
    if (this.closed) {
      return;
    }
    await this.writeTail;
    try {
      this.database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      this.database.close();
      this.closed = true;
    }
  }

  private configure(): void {
    this.database.enableLoadExtension(false);
    this.database.exec("PRAGMA foreign_keys = ON");
    this.database.exec("PRAGMA journal_mode = WAL");
    this.database.exec("PRAGMA synchronous = FULL");
    this.database.exec(`PRAGMA busy_timeout = ${this.busyTimeoutMs}`);
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new AppError("DATABASE_ERROR", "项目数据库已经关闭。");
    }
  }
}

function validateDatabase(database: DatabaseSync, projectId: string): void {
  // Reject obsolete, foreign or incomplete storage without repairing it.
  // 1. Verify the single metadata row against this project's manifest.
  // 2. Compare all schema objects with a freshly constructed current baseline.
  // 3. Verify SQLite integrity before any writable connection is opened.
  const rows = database.prepare("SELECT * FROM database_meta").all();
  const meta = rows[0];
  if (
    rows.length !== 1 ||
    meta?.singleton !== 1 ||
    meta.format !== "cleodoc-project-db" ||
    meta.schema_version !== CURRENT_SCHEMA_VERSION ||
    meta.project_id !== projectId ||
    !z.iso.datetime().safeParse(meta.created_at).success
  )
    throw new AppError(
      "DATABASE_ERROR",
      "项目数据库格式、版本或项目归属不匹配。请使用当前格式的新项目。",
    );
  const baseline = new DatabaseSync(":memory:");
  try {
    baseline.exec(CURRENT_SCHEMA_SQL);
    if (schemaSnapshot(database) !== schemaSnapshot(baseline))
      throw new AppError("DATABASE_ERROR", "项目数据库结构不完整，原文件已保留。请显式恢复索引。");
  } finally {
    baseline.close();
  }
  const result = database.prepare("PRAGMA quick_check").all();
  if (
    result.length !== 1 ||
    Object.values(result[0]!)[0] !== "ok" ||
    database.prepare("PRAGMA foreign_key_check").all().length !== 0
  )
    throw new AppError("DATABASE_ERROR", "项目数据库完整性检查失败，原文件已保留。");
}

function schemaSnapshot(database: DatabaseSync): string {
  // Compare schema objects without treating indentation changes as a new database format.
  return JSON.stringify(
    database
      .prepare(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name",
      )
      .all()
      .map((row) => ({
        ...row,
        sql: typeof row.sql === "string" ? row.sql.replace(/\s+/gu, " ").trim() : row.sql,
      })),
  );
}

async function inspectDatabase(file: string, projectId: string): Promise<void> {
  // Inspect SQLite without creating sidecars in the original project directory.
  // 1. Use immutable read-only access when there is no outstanding WAL to replay.
  // 2. Otherwise copy the main file and WAL into a disposable inspection directory.
  // 3. Validate the committed snapshot and remove only disposable inspection resources.
  const wal = await stat(`${file}-wal`).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  let directory: string | undefined;
  let inspection: DatabaseSync | undefined;
  try {
    let target = `${pathToFileURL(file).href}?immutable=1`;
    if (wal !== null && wal.size > 0) {
      directory = await mkdtemp(path.join(tmpdir(), "cleodoc-db-inspection-"));
      target = path.join(directory, "project.sqlite");
      await copyFile(file, target);
      await copyFile(`${file}-wal`, `${target}-wal`);
    }
    inspection = new DatabaseSync(target, { readOnly: true });
    validateDatabase(inspection, projectId);
  } finally {
    inspection?.close();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
}
