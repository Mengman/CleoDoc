import { AppError, type MaterialSourceLanguage } from "../../contracts/src/index.js";
import type { DatabaseSync } from "node:sqlite";
import { assertFloat32Vector, encodeFloat32LittleEndian } from "./float32-vector.js";
import type { ProjectDatabase } from "./project-database.js";

export interface EmbeddingModelIdentity {
  readonly modelName: string;
  readonly revision: string;
}

export interface PendingChunkEmbedding {
  readonly chunkId: string;
  readonly sourceId: string;
  readonly sourceContentHash: string;
  readonly chunkContentHash: string;
  readonly chunkingConfigJson: string;
  readonly content: string;
}

export interface PendingChunkEmbeddingSet {
  readonly totalChunks: number;
  readonly chunks: readonly PendingChunkEmbedding[];
}

export interface ChunkEmbeddingWrite {
  readonly snapshot: PendingChunkEmbedding;
  readonly vector: Float32Array;
}

export interface ChunkEmbeddingWriteResult {
  readonly writtenCount: number;
  readonly discardedCount: number;
}

export interface SourceEmbeddingCoverage {
  readonly sourceId: string;
  readonly embeddedChunks: number;
}

interface CandidateRow {
  chunk_id: string;
  source_id: string;
  source_content_hash: string;
  chunk_content_hash: string;
  chunking_config_json: string | null;
  content: string;
  embedding_content_hash: string | null;
}

interface CurrentChunkRow {
  chunk_rowid: number;
  source_content_hash: string;
  chunk_content_hash: string;
  chunking_config_json: string | null;
  primary_language: string | null;
  index_status: string;
}

export class ChunkEmbeddingRepository {
  constructor(private readonly projectDatabase: ProjectDatabase) {}

  listPending(
    projectId: string,
    language: MaterialSourceLanguage,
    model: EmbeddingModelIdentity,
  ): PendingChunkEmbeddingSet {
    // Select current material chunks missing vectors for one model.
    // 1. Enforce the connection-bound project identity.
    // 2. Select ready chunks for the primary language and exact model revision.
    // 3. Return snapshots for safe asynchronous embedding writes.
    this.projectDatabase.assertProject(projectId);
    const rows = this.projectDatabase.read(
      (database) =>
        database
          .prepare(
            `SELECT kc.chunk_id, kc.source_id, kc.content,
                    kc.content_hash AS chunk_content_hash,
                    s.content_hash AS source_content_hash,
                    s.chunking_config_json,
                    ce.content_hash AS embedding_content_hash
             FROM material_chunks kc
             JOIN material_sources s ON s.id = kc.source_id
             LEFT JOIN embedding_models em
               ON em.model_name = ? AND em.revision = ?
             LEFT JOIN chunk_embeddings ce
               ON ce.chunk_rowid = kc.chunk_rowid
              AND ce.embedding_model_rowid = em.embedding_model_rowid
             WHERE 1 = 1
               AND s.index_status = 'ready'
               AND json_extract(s.languages_json, '$[0]') = ?
             ORDER BY s.updated_at DESC, kc.ordinal`,
          )
          .all(model.modelName, model.revision, language) as unknown as CandidateRow[],
    );

    const chunks = rows
      .filter((row) => row.embedding_content_hash !== row.chunk_content_hash)
      .map((row) => {
        if (row.chunking_config_json === null) {
          throw new AppError("DATABASE_ERROR", "可用资料索引缺少切片配置。");
        }
        return mapPendingChunk(row, row.chunking_config_json);
      });
    return { totalChunks: rows.length, chunks };
  }

  listCoverage(
    projectId: string,
    language: MaterialSourceLanguage,
    model: EmbeddingModelIdentity,
  ): readonly SourceEmbeddingCoverage[] {
    // Read embedding coverage for the scoped model and language.
    // 1. Enforce project ownership before querying.
    // 2. Count vectors whose hashes match current chunks.
    // 3. Return transient coverage per source.
    this.projectDatabase.assertProject(projectId);
    return this.projectDatabase.read((database) =>
      database
        .prepare(
          `SELECT s.id AS source_id,
                  SUM(CASE WHEN ce.content_hash = kc.content_hash THEN 1 ELSE 0 END)
                    AS embedded_chunks
           FROM material_sources s
           LEFT JOIN material_chunks kc ON kc.source_id = s.id
           LEFT JOIN embedding_models em
             ON em.model_name = ? AND em.revision = ?
           LEFT JOIN chunk_embeddings ce
             ON ce.chunk_rowid = kc.chunk_rowid
            AND ce.embedding_model_rowid = em.embedding_model_rowid
           WHERE 1 = 1
             AND json_extract(s.languages_json, '$[0]') = ?
           GROUP BY s.id`,
        )
        .all(model.modelName, model.revision, language)
        .map((value) => {
          const row = value as Record<string, unknown>;
          return {
            sourceId: String(row.source_id),
            embeddedChunks: Number(row.embedded_chunks),
          };
        }),
    );
  }

