import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_DATABASE_OPTIONS } from "../../../test/runtime-options.js";
import { MaterialChunkRepository } from "./material-chunk-repository.js";
import { MaterialContextRepository } from "./material-context-repository.js";
import { ProjectDatabase } from "./project-database.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("MaterialContextRepository", () => {
  // Verify that the operation MaterialContextRepository.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("reads bounded neighboring chunks in source order and always includes the target", async () => {
    // Verify that the operation reads bounded neighboring chunks in source order and always includes the target.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const database = await createDatabase();
    try {
      const chunks = await seedSource(
        database,
        "00000000-0000-4000-8000-000000000001",
        "source-1",
        "资料一",
      );
      const result = new MaterialContextRepository(database).read(
        "00000000-0000-4000-8000-000000000001",
        "source-1",
        chunks[1]!.chunkId,
        1,
        1,
      );

      expect(result).toEqual({
        sourceId: "source-1",
        sourceTitle: "资料一",
        targetChunkId: chunks[1]!.chunkId,
        chunks: chunks.map((chunk) => ({ chunkId: chunk.chunkId, content: chunk.content })),
      });
      expect(
        new MaterialContextRepository(database).read(
          "00000000-0000-4000-8000-000000000001",
          "source-1",
          chunks[1]!.chunkId,
          0,
          0,
        ).chunks,
      ).toEqual([{ chunkId: chunks[1]!.chunkId, content: chunks[1]!.content }]);
    } finally {
      await database.close();
    }
  });

  it("does not reveal chunks from another project and detects a source mismatch", async () => {
    // Verify that the operation does not reveal chunks from another project and detects a source mismatch.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const database = await createDatabase();
    try {
      const first = await seedSource(
        database,
        "00000000-0000-4000-8000-000000000001",
        "source-1",
        "资料一",
      );
      const second = await seedSource(
        database,
        "00000000-0000-4000-8000-000000000001",
        "source-2",
        "资料二",
      );
      const repository = new MaterialContextRepository(database);

      expect(() => repository.read("project-2", "source-1", first[0]!.chunkId, 0, 0)).toThrow(
        expect.objectContaining({ code: "VALIDATION_ERROR" }),
      );
      expect(() =>
        repository.read(
          "00000000-0000-4000-8000-000000000001",
          "source-1",
          second[0]!.chunkId,
          0,
          0,
        ),
      ).toThrow(expect.objectContaining({ code: "CHUNK_SOURCE_MISMATCH" }));
    } finally {
      await database.close();
    }
  });
});

async function createDatabase(): Promise<ProjectDatabase> {
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-material-context-test-"));
  temporaryDirectories.push(root);
  return await ProjectDatabase.open(root, TEST_DATABASE_OPTIONS);
}

async function seedSource(
  database: ProjectDatabase,
  projectId: string,
  sourceId: string,
  title: string,
) {
  // Prepare or inspect the isolated fixture state.
  // 1. Validate the scoped inputs and current state.
  // 2. Execute the requested operation using its existing owner.
  // 3. Return the result or propagate the stable application error.
  const now = "2026-01-01T00:00:00.000Z";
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
      .run(sourceId, title, `materials/${sourceId}.txt`, sourceHash, now, now);
  });
  return await new MaterialChunkRepository(database).replaceForSource({
    sourceId,
    expectedContentHash: sourceHash,
    parserVersion: "test-parser",
    chunkerVersion: "test-chunker",
    chunkingConfigJson: "{}",
    chunks: [
      { ordinal: 0, content: "第一段", startOffset: 0, endOffset: 9 },
      { ordinal: 1, content: "第二段", startOffset: 9, endOffset: 18 },
      { ordinal: 2, content: "第三段", startOffset: 18, endOffset: 27 },
    ],
  });
}
