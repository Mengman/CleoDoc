import { DatabaseSync } from "node:sqlite";

import { AppError } from "../../contracts/src/index.js";
import { resolveInsideProject } from "../../filesystem/src/index.js";

export async function acquireProjectWriteLock(root: string): Promise<{ close(): Promise<void> }> {
  // Hold an operating-system-backed SQLite lock for the entire writable runtime.
  // 1. Reject symbolic-link components before opening the dedicated lock database.
  // 2. Acquire an exclusive rollback-journal transaction without waiting or taking over.
  // 3. Release only the connection; never unlink the lock file.
  const target = await resolveInsideProject(root, ".cleo/write-lock.sqlite");
  await resolveInsideProject(root, ".cleo/write-lock.sqlite-journal");
  let connection: DatabaseSync | undefined;
  try {
    connection = new DatabaseSync(target.absolutePath);
    connection.exec("PRAGMA busy_timeout = 0; PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE");
  } catch (error) {
    connection?.close();
    throw new AppError("PROJECT_IN_USE", "项目正被其他窗口或进程使用。", { cause: error });
  }
  const held = connection;
  let closed = false;
  return {
    async close() {
      if (!closed) {
        held.close();
        closed = true;
      }
    },
  };
}