  async writeBatch(
    projectId: string,
    language: MaterialSourceLanguage,
    model: EmbeddingModelIdentity,
    writes: readonly ChunkEmbeddingWrite[],
  ): Promise<ChunkEmbeddingWriteResult> {
    // Commit only current embedding results.
    // 1. Validate project identity, vectors and batch dimensions.
    // 2. Discard snapshots whose source, chunk, language or configuration changed.
    // 3. Store valid vectors atomically under the exact model identity.
    this.projectDatabase.assertProject(projectId);
    validateWrites(writes);
    if (writes.length === 0) return { writtenCount: 0, discardedCount: 0 };

    return await this.projectDatabase.transaction((database) => {
      // Commit only current embedding results.
      // 1. Validate project identity, vectors and batch dimensions.
      // 2. Discard snapshots whose source, chunk, language or configuration changed.
      // 3. Store valid vectors atomically under the exact model identity.
      const currentStatement = database.prepare(
        `SELECT kc.chunk_rowid,
                s.content_hash AS source_content_hash,
                kc.content_hash AS chunk_content_hash,
                s.chunking_config_json,
                json_extract(s.languages_json, '$[0]') AS primary_language,
                s.index_status
         FROM material_chunks kc
         JOIN material_sources s ON s.id = kc.source_id
         WHERE kc.chunk_id = ? AND kc.source_id = ?`,
      );
      const valid: Array<{ write: ChunkEmbeddingWrite; chunkRowid: number }> = [];
      for (const write of writes) {
        const current = currentStatement.get(write.snapshot.chunkId, write.snapshot.sourceId) as
          CurrentChunkRow | undefined;
        if (!isCurrent(current, language, write.snapshot)) continue;
        valid.push({ write, chunkRowid: Number(current.chunk_rowid) });
      }

      if (valid.length === 0) {
        return { writtenCount: 0, discardedCount: writes.length };
      }
      const modelRowid = ensureModel(database, model);
      ensureEmbeddingDimensions(database, modelRowid, valid[0]!.write.vector.length);

      const insert = database.prepare(
        `INSERT INTO chunk_embeddings
         (embedding_model_rowid, chunk_rowid, content_hash, embedding, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(embedding_model_rowid, chunk_rowid) DO UPDATE SET
           content_hash = excluded.content_hash,
           embedding = excluded.embedding,
           created_at = excluded.created_at`,
      );
      const now = new Date().toISOString();
      for (const item of valid) {
        insert.run(
          modelRowid,
          item.chunkRowid,
          item.write.snapshot.chunkContentHash,
          encodeFloat32LittleEndian(item.write.vector),
          now,
        );
      }
      return {
        writtenCount: valid.length,
        discardedCount: writes.length - valid.length,
      };
    });
  }
}

function mapPendingChunk(row: CandidateRow, chunkingConfigJson: string): PendingChunkEmbedding {
  // Build an immutable embedding-input snapshot from a current row.
  return {
    chunkId: row.chunk_id,
    sourceId: row.source_id,
    sourceContentHash: row.source_content_hash,
    chunkContentHash: row.chunk_content_hash,
    chunkingConfigJson,
    content: row.content,
  };
}

function isCurrent(
  current: CurrentChunkRow | undefined,
  language: MaterialSourceLanguage,
  snapshot: PendingChunkEmbedding,
): current is CurrentChunkRow {
  // Check the source revision, chunk hash, language and chunking configuration.
  return (
    current !== undefined &&
    current.index_status === "ready" &&
    current.primary_language === language &&
    current.source_content_hash === snapshot.sourceContentHash &&
    current.chunk_content_hash === snapshot.chunkContentHash &&
    current.chunking_config_json === snapshot.chunkingConfigJson
  );
}

function validateWrites(writes: readonly ChunkEmbeddingWrite[]): void {
  // Validate vector payloads and consistent dimensions within one batch.
  for (const write of writes) {
    assertFloat32Vector(write.vector);
  }
  const dimensions = new Set(writes.map((write) => write.vector.length));
  if (dimensions.size > 1) {
    throw new AppError("VALIDATION_ERROR", "同一批次的 Embedding 向量维度不一致。");
  }
}

function ensureModel(database: DatabaseSync, model: EmbeddingModelIdentity): number {
  // Find or create the exact embedding model revision.
  const existing = database
    .prepare(
      `SELECT embedding_model_rowid FROM embedding_models
       WHERE model_name = ? AND revision = ?`,
    )
    .get(model.modelName, model.revision) as { embedding_model_rowid: number } | undefined;
  if (existing !== undefined) {
    return Number(existing.embedding_model_rowid);
  }
  const inserted = database
    .prepare(
      `INSERT INTO embedding_models
       (model_name, revision, created_at)
       VALUES (?, ?, ?)`,
    )
    .run(model.modelName, model.revision, new Date().toISOString());
  return Number(inserted.lastInsertRowid);
}

function ensureEmbeddingDimensions(
  database: DatabaseSync,
  modelRowid: number,
  dimensions: number,
): void {
  // Reject vectors inconsistent with the stored model dimensions.
  const existing = database
    .prepare(
      `SELECT length(embedding) AS byte_length
       FROM chunk_embeddings WHERE embedding_model_rowid = ? LIMIT 1`,
    )
    .get(modelRowid) as { byte_length: number } | undefined;
  if (existing !== undefined && Number(existing.byte_length) !== dimensions * 4) {
    throw new AppError("VALIDATION_ERROR", "Embedding 向量维度与已有模型向量不一致。");
  }
}
