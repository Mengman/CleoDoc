import { describe, expect, it } from "vitest";

import { applyCdmNodeOperation } from "./operations.js";
import { parseCdmXml } from "./parser.js";
import { findCdmElementById, getCdmTextContent } from "./tree.js";

const SAMPLE_XML = `<document id="7k3m9qx2vc" version="1">
  <chapter id="b4r8t2w6yz" number="1">
    <h1 id="c5s9v3x7z0">第一章</h1>
    <p id="d6t0w4y8a1">第一段。</p>
    <p id="e7v1x5z9b2">第二段。</p>
  </chapter>
</document>`;

describe("CDM node operations", () => {
  it("inserts new nodes with generated IDs before and after a target node", () => {
    const base = parseCdmXml(SAMPLE_XML);
    const inserted = applyCdmNodeOperation(base, {
      operation: "insert_after",
      targetId: "d6t0w4y8a1",
      node: {
        type: "element",
        name: "p",
        attributes: {},
        children: [{ type: "text", value: "插入段。" }],
      },
    });

    expect(inserted.createdNodeIds).toHaveLength(1);
    const chapter = findCdmElementById(inserted.document, "b4r8t2w6yz")!;
    expect(
      chapter.children.filter((child) => child.type === "element").map(getCdmTextContent),
    ).toEqual(["第一章", "第一段。", "插入段。", "第二段。"]);
  });

  it("replaces node content while preserving its stable node ID", () => {
    const base = parseCdmXml(SAMPLE_XML);
    const replaced = applyCdmNodeOperation(base, {
      operation: "replace_content",
      targetId: "d6t0w4y8a1",
      children: [
        { type: "text", value: "修订后的" },
        {
          type: "element",
          name: "strong",
          attributes: {},
          children: [{ type: "text", value: "第一段" }],
        },
        { type: "text", value: "。" },
      ],
    });

    expect(replaced.affectedNodeIds).toEqual(["d6t0w4y8a1"]);
    expect(getCdmTextContent(findCdmElementById(replaced.document, "d6t0w4y8a1")!)).toBe(
      "修订后的第一段。",
    );
  });

  it("moves a node within the same parent and deletes a target node", () => {
    const base = parseCdmXml(SAMPLE_XML);
    const moved = applyCdmNodeOperation(base, {
      operation: "move_before",
      nodeId: "e7v1x5z9b2",
      targetId: "d6t0w4y8a1",
    });
    const chapterAfterMove = findCdmElementById(moved.document, "b4r8t2w6yz")!;
    expect(
      chapterAfterMove.children
        .filter((child) => child.type === "element")
        .map((child) => child.attributes.id),
    ).toEqual(["c5s9v3x7z0", "e7v1x5z9b2", "d6t0w4y8a1"]);

    const deleted = applyCdmNodeOperation(moved.document, {
      operation: "delete",
      targetId: "d6t0w4y8a1",
    });
    expect(findCdmElementById(deleted.document, "d6t0w4y8a1")).toBeUndefined();
  });

  it("rejects root edits, missing targets, and cross-parent moves", () => {
    const base = parseCdmXml(SAMPLE_XML);
    expect(() =>
      applyCdmNodeOperation(base, { operation: "delete", targetId: "7k3m9qx2vc" }),
    ).toThrow();
    expect(() =>
      applyCdmNodeOperation(base, { operation: "delete", targetId: "missing123" }),
    ).toThrow();
    expect(() =>
      applyCdmNodeOperation(base, {
        operation: "move_before",
        nodeId: "d6t0w4y8a1",
        targetId: "b4r8t2w6yz",
      }),
    ).toThrow();
  });
});
