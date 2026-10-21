import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TEST_PROJECT_OPTIONS } from "../../../test/runtime-options.js";
import { createMaterialCapabilities } from "../../material/src/index.js";
import { ProjectService } from "./project-service.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe("M2 portable project facts", () => {
  // Verify that the operation M2 portable project facts.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("rejects an old project before creating any runtime state", async () => {
    // Verify that the operation rejects an old project before creating any runtime state.
    const root = await fixture();
    await writeFile(path.join(root, "cleo.project.json"), '{"schemaVersion":1}');
    const service = new ProjectService(TEST_PROJECT_OPTIONS);
    await expect(service.open(root)).rejects.toMatchObject({ code: "PROJECT_NOT_FOUND" });
    expect(await readdir(root)).toEqual(["cleo.project.json"]);
    expect(await readFile(path.join(root, "cleo.project.json"), "utf8")).toBe(
      '{"schemaVersion":1}',
    );
  });

  it("keeps the active project on lock rejection and releases ownership on close", async () => {
    // Verify that the operation keeps the active project on lock rejection and releases ownership on close.
    const root = await fixture();
    const first = new ProjectService(TEST_PROJECT_OPTIONS);
    const second = new ProjectService(TEST_PROJECT_OPTIONS);
    const one = await first.createAndOpen(path.join(root, "one"));
    const two = await second.createAndOpen(path.join(root, "two"));
    try {
      await expect(second.open(one.project.root)).rejects.toMatchObject({ code: "PROJECT_IN_USE" });
      expect(second.current).toBe(two);
      await first.close();
      expect((await second.open(one.project.root)).project.manifest.id).toBe(
        one.project.manifest.id,
      );
    } finally {
      await first.close();
      await second.close();
    }
  });

  it("stores only current project instructions with optimistic overwrite protection", async () => {
    // Verify that the operation stores only current project instructions with optimistic overwrite protection.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or a controlled failure.
    // 3. Check the observable result and release resources.
    const service = new ProjectService(TEST_PROJECT_OPTIONS);
    const runtime = await service.createAndOpen(path.join(await fixture(), "project"));
    try {
      const empty = await runtime.instructions.read();
      expect(empty.content).toBe("");
      const saved = await runtime.instructions.save("只写中文。\n", empty.contentHash);
      await expect(runtime.instructions.save("过期覆盖", empty.contentHash)).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
      });
      expect(await runtime.instructions.read()).toEqual(saved);
      expect(
        await readFile(path.join(runtime.project.root, ".cleo", "INSTRUCTIONS.md"), "utf8"),
      ).toBe(saved.content);
      expect(
        (await readdir(path.join(runtime.project.root, ".cleo"))).filter((name) =>
          /instruction/i.test(name),
        ),
      ).toEqual(["INSTRUCTIONS.md"]);
    } finally {
      await service.close();
    }
    await rm(path.join(runtime.project.root, ".cleo", "INSTRUCTIONS.md"));
    await expect(service.open(runtime.project.root)).rejects.toMatchObject({ code: "IO_ERROR" });
  });

  it("retains committed material facts after index failure and rebuilds after explicit recovery", async () => {
    // Verify that the operation retains committed material facts after index failure and rebuilds after explicit recovery.
    // 1. Prepare isolated fixtures for the stated behavior.
    // 2. Exercise the public operation or the controlled failure.
    // 3. Check visible results and release owned resources.
    const root = await fixture();
    const service = new ProjectService({
      ...TEST_PROJECT_OPTIONS,
      createMaterialCapabilities(project, database) {
        // Build and inspect isolated fixtures for the public behavior.
        const capabilities = createMaterialCapabilities(
          project,
          database,
          TEST_PROJECT_OPTIONS.materials,
        );
        capabilities.indexer.replace = async () => {
          throw new Error("injected index failure");
        };
        return capabilities;
      },
    });
    const runtime = await service.createAndOpen(path.join(root, "project"));
    const body = "灯塔守卫在凌晨三点发现一封信。";
    try {
      await expect(runtime.materials.addText(body, { title: "灯塔资料" })).rejects.toMatchObject({
        code: "MATERIAL_NOT_INDEXED",
      });
      expect((await runtime.materials.list()).map((source) => source.title)).toEqual(["灯塔资料"]);
      const source = (await runtime.materials.list())[0]!;
      expect(await readFile(path.join(runtime.project.root, source.relativePath), "utf8")).toBe(
        body,
      );
    } finally {
      await service.close();
    }
    const file = path.join(runtime.project.root, ".cleo", "project.sqlite");
    await writeFile(file, "corrupt-index");
    const recovery = new ProjectService(TEST_PROJECT_OPTIONS);
    await expect(recovery.open(runtime.project.root)).rejects.toMatchObject({
      code: "DATABASE_ERROR",
    });
    const result = await recovery.recoverDatabase(runtime.project.root);
    expect(await readFile(path.join(result.backupDirectory, "project.sqlite"), "utf8")).toBe(
      "corrupt-index",
    );
    const restored = await recovery.open(runtime.project.root);
    try {
      expect((await restored.materials.search("灯塔", 5)).length).toBeGreaterThan(0);
    } finally {
      await recovery.close();
    }
  });

  it("does not create a missing database when portable material facts are invalid", async () => {
    // Verify that the operation does not create a missing database when portable material facts are invalid.
    const service = new ProjectService(TEST_PROJECT_OPTIONS);
    const project = await service.create(path.join(await fixture(), "project"));
    await rm(path.join(project.root, ".cleo", "project.sqlite"));
    await writeFile(path.join(project.root, "sources", "metadata", "broken.json"), "{");
    await expect(service.open(project.root)).rejects.toThrow();
    await expect(
      readFile(path.join(project.root, ".cleo", "project.sqlite")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(
      await readFile(path.join(project.root, "sources", "metadata", "broken.json"), "utf8"),
    ).toBe("{");
    await rm(path.join(project.root, "sources", "metadata", "broken.json"));
    await writeFile(path.join(project.root, "materials", "orphan.txt"), "中断后残留正文");
    await expect(service.open(project.root)).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await readFile(path.join(project.root, "materials", "orphan.txt"), "utf8")).toBe(
      "中断后残留正文",
    );
  });
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m2-project-"));
  directories.push(root);
  await mkdir(root, { recursive: true });
  return root;
}
