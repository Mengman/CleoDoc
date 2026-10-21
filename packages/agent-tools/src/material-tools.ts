import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import type { ApplicationApprovals } from "./tool-authorization.js";
import { guardTool, type ProjectToolContext } from "./guard-tool.js";

export function createMaterialTools(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Define read-only project material entry points without implementing a second material service.
  // 1. Expose bounded material listing and hybrid RAG through existing project use cases.
  // 2. Read explicit titles and chunk references within the runtime's fixed project identity.
  // 3. Mark all query operations low-risk and send them through the same native execution guard.
  const title = Type.String({ minLength: 1 });
  const list = guardTool(
    {
      name: "list_materials",
      label: "资料列表",
      description:
        "List material titles, languages and index readiness in this project, with pagination.",
      parameters: Type.Object(
        {
          page: Type.Optional(Type.Integer({ minimum: 1 })),
          pageSize: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        },
        { additionalProperties: false },
      ),
      requiresAuthorization: false,
      async execute(_id, args) {
        // Run the native tool against the selected project use case.
        return result(
          await runtime.materials.listMaterials({
            ...args,
            projectId: runtime.project.manifest.id,
          }),
        );
      },
    },
    runtime,
    approvals,
  );
  const search = guardTool(
    {
      name: "search_materials",
      label: "资料检索",
      description:
        "Query this project's local hybrid RAG. Optionally restrict to one material title. Returns bounded evidence and chunk IDs, not all project contents.",
      parameters: Type.Object(
        {
          query: Type.String({ minLength: 1 }),
          title: Type.Optional(title),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
        },
        { additionalProperties: false },
      ),
      requiresAuthorization: false,
      async execute(_id, args) {
        // Run the native tool against the selected project use case.
        return result(
          await runtime.materials.searchMaterials({
            ...args,
            projectId: runtime.project.manifest.id,
          }),
        );
      },
    },
    runtime,
    approvals,
  );
  const context = guardTool(
    {
      name: "read_material_context",
      label: "资料片段",
      description:
        "Read a retrieved chunk and up to three neighbors on each side from the named material in this project.",
      parameters: Type.Object(
        {
          title,
          chunkId: Type.String({ minLength: 1 }),
          before: Type.Optional(Type.Integer({ minimum: 0, maximum: 3 })),
          after: Type.Optional(Type.Integer({ minimum: 0, maximum: 3 })),
        },
        { additionalProperties: false },
      ),
      requiresAuthorization: false,
      async execute(_id, args) {
        // Run the native tool against the selected project use case.
        return result(
          await runtime.materials.readMaterialContext({
            ...args,
            projectId: runtime.project.manifest.id,
          }),
        );
      },
    },
    runtime,
    approvals,
  );
  return [defineTool(list), defineTool(search), defineTool(context)];
}

function result(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], details: value };
}
