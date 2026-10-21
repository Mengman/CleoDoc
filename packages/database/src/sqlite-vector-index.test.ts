import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import * as sqliteVec from "sqlite-vec";
import { afterEach, describe, expect, it } from "vitest";

import { TEST_DATABASE_OPTIONS } from "../../../test/runtime-options.js";
import { encodeFloat32LittleEndian } from "./float32-vector.js";
import { MaterialChunkRepository } from "./material-chunk-repository.js";
import { ProjectDatabase } from "./project-database.js";
import { SqliteVectorIndex } from "./sqlite-vector-index.js";

const temporaryDirectories: string[] = [];
const MODEL_NAME = "test/zh";
const OTHER_MODEL_NAME = "test/zh-other";
const MODEL_REVISION = "v1";

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("SqliteVectorIndex", () => {
  // Verify that the operation SqliteVectorIndex.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("reports extension loading failures without changing database state", () => {
    // Verify that the operation reports extension loading failures without changing database state.
    const unavailableDatabase = {
      read() {
        throw new Error("extension unavailable");
      },
    } as unknown as ProjectDatabase;

    expect(() => SqliteVectorIndex.open(unavailableDatabase)).toThrow(
      expect.objectContaining({ code: "VECTOR_INDEX_UNAVAILABLE" }),
    );
  });

  it("loads the pinned extension, performs exact cosine search, then disables loading", async () => {
    // Verify that the operation loads the pinned extension, performs exact cosine search, then disables loading.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const database = await createDatabase();
    try {
      await addVector(
        database,
        "target",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [1, 0],
      );
      await addVector(
        database,
        "near",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [0.8, 0.2],
      );
      const index = SqliteVectorIndex.open(database);

      expect(index.extensionVersion).toBe("v0.1.9");
      expect(
        database.read((sqlite) => {
          // Prepare or inspect the isolated fixture state.
          try {
            sqlite.loadExtension(sqliteVec.getLoadablePath());
            return false;
          } catch {
            return true;
          }
        }),
      ).toBe(true);

      const results = await index.search(
        Float32Array.from([1, 0]),
        {
          projectId: "00000000-0000-4000-8000-000000000001",
          sourceType: "material",
          embeddingModelName: MODEL_NAME,
          embeddingModelRevision: MODEL_REVISION,
        },
        10,
      );
      expect(results.map((result) => result.chunk.sourceId)).toEqual(["target", "near"]);
      expect(results[0]?.distance).toBeCloseTo(0);
      expect(results[1]?.distance).toBeGreaterThan(0);
    } finally {
      await database.close();
    }
  });

  it("excludes other projects, stale material_sources, stale vectors, and other models", async () => {
    // Verify that the operation excludes other projects, stale material_sources, stale vectors, and other models.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const database = await createDatabase();
    try {
      await addVector(
        database,
        "valid",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [0.9, 0.1],
      );
      await expect(
        addVector(database, "other-project", "project-2", MODEL_NAME, [1, 0]),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      await addVector(
        database,
        "stale-source",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [1, 0],
      );
      await addVector(
        database,
        "stale-vector",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [1, 0],
      );
      await addVector(
        database,
        "other-model",
        "00000000-0000-4000-8000-000000000001",
        OTHER_MODEL_NAME,
        [1, 0],
      );
      await database.write((sqlite) => {
        // Prepare or inspect the isolated fixture state.
        sqlite
          .prepare("UPDATE material_sources SET index_status = 'stale' WHERE id = 'stale-source'")
          .run();
        sqlite
          .prepare(
            `UPDATE chunk_embeddings SET content_hash = ?
             WHERE chunk_rowid = (SELECT chunk_rowid FROM material_chunks WHERE source_id = ?)`,
          )
          .run("f".repeat(64), "stale-vector");
      });

      const index = SqliteVectorIndex.open(database);
      const results = await index.search(
        Float32Array.from([1, 0]),
        {
          projectId: "00000000-0000-4000-8000-000000000001",
          sourceType: "material",
          embeddingModelName: MODEL_NAME,
          embeddingModelRevision: MODEL_REVISION,
        },
        10,
      );
      expect(results.map((result) => result.chunk.sourceId)).toEqual(["valid"]);
    } finally {
      await database.close();
    }
  });

  it("rejects a query vector with different dimensions", async () => {
    // Verify that the operation rejects a query vector with different dimensions.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const database = await createDatabase();
    try {
      await addVector(
        database,
        "source",
        "00000000-0000-4000-8000-000000000001",
        MODEL_NAME,
        [1, 0],
      );
      const index = SqliteVectorIndex.open(database);
      await expect(
        index.search(
          Float32Array.from([1, 0, 0]),
          {
            projectId: "00000000-0000-4000-8000-000000000001",
            sourceType: "material",
            embeddingModelName: MODEL_NAME,
            embeddingModelRevision: MODEL_REVISION,
          },
          10,
        ),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    } finally {
      await database.close();
    }
  });
});

