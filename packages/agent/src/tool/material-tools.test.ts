import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { openTestMaterialService, TEST_PROJECT_OPTIONS } from "../../../../test/runtime-options.js";

import { afterEach, describe, expect, it } from "vitest";

import { createTestMaterialOptions } from "../../../../test/runtime-options.js";
import type { MaterialService } from "../../../project/src/index.js";
import { DocumentService, ProjectService } from "../../../project/src/index.js";
import {
  ListMaterialsTool,
  ReadMaterialContextTool,
  SearchMaterialsTool,
} from "./material-tools.js";
import { ProjectToolCatalog } from "./project-tool-catalog.js";
import { ProjectToolRuntime } from "./project-tool-runtime.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("material tools", () => {
  it("returns simple language-aware evidence and bounded source context", async () => {
    const fixture = await createFixture();
    const context = { projectId: fixture.projectId, conversationId: "conversation-1" };
    try {
      const listTool = new ListMaterialsTool(fixture.material);
      const list = await listTool.execute({}, context);
      expect(list).toMatchObject({
        ok: true,
        data: {
          page: 1,
          totalPages: 1,
          materials: [
            {
              title: "English Railway Notes",
              format: "text",
              languages: ["en"],
              indexStatus: "ready",
            },
          ],
        },
      });
      expect(list.ok && list.data.materials[0]).not.toHaveProperty("sourceId");

      const searchTool = new SearchMaterialsTool(fixture.material);
      expect(
        searchTool.inputSchema.safeParse({ query: "railway", projectId: fixture.projectId })
          .success,
      ).toBe(false);
      expect(
        searchTool.inputSchema.safeParse({ query: "railway", title: "English Railway Notes" })
          .success,
      ).toBe(true);
      expect(
        searchTool.inputSchema.safeParse({ query: "railway", sourceId: fixture.sourceId }).success,
      ).toBe(false);
      expect(
        searchTool.inputSchema.safeParse({ query: "railway", source: fixture.sourceId }).success,
      ).toBe(false);
      await expect(
        searchTool.execute(
          { query: "railway", title: "English Railway Notes" },
          { projectId: "another-project", conversationId: "conversation-1" },
        ),
      ).rejects.toMatchObject({ code: "MATERIAL_NOT_FOUND" });
      const mismatch = await searchTool.execute(
        { query: "铁路时刻", title: "English Railway Notes" },
        context,
      );
      expect(mismatch).toMatchObject({
        ok: true,
        data: {
          queryLanguage: "zh",
          sourceLanguages: ["en"],
          languageWarning: "资料是英文的，请使用英文 query 重新搜索。",
        },
      });

      const search = await searchTool.execute(
        { query: "railway timetable", title: "English Railway Notes" },
        context,
      );
      expect(search.ok).toBe(true);
      if (!search.ok) return;
      expect(search.data.languageWarning).toBeNull();
      expect(search.data.results[0]).toMatchObject({
        title: "English Railway Notes",
        content: expect.stringContaining("railway timetable"),
      });
      expect(search.data.results[0]).not.toHaveProperty("sourceId");
      expect(JSON.stringify(search.data)).not.toMatch(
        /contentHash|sourceRevision|vectorDistance|rank/,
      );

      const target = search.data.results[0]!;
      const readTool = new ReadMaterialContextTool(fixture.material);
      expect(
        readTool.inputSchema.safeParse({ sourceId: fixture.sourceId, chunkId: target.chunkId })
          .success,
      ).toBe(false);
      const read = await readTool.execute(
        { title: target.title, chunkId: target.chunkId, before: 0, after: 0 },
        context,
      );
      expect(read).toMatchObject({
        ok: true,
        data: {
          title: "English Railway Notes",
          targetChunkId: target.chunkId,
          chunks: [{ chunkId: target.chunkId, content: target.content }],
        },
      });
      expect(read.ok && read.data).not.toHaveProperty("sourceId");
      expect([listTool.version, searchTool.version, readTool.version]).toEqual([2, 2, 2]);

      const compacted = searchTool.getCompactionMessage(
        { query: "railway timetable", title: "English Railway Notes" },
        search,
      );
      expect(compacted).not.toContain("railway timetable");
      expect(compacted).not.toContain(target.chunkId);
      expect(compacted).not.toContain(target.content);
      expect(listTool.getCompactionMessage({}, list)).not.toContain("English Railway Notes");
      expect(
        readTool.getCompactionMessage(
          { title: target.title, chunkId: target.chunkId, before: 0, after: 0 },
          read,
        ),
      ).not.toContain(target.content);
    } finally {
      await fixture.material.close();
    }
  });

  it("exposes search and list immediately but loads context reading through the catalog", async () => {
    const fixture = await createFixture();
    try {
      const catalog = ProjectToolCatalog.create({
        documents: new DocumentService(fixture.projectRoot),
        material: fixture.material,
      });
      const runtime = new ProjectToolRuntime(
        { projectId: fixture.projectId, conversationId: "conversation-1" },
        catalog,
      );
      expect(runtime.toolInfo.definitions.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(["project_tool_catalog", "search_materials", "list_materials"]),
      );
      expect(runtime.toolInfo.definitions.map((tool) => tool.name)).not.toContain(
        "read_material_context",
      );

      await runtime.execute({
        id: "load-context-tool",
        name: "project_tool_catalog",
        argumentsJson: JSON.stringify({ action: "get", name: "read_material_context" }),
      });
      expect(runtime.toolInfo.definitions.map((tool) => tool.name)).toContain(
        "read_material_context",
      );
    } finally {
      await fixture.material.close();
    }
  });

  it("rejects stale indexes and invalidates public references after material deletion", async () => {
    const fixture = await createFixture();
    await fixture.material.close();

    const staleMaterial = await openTestMaterialService(
      fixture.projectRoot,
      createTestMaterialOptions({ modelRevision: "test-v2" }),
    );
    try {
      await expect(
        new SearchMaterialsTool(staleMaterial).execute(
          { query: "railway", title: "English Railway Notes" },
          { projectId: fixture.projectId, conversationId: "conversation-1" },
        ),
      ).rejects.toMatchObject({ code: "MATERIAL_NOT_INDEXED" });
    } finally {
      await staleMaterial.close();
    }

    const materialOptions = createTestMaterialOptions();
    const materials = await openTestMaterialService(fixture.projectRoot, materialOptions);
    await materials.remove(fixture.sourceId);
    await materials.close();
    const deletedMaterial = await openTestMaterialService(fixture.projectRoot, materialOptions);
    try {
      expect(
        await new ListMaterialsTool(deletedMaterial).execute(
          {},
          { projectId: fixture.projectId, conversationId: "conversation-1" },
        ),
      ).toMatchObject({ ok: true, data: { materials: [] } });
      await expect(
        new SearchMaterialsTool(deletedMaterial).execute(
          { query: "railway", title: "English Railway Notes" },
          { projectId: fixture.projectId, conversationId: "conversation-1" },
        ),
      ).rejects.toMatchObject({ code: "MATERIAL_NOT_FOUND" });
    } finally {
      await deletedMaterial.close();
    }
  });
});

async function createFixture(): Promise<{
  projectRoot: string;
  projectId: string;
  sourceId: string;
  material: MaterialService;
}> {
  const directory = await mkdtemp(path.join(tmpdir(), "cleodoc-material-tools-test-"));
  temporaryDirectories.push(directory);
  const project = await new ProjectService(TEST_PROJECT_OPTIONS).create(
    path.join(directory, "novel.cleo"),
  );
  const options = {
    ...createTestMaterialOptions(),
    languageDetection: { minBlockUnits: 5 },
  };
  const materials = await openTestMaterialService(project.root, options);
  const text = Array.from(
    { length: 12 },
    () => "The railway timetable records every station and departure time for the night train.",
  ).join(" ");
  const imported = await materials.addText(text, {
    title: "English Railway Notes",
    format: "text",
  });
  await materials.close();
  return {
    projectRoot: project.root,
    projectId: project.manifest.id,
    sourceId: imported.source.id,
    material: await openTestMaterialService(project.root, options),
  };
}
