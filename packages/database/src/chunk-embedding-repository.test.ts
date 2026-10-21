import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_DATABASE_OPTIONS } from "../../../test/runtime-options.js";
import { ChunkEmbeddingRepository } from "./chunk-embedding-repository.js";
import { MaterialChunkRepository } from "./material-chunk-repository.js";
import { ProjectDatabase } from "./project-database.js";

const temporaryDirectories: string[] = [];
const SOURCE_HASH = "0".repeat(64);
const MODEL_ID = "model-zh-v1";
const MODEL = { modelName: "test/zh", revision: "v1" } as const;

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("ChunkEmbeddingRepository", () => {
  // Verify that the operation ChunkEmbeddingRepository.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("writes only missing embeddings and stores Float32 values as little-endian bytes", async () => {
    // Verify that the operation writes only missing embeddings and stores Float32 values as little-endian bytes.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const { database, chunks } = await createIndexedSource();
    const repository = new ChunkEmbeddingRepository(database);
    try {
      const pending = repository.listPending("00000000-0000-4000-8000-000000000001", "zh", MODEL);
      expect(pending).toMatchObject({ totalChunks: 2 });
      expect(pending.chunks.map((chunk) => chunk.chunkId)).toEqual(
        chunks.map((chunk) => chunk.chunkId),
      );

      await expect(
        repository.writeBatch("00000000-0000-4000-8000-000000000001", "zh", MODEL, [
          { snapshot: pending.chunks[0]!, vector: Float32Array.from([1, -2.5]) },
          { snapshot: pending.chunks[1]!, vector: Float32Array.from([3, 4]) },
        ]),
      ).resolves.toEqual({ writtenCount: 2, discardedCount: 0 });

      expect(repository.listPending("00000000-0000-4000-8000-000000000001", "zh", MODEL)).toEqual({
        totalChunks: 2,
        chunks: [],
      });
      const bytes = database.read(
        (sqlite) =>
          (
            sqlite
              .prepare(
                `SELECT embedding FROM chunk_embeddings
                 ORDER BY chunk_rowid LIMIT 1`,
              )
              .get() as { embedding: Uint8Array }
          ).embedding,
      );
      const buffer = Buffer.from(bytes);
      expect(buffer.readFloatLE(0)).toBe(1);
      expect(buffer.readFloatLE(4)).toBe(-2.5);
      expect(
        database.read(
          (sqlite) =>
            sqlite
              .prepare(`SELECT embedding_model_rowid, model_name, revision FROM embedding_models`)
              .get() as Record<string, unknown>,
        ),
      ).toEqual({
        embedding_model_rowid: 1,
        model_name: MODEL.modelName,
        revision: MODEL.revision,
      });
    } finally {
      await database.close();
    }
  });

  it("discards a result when the chunk changes after its snapshot was selected", async () => {
    // Verify that the operation discards a result when the chunk changes after its snapshot was selected.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const { database } = await createIndexedSource();
    const embeddings = new ChunkEmbeddingRepository(database);
    const chunks = new MaterialChunkRepository(database);
    try {
      const snapshot = embeddings.listPending("00000000-0000-4000-8000-000000000001", "zh", MODEL)
        .chunks[0]!;
      await chunks.replaceForSource({
        sourceId: "source-1",
        expectedContentHash: SOURCE_HASH,
        parserVersion: "parser-v1",
        chunkerVersion: "chunker-v1",
        chunkingConfigJson: chunkingConfig(),
        chunks: [
          { ordinal: 0, content: "changed", startOffset: 0, endOffset: 7 },
          { ordinal: 1, content: "beta", startOffset: 8, endOffset: 12 },
        ],
      });

      await expect(
        embeddings.writeBatch("00000000-0000-4000-8000-000000000001", "zh", MODEL, [
          { snapshot, vector: Float32Array.from([1, 2]) },
        ]),
      ).resolves.toEqual({ writtenCount: 0, discardedCount: 1 });
      expect(countEmbeddings(database)).toBe(0);
      expect(
        embeddings.listPending("00000000-0000-4000-8000-000000000001", "zh", MODEL).chunks,
      ).toHaveLength(2);
    } finally {
      await database.close();
    }
  });

  it("does not select stale material_sources or a different primary language", async () => {
    // Verify that the operation does not select stale material_sources or a different primary language.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const { database } = await createIndexedSource();
    const repository = new ChunkEmbeddingRepository(database);
    try {
      expect(
        repository.listPending("00000000-0000-4000-8000-000000000001", "en", {
          modelName: "test/en",
          revision: "v1",
        }),
      ).toEqual({
        totalChunks: 0,
        chunks: [],
      });
      await database.write((sqlite) => {
        sqlite
          .prepare("UPDATE material_sources SET index_status = 'stale' WHERE id = 'source-1'")
          .run();
      });
      expect(repository.listPending("00000000-0000-4000-8000-000000000001", "zh", MODEL)).toEqual({
        totalChunks: 0,
        chunks: [],
      });
    } finally {
      await database.close();
    }
  });
});

async function createIndexedSource(): Promise<{
  database: ProjectDatabase;
  chunks: Array<{ chunkId: string }>;
}> {
  // Prepare or inspect the isolated fixture state.
  // 1. Validate the scoped inputs and current state.
  // 2. Execute the requested operation using its existing owner.
  // 3. Return the result or propagate the stable application error.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-embedding-repository-test-"));
  temporaryDirectories.push(root);
  const database = await ProjectDatabase.open(root, TEST_DATABASE_OPTIONS);
  await database.write((sqlite) => {
    // Prepare or inspect the isolated fixture state.
    sqlite
      .prepare(
        `INSERT INTO material_sources
         (id, origin, format, title, languages_json,
          relative_path, content_hash, size, created_at, updated_at)
         VALUES ('source-1', 'paste', 'text', 'Source', '["zh"]',
                 'materials/source-1.txt', ?, 100,
                 '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run(SOURCE_HASH);
  });
  const chunks = await new MaterialChunkRepository(database).replaceForSource({
    sourceId: "source-1",
    expectedContentHash: SOURCE_HASH,
    parserVersion: "parser-v1",
    chunkerVersion: "chunker-v1",
    chunkingConfigJson: chunkingConfig(),
    chunks: [
      { ordinal: 0, content: "alpha", startOffset: 0, endOffset: 5 },
      { ordinal: 1, content: "beta", startOffset: 6, endOffset: 10 },
    ],
  });
  return { database, chunks };
}

function chunkingConfig(): string {
  // Prepare or inspect the isolated fixture state.
  return JSON.stringify({
    tokenizerModelId: MODEL_ID,
    tokenizerRevision: MODEL.revision,
    maxInputTokens: 512,
    splitSearchWindowRatio: 0.75,
  });
}

function countEmbeddings(database: ProjectDatabase): number {
  // Prepare or inspect the isolated fixture state.
  return database.read(
    (sqlite) =>
      (
        sqlite.prepare("SELECT COUNT(*) AS count FROM chunk_embeddings").get() as {
          count: number;
        }
      ).count,
  );
}
