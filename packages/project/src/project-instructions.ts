import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { AppError } from "../../contracts/src/index.js";
import { resolveInsideProject, writeFileAtomic } from "../../filesystem/src/index.js";

export interface InstructionSnapshot {
  readonly content: string;
  readonly contentHash: string;
}

export class ProjectInstructions {
  private writeTail: Promise<unknown> = Promise.resolve();
  constructor(private readonly root: string) {}

  async read(): Promise<InstructionSnapshot> {
    // Read the current project instruction without inventing a missing file.
    const target = await resolveInsideProject(this.root, ".cleo/INSTRUCTIONS.md");
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(
        await readFile(target.absolutePath),
      );
      return { content, contentHash: hash(content) };
    } catch (error) {
      throw new AppError("IO_ERROR", "无法读取项目指令文件。", { cause: error });
    }
  }

  save(content: string, expectedContentHash: string): Promise<InstructionSnapshot> {
    // Serialize optimistic updates and atomically replace the single current instruction.
    const pending = this.writeTail.then(async () => {
      // Validate and apply the scoped configuration or lifecycle operation.
      const current = await this.read();
      if (current.contentHash !== expectedContentHash)
        throw new AppError("VALIDATION_ERROR", "项目指令已被修改，请重新读取后保存。");
      const target = await resolveInsideProject(this.root, ".cleo/INSTRUCTIONS.md");
      await writeFileAtomic(target.absolutePath, content);
      return { content, contentHash: hash(content) };
    });
    this.writeTail = pending.catch(() => undefined);
    return pending;
  }

  async close(): Promise<void> {
    await this.writeTail;
  }
}

function hash(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
