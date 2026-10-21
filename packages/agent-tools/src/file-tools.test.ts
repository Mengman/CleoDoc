import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

import type { JsonObject } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  callTools,
  createToolFixture,
  resultText,
  type ToolFixture,
} from "../../../test/agent-tools-fixture.js";
import * as files from "../../filesystem/src/index.js";

const fixtures: ToolFixture[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

describe("M3 project file tools", () => {
  // Verify native file adapters against actual project documents and path boundaries.
  // 1. Drive reading, editing and writing through the native pi dispatcher.
  // 2. Change versions and filesystem targets during realistic approval or commit boundaries.
  // 3. Inspect original files and tool results rather than only adapter invocations.
  it("reads manuscript text with a revision and performs native replacements after approval", async () => {
    // Verify that the operation reads manuscript text with a revision and performs native replacements after approval.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const fixture = await setup();
    await fixture.runtime.documents.save("chapter.md", "# 第一章\n\n雨夜，守卫走向灯塔。\n");
    const host = await fixture.host();
    const read = await callTools(fixture, host, [
      { name: "read", args: { path: "chapter.md", offset: 3, limit: 1 } },
    ]);
    const revision = (await fixture.runtime.documents.read("chapter.md")).summary.contentHash;
    expect(resultText(read)).toContain(revision);
    expect(resultText(read)).toContain("雨夜，守卫走向灯塔。");
    expect(resultText(read)).not.toContain("# 第一章");
    const edit = await callTools(fixture, host, [
      {
        name: "edit",
        args: {
          path: "chapter.md",
          expectedContentHash: revision,
          edits: [
            { oldText: "守卫", newText: "巡夜人" },
            { oldText: "灯塔", newText: "钟楼" },
          ],
        },
      },
    ]);
    expect(edit[0]?.isError).toBe(false);
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe(
      "# 第一章\n\n雨夜，巡夜人走向钟楼。\n",
    );
    expect(edit[0]?.details).toMatchObject({ patch: expect.stringContaining("巡夜人") });
  });

  it.each<{ label: string; input: JsonObject }>([
    { label: "a single edit object", input: { edits: { oldText: "守卫", newText: "巡夜人" } } },
    {
      label: "a JSON edits array",
      input: { edits: JSON.stringify([{ oldText: "守卫", newText: "巡夜人" }]) },
    },
    {
      label: "a JSON edit object",
      input: { edits: JSON.stringify({ oldText: "守卫", newText: "巡夜人" }) },
    },
    { label: "legacy top-level fields", input: { oldText: "守卫", newText: "巡夜人" } },
  ])(
    "preserves native compatibility for $label with conditional authorized saves",
    async ({ input }) => {
      // Keep native argument compatibility without losing the required document revision or approval.
      // 1. Create an existing document and a recorded approval handler.
      // 2. Dispatch the alternate input through the real pi execution pipeline.
      // 3. Verify the authorized replacement was persisted.
      const approve = vi.fn(async () => "allow_once" as const);
      const fixture = await createToolFixture(approve);
      fixtures.push(fixture);
      const saved = await fixture.runtime.documents.save("chapter.md", "守卫");
      const results = await callTools(fixture, await fixture.host(), [
        {
          name: "edit",
          args: { ...input, path: "chapter.md", expectedContentHash: saved.contentHash },
        },
      ]);
      expect(results[0]?.isError).toBe(false);
      expect(approve).toHaveBeenCalledTimes(1);
      expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("巡夜人");
    },
  );

  it("rejects compatible edit input without the required document revision before approval", async () => {
    // Require the business revision even when native compatibility normalizes the edit format.
    const approve = vi.fn(async () => "allow_once" as const);
    const fixture = await createToolFixture(approve);
    fixtures.push(fixture);
    await fixture.runtime.documents.save("chapter.md", "守卫");
    const results = await callTools(fixture, await fixture.host(), [
      { name: "edit", args: { path: "chapter.md", oldText: "守卫", newText: "巡夜人" } },
    ]);
    expect(results[0]?.isError).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("守卫");
  });

  it("does not overwrite a file that changed while approval waited", async () => {
    // Simulate a manual edit between the model's read and the user's approval.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const fixture = await createToolFixture(async () => {
      await writeFile(
        path.join(fixture.runtime.project.root, "manuscript", "chapter.md"),
        "用户手动修改",
      );
      return "allow_once";
    });
    fixtures.push(fixture);
    const saved = await fixture.runtime.documents.save("chapter.md", "旧内容");
    const result = await callTools(fixture, await fixture.host(), [
      {
        name: "write",
        args: {
          path: "chapter.md",
          content: "过期的模型覆盖",
          expectedContentHash: saved.contentHash,
        },
      },
    ]);
    expect(resultText(result)).toContain("DOCUMENT_CONFLICT");
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("用户手动修改");
  });

  it("keeps the revision check active after an always-allow grant", async () => {
    // Verify that the operation keeps the revision check active after an always-allow grant.
    const fixture = await setup();
    const host = await fixture.host();
    const args = { path: "chapter.md", content: "初次创建", expectedContentHash: null };
    await callTools(fixture, host, [{ name: "write", args }]);
    const stale = await callTools(fixture, host, [
      { name: "write", args: { ...args, content: "不得覆盖已有内容" } },
    ]);
    expect(resultText(stale)).toContain("DOCUMENT_CONFLICT");
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("初次创建");
  });

  it("accepts only one concurrent application write based on the same original revision", async () => {
    // Preserve the first committed revision instead of allowing a stale application save to win.
    const fixture = await setup();
    const original = await fixture.runtime.documents.save("chapter.md", "原始正文");
    const options = { overwrite: true, expectedContentHash: original.contentHash };
    const results = await Promise.allSettled([
      fixture.runtime.documents.save("chapter.md", "第一次修改", options),
      fixture.runtime.documents.save("chapter.md", "同一旧版本的第二次修改", options),
    ]);
    expect(results[0]?.status).toBe("fulfilled");
    expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "DOCUMENT_CONFLICT" } });
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("第一次修改");
  });

  it("saves an unrelated file while another file waits for its atomic commit", async () => {
    // Serialize writes to the same document without blocking unrelated documents.
    // 1. Hold the commit of one accepted manuscript write.
    // 2. Save another document and verify it completes independently.
    // 3. Release the first commit and inspect both saved contents.
    const fixture = await setup();
    let started = (): void => undefined;
    let release = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const write = files.writeFileAtomic;
    vi.spyOn(files, "writeFileAtomic").mockImplementation(async (...args) => {
      if (path.basename(args[0]) === "held.md") {
        started();
        await held;
      }
      return await write(...args);
    });
    const first = fixture.runtime.documents.save("held.md", "A 保存");
    await ready;
    let finished = false;
    const second = fixture.runtime.documents.save("independent.md", "B 保存").then(() => {
      finished = true;
    });
    try {
      await vi.waitFor(() => expect(finished).toBe(true), { timeout: 1500 });
      expect((await fixture.runtime.documents.read("independent.md")).content).toBe("B 保存");
    } finally {
      release();
      await Promise.all([first, second]);
    }
    expect((await fixture.runtime.documents.read("held.md")).content).toBe("A 保存");
  });

  it("keeps the document unchanged when native edits have ambiguous source text", async () => {
    // Verify that the operation keeps the document unchanged when native edits have ambiguous source text.
    const fixture = await setup();
    const original = await fixture.runtime.documents.save("chapter.md", "雨夜。\n雨夜。\n");
    const result = await callTools(fixture, await fixture.host(), [
      {
        name: "edit",
        args: {
          path: "chapter.md",
          expectedContentHash: original.contentHash,
          edits: [{ oldText: "雨夜。", newText: "黎明。" }],
        },
      },
    ]);
    expect(resultText(result)).toContain("VALIDATION_ERROR");
    expect(resultText(result)).toContain("唯一且不重叠");
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("雨夜。\n雨夜。\n");
  });

  it("rejects traversal, absolute paths and protected state even when modifying tools are approved", async () => {
    // Verify that the operation rejects traversal, absolute paths and protected state even when modifying tools are approved.
    const fixture = await setup();
    const host = await fixture.host();
    const outside = path.join(fixture.root, "outside.md");
    await writeFile(outside, "项目外的用户文件");
    for (const resource of [
      "../outside.md",
      outside,
      "C:\\outside.md",
      ".cleo/project.json",
      "../.cleo/INSTRUCTIONS.md",
      "../materials/source.md",
    ]) {
      const result = await callTools(fixture, host, [
        { name: "write", args: { path: resource, content: "不得写入", expectedContentHash: null } },
      ]);
      expect(result[0]?.isError).toBe(true);
    }
    expect(await readFile(outside, "utf8")).toBe("项目外的用户文件");
    expect(await fixture.runtime.documents.list()).toEqual([]);
  });

  it("rechecks symbolic-link boundaries after approval and refuses cached grants after a directory changes", async () => {
    // Replace a previously authorized directory with a junction or symbolic link.
    // 1. Grant an ordinary manuscript path and retain its successful revision.
    // 2. Redirect that directory to a sibling fixture outside the project.
    // 3. Refuse cached write and read calls without touching the sibling document.
    const fixture = await setup();
    const host = await fixture.host();
    await callTools(fixture, host, [
      {
        name: "write",
        args: { path: "chapters/one.md", content: "项目正文", expectedContentHash: null },
      },
    ]);
    const revision = (await fixture.runtime.documents.read("chapters/one.md")).summary.contentHash;
    const outside = path.join(fixture.root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "one.md"), "外部正文");
    const directory = path.join(fixture.runtime.project.root, "manuscript", "chapters");
    await rename(directory, `${directory}-original`);
    await symlink(outside, directory, process.platform === "win32" ? "junction" : "dir");
    expect(
      resultText(
        await callTools(fixture, host, [
          {
            name: "write",
            args: { path: "chapters/one.md", content: "不得越界", expectedContentHash: revision },
          },
        ]),
      ),
    ).toContain("PATH_OUTSIDE_PROJECT");
    expect(
      resultText(
        await callTools(fixture, host, [{ name: "read", args: { path: "chapters/one.md" } }]),
      ),
    ).toContain("PATH_OUTSIDE_PROJECT");
    expect(await readFile(path.join(outside, "one.md"), "utf8")).toBe("外部正文");
  });

  it("rejects a target redirected while its approval request was displayed", async () => {
    // Verify that the operation rejects a target redirected while its approval request was displayed.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const fixture = await createToolFixture(async () => {
      // Prepare controlled decisions and inspect observable project results.
      const directory = path.join(fixture.runtime.project.root, "manuscript", "chapters");
      await rename(directory, `${directory}-original`);
      await symlink(
        path.join(fixture.root, "outside"),
        directory,
        process.platform === "win32" ? "junction" : "dir",
      );
      return "allow_once";
    });
    fixtures.push(fixture);
    await mkdir(path.join(fixture.root, "outside"));
    const saved = await fixture.runtime.documents.save("chapters/one.md", "真实目标");
    const result = await callTools(fixture, await fixture.host(), [
      {
        name: "write",
        args: {
          path: "chapters/one.md",
          content: "不得重定向",
          expectedContentHash: saved.contentHash,
        },
      },
    ]);
    expect(resultText(result)).toContain("PATH_OUTSIDE_PROJECT");
    expect(
      await readFile(
        path.join(fixture.runtime.project.root, "manuscript", "chapters-original", "one.md"),
        "utf8",
      ),
    ).toBe("真实目标");
  });

  it("preserves concurrent manual content when an atomic replacement is already staged", async () => {
    // Change the real file immediately before the atomic writer runs the version precondition.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const fixture = await setup();
    const saved = await fixture.runtime.documents.save("chapter.md", "最初的正文");
    const atomic = files.writeFileAtomic;
    vi.spyOn(files, "writeFileAtomic").mockImplementation(async (target, content, beforeCommit) => {
      await atomic(target, content, async () => {
        await writeFile(target, "准备提交时的手动修改");
        await beforeCommit?.();
      });
    });
    const result = await callTools(fixture, await fixture.host(), [
      {
        name: "write",
        args: {
          path: "chapter.md",
          content: "过期模型内容",
          expectedContentHash: saved.contentHash,
        },
      },
    ]);
    expect(resultText(result)).toContain("DOCUMENT_CONFLICT");
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe(
      "准备提交时的手动修改",
    );
  });

  it("reports a completed write as saved when cancellation arrives after its commit", async () => {
    // Verify that the operation reports a completed write as saved when cancellation arrives after its commit.
    const fixture = await setup();
    const host = await fixture.host();
    const save = fixture.runtime.documents.save.bind(fixture.runtime.documents);
    vi.spyOn(fixture.runtime.documents, "save").mockImplementation(async (...args) => {
      const result = await save(...args);
      void host.session.abort();
      return result;
    });
    const result = await callTools(fixture, host, [
      {
        name: "write",
        args: { path: "chapter.md", content: "已提交的正文", expectedContentHash: null },
      },
    ]);
    expect(resultText(result)).toContain("已保存");
    expect(result[0]?.isError).toBe(false);
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("已提交的正文");
  });

  it("keeps TXT read-only and rejects invalid pagination before asking for approval", async () => {
    // Verify that the operation keeps TXT read-only and rejects invalid pagination before asking for approval.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    let asked = false;
    const fixture = await createToolFixture(async () => {
      asked = true;
      return "allow_once";
    });
    fixtures.push(fixture);
    await writeFile(path.join(fixture.runtime.project.root, "manuscript", "note.txt"), "只读正文");
    const host = await fixture.host();
    expect(
      (await callTools(fixture, host, [{ name: "read", args: { path: "note.txt" } }]))[0]?.isError,
    ).toBe(false);
    for (const args of [
      { path: "note.txt", offset: -1 },
      { path: "note.txt", limit: 1.5 },
    ] as JsonObject[])
      expect((await callTools(fixture, host, [{ name: "read", args }]))[0]?.isError).toBe(true);
    expect(
      (
        await callTools(fixture, host, [
          {
            name: "write",
            args: { path: "note.txt", content: "不得修改", expectedContentHash: null },
          },
        ])
      )[0]?.isError,
    ).toBe(true);
    expect(asked).toBe(false);
    expect(
      await readFile(path.join(fixture.runtime.project.root, "manuscript", "note.txt"), "utf8"),
    ).toBe("只读正文");
  });

  it("rejects invalid UTF-8 manuscripts instead of forwarding replacement characters", async () => {
    // Verify that the operation rejects invalid UTF-8 manuscripts instead of forwarding replacement characters.
    const fixture = await setup();
    await writeFile(
      path.join(fixture.runtime.project.root, "manuscript", "broken.md"),
      Buffer.from([0xff, 0xfe, 0x41]),
    );
    const result = await callTools(fixture, await fixture.host(), [
      { name: "read", args: { path: "broken.md" } },
    ]);
    expect(resultText(result)).toContain("VALIDATION_ERROR");
    expect(result[0]?.isError).toBe(true);
  });

  it("sanitizes unexpected technical failures before they enter model tool results", async () => {
    // Verify that the operation sanitizes unexpected technical failures before they enter model tool results.
    const fixture = await setup();
    vi.spyOn(fixture.runtime.documents, "readReadableDocument").mockRejectedValue(
      new Error(`PRIVATE_CREDENTIAL ${fixture.root}`),
    );
    const result = resultText(
      await callTools(fixture, await fixture.host(), [
        { name: "read", args: { path: "chapter.md" } },
      ]),
    );
    expect(result).toContain("TOOL_EXECUTION_FAILED");
    expect(result).not.toContain("PRIVATE_CREDENTIAL");
    expect(result).not.toContain(fixture.root);
  });
});

async function setup() {
  const fixture = await createToolFixture(async () => "allow_until_exit");
  fixtures.push(fixture);
  return fixture;
}
