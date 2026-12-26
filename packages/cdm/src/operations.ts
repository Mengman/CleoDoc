import { cdmDraftSchema } from "./draft-schema.js";
import { CdmError } from "./errors.js";
import { assignMissingNodeIds } from "./node-id.js";
import { walkCdmElements } from "./tree.js";
import type { CdmChild, CdmDocument, CdmElement, CdmSchemaProfile } from "./types.js";
import { assertValidCdm } from "./validation.js";

export type CdmNodeOperation =
  | { readonly operation: "insert_before"; readonly targetId: string; readonly node: CdmElement }
  | { readonly operation: "insert_after"; readonly targetId: string; readonly node: CdmElement }
  | {
      readonly operation: "replace_content";
      readonly targetId: string;
      readonly children: readonly CdmChild[];
    }
  | { readonly operation: "delete"; readonly targetId: string }
  | { readonly operation: "move_before"; readonly nodeId: string; readonly targetId: string }
  | { readonly operation: "move_after"; readonly nodeId: string; readonly targetId: string };

export interface CdmMutationResult {
  readonly document: CdmDocument;
  readonly affectedNodeIds: readonly string[];
  readonly createdNodeIds: readonly string[];
}

export function applyCdmNodeOperation(
  document: CdmDocument,
  edit: CdmNodeOperation,
  schema: CdmSchemaProfile = cdmDraftSchema,
): CdmMutationResult {
  // Apply one validated node-level operation and return a new schema-checked CDM tree.
  // 1. Verify the base document is valid before mutating any node.
  // 2. Execute the requested insert, replace, delete, or same-parent move operation.
  // 3. Assign missing node IDs to newly created nodes and validate the resulting tree.
  assertValidCdm(document, schema);
  const existingIds = collectNodeIds(document);
  const nextRoot = mutateRoot(document.root, edit);
  const withIds = assignMissingNodeIds({ root: nextRoot }, schema);
  assertValidCdm(withIds, schema);
  const nextIds = collectNodeIds(withIds);
  const createdNodeIds = [...nextIds].filter((id) => !existingIds.has(id));
  const affectedNodeIds =
    edit.operation === "insert_before" || edit.operation === "insert_after"
      ? createdNodeIds
      : edit.operation === "move_before" || edit.operation === "move_after"
        ? [edit.nodeId]
        : [edit.targetId];
  return { document: withIds, affectedNodeIds, createdNodeIds };
}

function mutateRoot(root: CdmElement, edit: CdmNodeOperation): CdmElement {
  // Dispatch one node-level mutation and verify target existence and v1 constraints.
  // 1. Reject mutations targeting the document root element.
  // 2. Apply insert, content replacement, delete, or same-parent move recursively.
  // 3. Throw a stable CDM error when the target or move pair cannot be resolved.
  switch (edit.operation) {
    case "insert_before":
    case "insert_after": {
      assertNonRootTarget(root, edit.targetId);
      const result = insertRelative(
        root,
        edit.targetId,
        edit.node,
        edit.operation === "insert_before",
      );
      if (!result.found) throw nodeNotFound(edit.targetId);
      return result.element;
    }
    case "replace_content": {
      assertNonRootTarget(root, edit.targetId);
      const result = replaceChildren(root, edit.targetId, edit.children);
      if (!result.found) throw nodeNotFound(edit.targetId);
      return result.element;
    }
    case "delete": {
      assertNonRootTarget(root, edit.targetId);
      const result = deleteTarget(root, edit.targetId);
      if (!result.found) throw nodeNotFound(edit.targetId);
      return result.element;
    }
    case "move_before":
    case "move_after": {
      assertNonRootTarget(root, edit.nodeId);
      assertNonRootTarget(root, edit.targetId);
      if (edit.nodeId === edit.targetId) {
        throw new CdmError("CDM_OPERATION_INVALID", "不能将节点移动到自身位置。");
      }
      const result = moveRelative(
        root,
        edit.nodeId,
        edit.targetId,
        edit.operation === "move_before",
      );
      if (!result.found) {
        throw new CdmError(
          "CDM_OPERATION_INVALID",
          "首版移动仅支持同一父节点下存在的源节点与目标节点。",
        );
      }
      return result.element;
    }
  }
}