async function createDatabase(): Promise<ProjectDatabase> {
  // Prepare or inspect the isolated fixture state.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-vector-index-test-"));
  temporaryDirectories.push(root);
  const database = await ProjectDatabase.open(root, TEST_DATABASE_OPTIONS);
  await database.write((sqlite) => {
    // Prepare or inspect the isolated fixture state.
    const insert = sqlite.prepare(
      `INSERT INTO embedding_models
       (model_name, revision, created_at) VALUES (?, 'v1', ?)`,
    );
    insert.run(MODEL_NAME, "2026-01-01T00:00:00.000Z");
    insert.run(OTHER_MODEL_NAME, "2026-01-01T00:00:00.000Z");
  });
  return database;
}

async function addVector(
  database: ProjectDatabase,
  sourceId: string,
  projectId: string,
  modelName: string,
  vector: readonly number[],
): Promise<void> {
  // Prepare or inspect the isolated fixture state.
  // 1. Validate the scoped inputs and current state.
  // 2. Execute the requested operation using its existing owner.
  // 3. Return the result or propagate the stable application error.
  database.assertProject(projectId);
  const sourceHash = sourceId.padEnd(64, "0").slice(0, 64);
  await database.write((sqlite) => {
    // Prepare or inspect the isolated fixture state.
    sqlite
      .prepare(
        `INSERT INTO material_sources
         (id, origin, format, title, languages_json,
          relative_path, content_hash, size, created_at, updated_at)
         VALUES (?, 'paste', 'text', ?, '["zh"]', ?, ?, 100, ?, ?)`,
      )
      .run(
        sourceId,
        sourceId,
        `materials/${sourceId}.txt`,
        sourceHash,
        "2026-01-01T00:00:00.000Z",
        "2026-01-01T00:00:00.000Z",
      );
  });
  const [chunk] = await new MaterialChunkRepository(database).replaceForSource({
    sourceId,
    expectedContentHash: sourceHash,
    parserVersion: "parser-v1",
    chunkerVersion: "chunker-v1",
    chunkingConfigJson: "{}",
    chunks: [{ ordinal: 0, content: sourceId, startOffset: 0, endOffset: sourceId.length }],
  });
  await database.write((sqlite) => {
    // Prepare or inspect the isolated fixture state.
    const row = sqlite
      .prepare("SELECT chunk_rowid, content_hash FROM material_chunks WHERE chunk_id = ?")
      .get(chunk!.chunkId) as { chunk_rowid: number; content_hash: string };
    sqlite
      .prepare(
        `INSERT INTO chunk_embeddings
         (embedding_model_rowid, chunk_rowid, content_hash, embedding, created_at)
         VALUES ((SELECT embedding_model_rowid FROM embedding_models
                  WHERE model_name = ? AND revision = ?), ?, ?, ?, ?)`,
      )
      .run(
        modelName,
        MODEL_REVISION,
        row.chunk_rowid,
        row.content_hash,
        encodeFloat32LittleEndian(Float32Array.from(vector)),
        "2026-01-01T00:00:00.000Z",
      );
  });
}
