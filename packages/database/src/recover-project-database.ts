import { randomUUID } from "node:crypto";
import { mkdir, rename } from "node:fs/promises";

import { AppError } from "../../contracts/src/index.js";
import { resolveInsideProject } from "../../filesystem/src/index.js";
import { ProjectDatabase } from "./project-database.js";

export async function recoverProjectDatabase(
  root: string,
  projectId: string,
  busyTimeoutMs: number,
) {
  // Preserve the complete old database set before explicitly constructing a fresh projection.
  // 1. Resolve every source and backup path through the project boundary.
  // 2. Move existing main, WAL and SHM files into one unique recovery directory.
  // 3. Create the current empty database without modifying portable project facts.
  const relativeDirectory = `.cleo/backups/database-${randomUUID()}`;
  const backupDirectory = (await resolveInsideProject(root, relativeDirectory)).absolutePath;
  await mkdir(backupDirectory, { recursive: true });
  try {
    for (const suffix of ["", "-wal", "-shm"]) {
      const source = await resolveInsideProject(root, `.cleo/project.sqlite${suffix}`);
      const target = await resolveInsideProject(
        root,
        `${relativeDirectory}/project.sqlite${suffix}`,
      );
      await rename(source.absolutePath, target.absolutePath).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        },
      );
    }
    return {
      backupDirectory,
      database: await ProjectDatabase.open(root, { projectId, busyTimeoutMs }),
    };
  } catch (error) {
    throw new AppError("DATABASE_ERROR", "数据库恢复未完成，已保留原始文件和项目内容。", {
      cause: error,
    });
  }
}