function insertRelative(
  parent: CdmElement,
  targetId: string,
  node: CdmElement,
  before: boolean,
): { found: boolean; element: CdmElement } {
  // Insert a new element before or after the matching target node in the tree.
  const nextChildren: CdmChild[] = [];
  let found = false;
  for (const child of parent.children) {
    if (child.type === "element" && child.attributes.id === targetId) {
      found = true;
      if (before) nextChildren.push(node, child);
      else nextChildren.push(child, node);
      continue;
    }
    if (child.type === "element" && !found) {
      const nested = insertRelative(child, targetId, node, before);
      found = nested.found;
      nextChildren.push(nested.element);
      continue;
    }
    nextChildren.push(child);
  }
  return { found, element: found ? { ...parent, children: nextChildren } : parent };
}

function replaceChildren(
  parent: CdmElement,
  targetId: string,
  children: readonly CdmChild[],
): { found: boolean; element: CdmElement } {
  // Replace the inner children of the matching node while preserving its attributes and ID.
  const nextChildren: CdmChild[] = [];
  let found = false;
  for (const child of parent.children) {
    if (child.type === "element" && child.attributes.id === targetId) {
      found = true;
      nextChildren.push({ ...child, children });
      continue;
    }
    if (child.type === "element" && !found) {
      const nested = replaceChildren(child, targetId, children);
      found = nested.found;
      nextChildren.push(nested.element);
      continue;
    }
    nextChildren.push(child);
  }
  return { found, element: found ? { ...parent, children: nextChildren } : parent };
}

function deleteTarget(
  parent: CdmElement,
  targetId: string,
): { found: boolean; element: CdmElement } {
  // Remove the matching node and all of its descendants from the parent's children.
  const nextChildren: CdmChild[] = [];
  let found = false;
  for (const child of parent.children) {
    if (child.type === "element" && child.attributes.id === targetId) {
      found = true;
      continue;
    }
    if (child.type === "element" && !found) {
      const nested = deleteTarget(child, targetId);
      found = nested.found;
      nextChildren.push(nested.element);
      continue;
    }
    nextChildren.push(child);
  }
  return { found, element: found ? { ...parent, children: nextChildren } : parent };
}

function moveRelative(
  parent: CdmElement,
  nodeId: string,
  targetId: string,
  before: boolean,
): { found: boolean; element: CdmElement } {
  // Reorder two sibling nodes under the same parent without changing node IDs.
  // 1. Check whether both the moving node and target node belong to this parent.
  // 2. Remove the moving node and insert it before or after the target sibling.
  // 3. Otherwise recurse into child elements until a matching sibling pair is found.
  const sourceIndex = parent.children.findIndex(
    (child) => child.type === "element" && child.attributes.id === nodeId,
  );
  const targetIndex = parent.children.findIndex(
    (child) => child.type === "element" && child.attributes.id === targetId,
  );
  if (sourceIndex !== -1 && targetIndex !== -1) {
    const moving = parent.children[sourceIndex]!;
    const remaining = parent.children.filter((_, index) => index !== sourceIndex);
    const nextTargetIndex = remaining.findIndex(
      (child) => child.type === "element" && child.attributes.id === targetId,
    );
    const insertIndex = before ? nextTargetIndex : nextTargetIndex + 1;
    remaining.splice(insertIndex, 0, moving);
    return { found: true, element: { ...parent, children: remaining } };
  }
  let found = false;
  const nextChildren = parent.children.map((child) => {
    if (child.type !== "element" || found) return child;
    const nested = moveRelative(child, nodeId, targetId, before);
    found = nested.found;
    return nested.element;
  });
  return { found, element: found ? { ...parent, children: nextChildren } : parent };
}

function assertNonRootTarget(root: CdmElement, targetId: string): void {
  if (root.attributes.id === targetId) {
    throw new CdmError("CDM_OPERATION_INVALID", "不能直接对文档根节点执行节点级编辑操作。");
  }
}

function nodeNotFound(id: string): CdmError {
  return new CdmError("CDM_NODE_NOT_FOUND", `找不到指定节点：${id}`);
}

function collectNodeIds(document: CdmDocument): Set<string> {
  const ids = new Set<string>();
  for (const element of walkCdmElements(document)) {
    if (element.attributes.id !== undefined) ids.add(element.attributes.id);
  }
  return ids;
}
