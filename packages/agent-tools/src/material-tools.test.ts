import type { JsonObject } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";

import {
  callTools,
  createToolFixture,
  resultText,
  type ToolFixture,
} from "../../../test/agent-tools-fixture.js";

const fixtures: ToolFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

describe("M3 low-risk project queries", () => {
  // Exercise actual material services through native tool definitions with fixed local samples.
  // 1. Import and index deterministic evidence without a remote model.
  // 2. Query and read only the active project's material scope with no approval prompts.
  // 3. Verify disabled capabilities and invalid references cannot broaden access.
  it("lists manuscripts and materials, retrieves RAG evidence and reads neighbors with zero approvals", async () => {
    // Run the complete read-only project tool chain over fixed manuscript and material fixtures.
    // 1. Save one manuscript and import a short deterministic source, then build local vectors.
    // 2. Discover its title, query the actual hybrid index and read the returned chunk reference.
    // 3. Check real source text and ensure the approval bridge was never invoked.
    let asked = 0;
    const fixture = await createToolFixture(async () => {
      asked++;
      return "reject";
    });
    fixtures.push(fixture);
    await fixture.runtime.documents.save("chapter.md", "待完成的第一章");
    await fixture.runtime.materials.addText(
      "灯塔守卫在凌晨三点更换煤油灯。他把信件藏在铜制灯座下面。",
      { title: "灯塔资料" },
    );
    await fixture.runtime.materials.embedIndex();
    const host = await fixture.host();
    expect(host.session.getActiveToolNames().sort()).toEqual(
      [
        "edit",
        "list_documents",
        "list_materials",
        "read",
        "read_material_context",
        "search_materials",
        "write",
      ].sort(),
    );
    const docs = await callTools(fixture, host, [{ name: "list_documents", args: {} }]);
    expect(resultText(docs)).toContain("manuscript/chapter.md");
    const sources = await callTools(fixture, host, [{ name: "list_materials", args: {} }]);
    expect(resultText(sources)).toContain("灯塔资料");
    const search = await callTools(fixture, host, [
      { name: "search_materials", args: { query: "灯塔守卫", title: "灯塔资料", limit: 3 } },
    ]);
    expect(search[0]?.isError).toBe(false);
    const data = JSON.parse(resultText(search)) as {
      results: { chunkId: string; title: string; content: string }[];
    };
    expect(data.results[0]?.content).toContain("凌晨三点");
    const context = await callTools(fixture, host, [
      {
        name: "read_material_context",
        args: { title: "灯塔资料", chunkId: data.results[0]!.chunkId, before: 0, after: 1 },
      },
    ]);
    expect(resultText(context)).toContain("铜制灯座");
    expect(asked).toBe(0);
    expect(resultText(context)).not.toContain(fixture.root);
  });

  it("rejects foreign scope arguments, wrong material references and out-of-range neighbor counts", async () => {
    // Verify that the operation rejects foreign scope arguments, wrong material references and out-of-range neighbor counts.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const fixture = await createToolFixture(async () => "reject");
    fixtures.push(fixture);
    await fixture.runtime.materials.addText("灯塔里的灯座藏有信件。", { title: "灯塔" });
    await fixture.runtime.materials.addText("钟楼里的时钟停在午夜。", { title: "钟楼" });
    const chunk = (await fixture.runtime.materials.search("灯塔", 3))[0]!;
    const host = await fixture.host();
    for (const call of [
      { name: "search_materials", args: { query: "灯塔", projectId: "foreign-project" } },
      { name: "read_material_context", args: { title: "钟楼", chunkId: chunk.chunkId } },
      { name: "read_material_context", args: { title: "灯塔", chunkId: chunk.chunkId, before: 4 } },
      { name: "list_materials", args: { page: 0 } },
    ] as { name: string; args: JsonObject }[])
      expect((await callTools(fixture, host, [call]))[0]?.isError).toBe(true);
    const read = await callTools(fixture, host, [
      {
        name: "read_material_context",
        args: { title: "灯塔", chunkId: chunk.chunkId, before: 0, after: 0 },
      },
    ]);
    expect(resultText(read)).toContain("灯座藏有信件");
    expect(resultText(read)).not.toContain("时钟停在午夜");
  });
});
