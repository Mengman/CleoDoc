import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";

import { AppError } from "../../contracts/src/index.js";

export async function writeFileAtomic(
  targetPath: string,
  content: string,
  beforeCommit?: () => Promise<void>,
): Promise<void> {
  // Commit UTF-8 content through a synced sibling file without truncating the current target.
  // 1. Create an exclusive temporary file beside the target and sync its contents.
  // 2. Check the commit precondition, replace the target atomically, and sync the parent when supported.
  // 3. Close and remove partial temporary resources if any write step fails.
  const directory = path.dirname(targetPath);
  await mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, `.${path.basename(targetPath)}.${randomUUID()}.tmp`);
  let handle;

  try {
    handle = await open(temporaryPath, "wx", 0o600);
    await handle.writeFile(content, { encoding: "utf8" });
    await handle.sync();
    await handle.close();
    handle = undefined;
    await beforeCommit?.();
    await rename(temporaryPath, targetPath);
    await syncDirectory(directory);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    if (error instanceof AppError) throw error;
    throw new AppError("IO_ERROR", "无法安全写入文件。", { cause: error });
  }
}

export async function writeJsonAtomic(targetPath: string, value: unknown): Promise<void> {
  await writeFileAtomic(targetPath, `${JSON.stringify(value, null, 2)}\n`);
}

async function syncDirectory(directory: string): Promise<void> {
  // Sync directory metadata when the operating system supports directory handles.
  let handle;
  try {
    handle = await open(directory, "r");
    await handle.sync();
  } catch {
    // Windows may not allow fsync on a directory. The file itself was already synced.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
