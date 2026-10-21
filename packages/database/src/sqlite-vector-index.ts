import type { DatabaseSync } from "node:sqlite";
import * as sqliteVec from "sqlite-vec";

import {
  AppError,
  type VectorIndex,
  type VectorSearchFilter,
  type VectorSearchHit,
} from "../../contracts/src/index.js";
import { encodeFloat32LittleEndian } from "./float32-vector.js";
import type { ProjectDatabase } from "./project-database.js";

const REQUIRED_SQLITE_VEC_VERSION = "v0.1.9";

interface VectorSearchRow {
  chunk_id: string;
  source_id: string;
  content: string;
  start_offset: number;
  end_offset: number;
  source_title: string;
  source_revision: string;
  source_updated_at: string;
  distance: number;
}

export class SqliteVectorIndex implements VectorIndex {
  private constructor(
    private readonly projectDatabase: ProjectDatabase,
    readonly extensionVersion: string,
  ) {}

  static open(projectDatabase: ProjectDatabase): SqliteVectorIndex {
    // Open the scoped native adapter with validated dependencies.
    let extensionVersion: string;
    try {
      extensionVersion = projectDatabase.read((database) => loadExtension(database));
    } catch (error) {
      throw new AppError("VECTOR_INDEX_UNAVAILABLE", "无法加载本地 sqlite-vec 向量扩展。", {
        cause: error,
      });
    }
    if (extensionVersion !== REQUIRED_SQLITE_VEC_VERSION) {
      throw new AppError(
        "VECTOR_INDEX_UNAVAILABLE",
        `sqlite-vec 版本不匹配：需要 ${REQUIRED_SQLITE_VEC_VERSION}，实际为 ${extensionVersion}。`,
      );
    }
    return new SqliteVectorIndex(projectDatabase, extensionVersion);
  }

  async search(
    query: Float32Array,
    filter: VectorSearchFilter,
    limit: number,
  ): Promise<readonly VectorSearchHit[]> {
    // Perform exact cosine retrieval over current scoped vectors.
    // 1. Validate ownership and expected vector dimensions.
    // 2. Filter source revision and exact embedding model identity.
    // 3. Return ranked evidence and translate database failures.
    validateSearch(filter, limit);
    this.projectDatabase.assertProject(filter.projectId);
    const queryBytes = encodeFloat32LittleEndian(query);

    try {
      return this.projectDatabase.read((database) => {
        // Perform exact cosine retrieval over current scoped vectors.
        // 1. Validate ownership and expected vector dimensions.
        // 2. Filter source revision and exact embedding model identity.
        // 3. Return ranked evidence and translate database failures.
        const expectedDimensions = findExpectedDimensions(database, filter);
        if (expectedDimensions === undefined) return [];
        if (expectedDimensions !== query.length) {
          throw new AppError(
            "VALIDATION_ERROR",
            `查询向量维度 ${query.length} 与索引向量维度 ${expectedDimensions} 不一致。`,
          );
        }

        const rows = database
          .prepare(
            `SELECT kc.chunk_id, kc.source_id, kc.content,
                    kc.start_offset, kc.end_offset, s.title AS source_title,
                    s.content_hash AS source_revision, s.updated_at AS source_updated_at,
                    vec_distance_cosine(vec_f32(ce.embedding), vec_f32(?)) AS distance
             FROM chunk_embeddings ce
             JOIN embedding_models em
               ON em.embedding_model_rowid = ce.embedding_model_rowid
             JOIN material_chunks kc ON kc.chunk_rowid = ce.chunk_rowid
             JOIN material_sources s ON s.id = kc.source_id
             WHERE s.index_status = 'ready'
               AND (? IS NULL OR s.id = ?)
               AND (? IS NULL OR s.content_hash = ?)
               AND em.model_name = ? AND em.revision = ?
               AND ce.content_hash = kc.content_hash
               AND length(ce.embedding) = ?
             ORDER BY distance ASC, s.updated_at DESC, kc.ordinal ASC
             LIMIT ?`,
          )
          .all(
            queryBytes,
            filter.sourceId ?? null,
            filter.sourceId ?? null,
            filter.sourceRevision ?? null,
            filter.sourceRevision ?? null,
            filter.embeddingModelName,
            filter.embeddingModelRevision,
            expectedDimensions * 4,
            limit,
          ) as unknown as VectorSearchRow[];
        return rows.map(mapSearchHit);
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("DATABASE_ERROR", "sqlite-vec 精确向量检索失败。", { cause: error });
    }
  }
}

function loadExtension(database: DatabaseSync): string {
  // Load sqlite-vec only while extension loading is explicitly enabled.
  database.enableLoadExtension(true);
  try {
    sqliteVec.load(database);
  } finally {
    database.enableLoadExtension(false);
  }
  const row = database.prepare("SELECT vec_version() AS version").get() as
    { version: string } | undefined;
  if (row === undefined) {
    throw new Error("sqlite-vec did not report its version");
  }
  return row.version;
}

function findExpectedDimensions(
  database: DatabaseSync,
  filter: VectorSearchFilter,
): number | undefined {
  // Read dimensions from a current scoped model vector.
  // 1. Apply source and model identity filters.
  // 2. Ignore stale chunk vectors and unready sources.
  // 3. Return no dimensions when no valid indexed vector exists.
  const row = database
    .prepare(
      `SELECT vec_length(vec_f32(ce.embedding)) AS dimensions
       FROM chunk_embeddings ce
       JOIN embedding_models em
         ON em.embedding_model_rowid = ce.embedding_model_rowid
       JOIN material_chunks kc ON kc.chunk_rowid = ce.chunk_rowid
       JOIN material_sources s ON s.id = kc.source_id
       WHERE s.index_status = 'ready'
         AND (? IS NULL OR s.id = ?)
         AND (? IS NULL OR s.content_hash = ?)
         AND em.model_name = ? AND em.revision = ?
         AND ce.content_hash = kc.content_hash
       LIMIT 1`,
    )
    .get(
      filter.sourceId ?? null,
      filter.sourceId ?? null,
      filter.sourceRevision ?? null,
      filter.sourceRevision ?? null,
      filter.embeddingModelName,
      filter.embeddingModelRevision,
    ) as { dimensions: number } | undefined;
  return row === undefined ? undefined : Number(row.dimensions);
}

function validateSearch(filter: VectorSearchFilter, limit: number): void {
  // Validate retrieval scope, model identity and result limits.
  if (
    filter.projectId.trim() === "" ||
    filter.sourceType !== "material" ||
    filter.embeddingModelName.trim() === "" ||
    filter.embeddingModelRevision.trim() === ""
  ) {
    throw new AppError("VALIDATION_ERROR", "向量检索缺少项目或 Embedding 模型范围。");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new AppError("VALIDATION_ERROR", "向量检索结果数量必须为 1–100。");
  }
}

function mapSearchHit(row: VectorSearchRow): VectorSearchHit {
  // Validate and map one vector hit into retrieved evidence.
  const distance = Number(row.distance);
  if (!Number.isFinite(distance)) {
    throw new AppError("DATABASE_ERROR", "sqlite-vec 返回了无效的余弦距离。");
  }
  return {
    chunk: {
      chunkId: row.chunk_id,
      sourceId: row.source_id,
      content: row.content,
      startOffset: Number(row.start_offset),
      endOffset: Number(row.end_offset),
      sourceTitle: row.source_title,
      sourceRevision: row.source_revision,
      sourceUpdatedAt: row.source_updated_at,
    },
    distance,
  };
}
