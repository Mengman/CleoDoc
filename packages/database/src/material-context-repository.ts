import { AppError } from "../../contracts/src/index.js";
import type { ProjectDatabase } from "./project-database.js";

import type { MaterialChunkContext } from "../../contracts/src/index.js";
export type { MaterialChunkContext, MaterialContextChunk } from "../../contracts/src/index.js";

interface SourceRow {
  title: string;
  index_status: "pending" | "ready" | "stale" | "failed";
}

interface TargetRow {
  source_id: string;
  ordinal: number;
}

interface ContextRow {
  chunk_id: string;
  content: string;
}

export class MaterialContextRepository {
  constructor(private readonly projectDatabase: ProjectDatabase) {}

  read(
    projectId: string,
    sourceId: string,
    chunkId: string,
    before: number,
    after: number,
  ): MaterialChunkContext {
    // Read bounded neighboring chunks from the current project.
    // 1. Validate the scope and require a ready source.
    // 2. Verify the target chunk belongs to the requested source.
    // 3. Return ordered neighbors within the requested limits.
    validateInput(projectId, sourceId, chunkId, before, after);
    this.projectDatabase.assertProject(projectId);
    return this.projectDatabase.read((database) => {
      // Read bounded neighboring chunks from the current project.
      // 1. Validate the scope and require a ready source.
      // 2. Verify the target chunk belongs to the requested source.
      // 3. Return ordered neighbors within the requested limits.
      const source = database
        .prepare(
          `SELECT title, index_status
           FROM material_sources
           WHERE id = ?`,
        )
        .get(sourceId) as SourceRow | undefined;
      if (source === undefined) {
        throw new AppError("MATERIAL_NOT_FOUND", "当前项目中找不到指定资料。");
      }
      if (source.index_status !== "ready") {
        throw new AppError("MATERIAL_NOT_INDEXED", "指定资料尚未完成有效索引。");
      }

      const target = database
        .prepare(
          `SELECT kc.source_id, kc.ordinal
           FROM material_chunks kc
           JOIN material_sources s ON s.id = kc.source_id
           WHERE kc.chunk_id = ?`,
        )
        .get(chunkId) as TargetRow | undefined;
      if (target === undefined) {
        throw new AppError("MATERIAL_CHUNK_NOT_FOUND", "当前项目中找不到指定资料片段。");
      }
      if (target.source_id !== sourceId) {
        throw new AppError("CHUNK_SOURCE_MISMATCH", "资料片段不属于指定资料。");
      }

      const rows = database
        .prepare(
          `SELECT chunk_id, content
           FROM material_chunks
           WHERE source_id = ? AND ordinal BETWEEN ? AND ?
           ORDER BY ordinal`,
        )
        .all(
          sourceId,
          Math.max(0, target.ordinal - before),
          target.ordinal + after,
        ) as unknown as ContextRow[];
      return {
        sourceId,
        sourceTitle: source.title,
        targetChunkId: chunkId,
        chunks: rows.map((row) => ({ chunkId: row.chunk_id, content: row.content })),
      };
    });
  }
}

function validateInput(
  projectId: string,
  sourceId: string,
  chunkId: string,
  before: number,
  after: number,
): void {
  // Validate source, chunk and neighbor-count input.
  if (projectId.trim() === "" || sourceId.trim() === "" || chunkId.trim() === "") {
    throw new AppError("VALIDATION_ERROR", "资料上下文查询缺少必要标识。");
  }
  if (![before, after].every((value) => Number.isInteger(value) && value >= 0 && value <= 3)) {
    throw new AppError("VALIDATION_ERROR", "相邻资料片段数量必须是 0–3 的整数。");
  }
}
