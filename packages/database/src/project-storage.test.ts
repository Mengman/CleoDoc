import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_DATABASE_OPTIONS } from "../../../test/runtime-options.js";
import { ProjectDatabase } from "./project-database.js";
import { acquireProjectWriteLock } from "./project-write-lock.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe("M2 project database boundary", () => {
  // Verify that the operation M2 project database boundary.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("creates only current material storage and binds it to the manifest identity", async () => {
    // Verify that the operation creates only current material storage and binds it to the manifest identity.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const root = await fixture();
    const database = await ProjectDatabase.open(root, TEST_DATABASE_OPTIONS);
    try {
      const tables = database.read((sqlite) =>
        sqlite
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all()
          .map((row) => row.name),
      );
      expect(tables.filter((name) => !String(name).startsWith("material_chunk_fts"))).toEqual([
        "chunk_embeddings",
        "database_meta",
        "embedding_models",
        "material_chunks",
        "material_sources",
      ]);
      expect(
        database.read((sqlite) =>
          sqlite.prepare("SELECT project_id, schema_version FROM database_meta").get(),
        ),
      ).toMatchObject({ project_id: TEST_DATABASE_OPTIONS.projectId, schema_version: 1 });
      expect(() => database.assertProject("foreign-project")).toThrow(
        expect.objectContaining({ code: "VALIDATION_ERROR" }),
      );
      const backup = await database.backup();
      const snapshot = new DatabaseSync(backup, { readOnly: true });
      try {
        expect(snapshot.prepare("PRAGMA quick_check").get()?.quick_check).toBe("ok");
      } finally {
        snapshot.close();
      }
    } finally {
      await database.close();
    }
  });

  it.each(["legacy", "foreign", "shape", "corrupt"])(
    "rejects %s storage without modifying bytes or creating WAL files",
    async (kind) => {
      // Verify that the operation rejects %s storage without modifying bytes or creating WAL files.
      // 1. Prepare isolated fixtures for the stated behavior.
      // 2. Exercise the public operation or the controlled failure.
      // 3. Check visible results and release owned resources.
      const root = await fixture();
      const file = path.join(root, ".cleo", "project.sqlite");
      if (kind === "legacy") {
        const old = new DatabaseSync(file);
        old.exec(
          "CREATE TABLE schema_migrations(version INTEGER); INSERT INTO schema_migrations VALUES(12)",
        );
        old.close();
      } else {
        const database = await ProjectDatabase.open(root, TEST_DATABASE_OPTIONS);
        await database.close();
        const raw = new DatabaseSync(file);
        if (kind === "foreign") raw.exec("UPDATE database_meta SET project_id = 'foreign'");
        if (kind === "shape") raw.exec("DROP TRIGGER material_chunk_fts_insert");
        raw.close();
        if (kind === "corrupt") {
          const { writeFile } = await import("node:fs/promises");
          await writeFile(file, "broken sqlite");
        }
      }
      const before = await readFile(file);
      const entries = await readdir(path.dirname(file));
      await expect(ProjectDatabase.open(root, TEST_DATABASE_OPTIONS)).rejects.toMatchObject({
        code: "DATABASE_ERROR",
      });
      expect(await readFile(file)).toEqual(before);
      expect(await readdir(path.dirname(file))).toEqual(entries);
    },
  );
});

describe("M2 process write ownership", () => {
  // Verify that the operation M2 process write ownership.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or a controlled failure.
  // 3. Check the observable result and release resources.
  it("rejects a second process and releases ownership on normal close and process death", async () => {
    // Verify that the operation rejects a second process and releases ownership on normal close and process death.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const root = await fixture();
    const parent = await acquireProjectWriteLock(root);
    try {
      const rejected = child(root);
      expect(await completion(rejected)).toBe(2);
    } finally {
      await parent.close();
    }
    const holder = child(root);
    try {
      await ready(holder);
      await expect(acquireProjectWriteLock(root)).rejects.toMatchObject({ code: "PROJECT_IN_USE" });
      holder.stdin.end("close");
      expect(await completion(holder)).toBe(0);
      const next = child(root);
      try {
        await ready(next);
        next.kill();
        await completion(next);
      } finally {
        next.kill();
      }
      const recovered = await acquireProjectWriteLock(root);
      await recovered.close();
    } finally {
      holder.kill();
    }
  }, 20_000);
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m2-db-"));
  directories.push(root);
  await mkdir(path.join(root, ".cleo"));
  return root;
}

function child(root: string): ChildProcessWithoutNullStreams {
  // Start a separate Node runtime against the exact same physical project lock.
  const code = `const {acquireProjectWriteLock} = await import(process.argv[1]);
    try { const lock = await acquireProjectWriteLock(process.argv[2]);
      console.log('ready'); process.stdin.once('data', async () => { await lock.close(); process.exit(0); });
    } catch { process.exit(2); }`;
  return spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      code,
      new URL("./project-write-lock.ts", import.meta.url).href,
      root,
    ],
    { stdio: "pipe" },
  );
}

function completion(child: ChildProcessWithoutNullStreams): Promise<number | null> {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
}

function ready(child: ChildProcessWithoutNullStreams): Promise<void> {
  // Wait for the child's acquired-lock acknowledgement and fail promptly on early exit.
  return new Promise((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("error", reject);
    child.once("exit", () => reject(new Error("Lock holder exited before becoming ready")));
  });
}
