import {
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  defineTool,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { AppError, type SavedDocument } from "@cleodoc/contracts";
import type { ApplicationApprovals, ToolAuthorizationExtension } from "./tool-authorization.js";
import { guardTool, type ProjectToolContext } from "./guard-tool.js";

const manuscriptPathSchema = Type.String({
  minLength: 1,
  description:
    "A manuscript-relative path such as chapter.md, or a project-relative manuscript/chapter.md. Absolute paths, traversal and symbolic links are not allowed.",
});

const contentHashSchema = Type.String({ pattern: "^[a-f0-9]{64}$" });

class FileAuthorization<Args extends { path: string }> implements ToolAuthorizationExtension<Args> {
  constructor(
    readonly args: Args,
    readonly authorizationMessageTemplate: string,
  ) {}
  getAuthKey(): string {
    return this.args.path;
  }
}

export function createFileTools(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Build the explicit manuscript tool allowlist.
  return [
    createList(runtime, approvals),
    createRead(runtime, approvals),
    createWrite(runtime, approvals),
    createEdit(runtime, approvals),
  ];
}

function createList(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Expose manuscript discovery through the project document service.
  // 1. Define the strict native discovery input.
  // 2. Delegate listing to the current project document service.
  // 3. Return relative paths and revision metadata with no approval prompt.
  return defineTool(
    guardTool(
      {
        name: "list_documents",
        label: "正文列表",
        description:
          "List readable manuscript Markdown/TXT paths and current content hashes without reading their full text into the conversation.",
        parameters: Type.Object({}, { additionalProperties: false }),
        requiresAuthorization: false,
        async execute() {
          const documents = await runtime.documents.listReadableDocuments();
          return {
            content: [{ type: "text", text: JSON.stringify(documents) }],
            details: documents,
          };
        },
      },
      runtime,
      approvals,
    ),
  );
}

function createRead(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Reuse native read truncation while routing every read through the manuscript business boundary.
  // 1. Validate pagination and canonicalize the project-relative manuscript path.
  // 2. Supply project document reads to native ReadOperations without default filesystem access.
  // 3. Return the current revision alongside native content for later conditional writes.
  const base = createReadToolDefinition(runtime.project.root);
  return defineTool(
    guardTool(
      {
        ...base,
        parameters: Type.Object(
          { ...base.parameters.properties, path: manuscriptPathSchema },
          { additionalProperties: false },
        ),
        description:
          "Read one UTF-8 manuscript .md or .txt file. Returns its contentHash for conditional writes. Paths are relative to manuscript/ or start with manuscript/. Supports native offset/limit truncation.",
        requiresAuthorization: false,
        async prepare(args) {
          // Validate business parameters and resolve the canonical manuscript target.
          if (
            [args.offset, args.limit].some(
              (value) => value !== undefined && (!Number.isInteger(value) || value < 1),
            )
          )
            throw new AppError("VALIDATION_ERROR", "读取起始行和行数必须为正整数。");
          return {
            ...args,
            path: (await runtime.documents.resolvePath(args.path, "read")).relativePath,
          };
        },
        async execute(id, args, signal, update, context) {
          // Capture the exact revision read by the native formatter in this call only.
          // 1. Use the validated project scope and explicit parameters.
          // 2. Run the selected native operation through its existing business service.
          // 3. Return native content or the stable application error.
          let revision: string | undefined;
          const native = createReadToolDefinition(runtime.project.root, {
            operations: {
              access: async () => {
                await runtime.documents.resolvePath(args.path, "read");
              },
              readFile: async () => {
                const document = await runtime.documents.readReadableDocument(args.path);
                revision = document.summary.contentHash;
                return Buffer.from(document.content, "utf8");
              },
            },
          });
          const result = await native.execute(id, args, signal, update, context);
          return {
            ...result,
            content: [
              { type: "text" as const, text: `文件：${args.path}\ncontentHash：${revision}` },
              ...result.content,
            ],
          };
        },
      },
      runtime,
      approvals,
    ),
  );
}

function createWrite(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Adapt native write to authorized, version-checked, atomic manuscript commits.
  // 1. Add an explicit expected revision, using null only for creating a new document.
  // 2. Delegate directory creation and file commits to DocumentService inside the operation.
  // 3. Report a completed commit truthfully even if native cancellation follows the write.
  const base = createWriteToolDefinition(runtime.project.root);
  return defineTool(
    guardTool(
      {
        ...base,
        parameters: Type.Object(
          {
            ...base.parameters.properties,
            path: manuscriptPathSchema,
            expectedContentHash: Type.Union([contentHashSchema, Type.Null()]),
          },
          { additionalProperties: false },
        ),
        description:
          "Create or completely rewrite one manuscript Markdown file. expectedContentHash must equal the revision returned by read; use null only when creating a new file. Requires user authorization. TXT, material files and internal state are not writable through this tool.",
        requiresAuthorization: true,
        createAuthorization: (args) => new FileAuthorization(args, "LLM 请求写入 {path}"),
        prepare: async (args) => ({
          ...args,
          path: (await runtime.documents.resolvePath(args.path, "write")).relativePath,
        }),
        async execute(id, args, signal, update, context) {
          // Keep the actual commit result when the native tool observes a later cancellation.
          let saved: SavedDocument | undefined;
          const native = createWriteToolDefinition(runtime.project.root, {
            operations: {
              mkdir: async () => undefined,
              writeFile: async (_path, content) => {
                saved = await runtime.documents.save(args.path, content, {
                  overwrite: true,
                  expectedContentHash: args.expectedContentHash,
                  signal,
                  origin: "agent",
                });
              },
            },
          });
          try {
            await native.execute(id, args, signal, update, context);
          } catch (error) {
            if (saved === undefined) throw error;
          }
          return savedResult(saved!);
        },
      },
      runtime,
      approvals,
    ),
  );
}

function createEdit(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  // Reuse pi's replacement and diff logic without bypassing document revision or save rules.
  // 1. Require a writable path, nonempty replacements and the read document's revision.
  // 2. Feed validated document content into native EditOperations and commit through project.
  // 3. Retain native diffs on success and preserve a truthful post-commit result on cancellation.
  const base = createEditToolDefinition(runtime.project.root);
  return defineTool(
    guardTool(
      {
        ...base,
        parameters: Type.Object(
          {
            ...base.parameters.properties,
            path: manuscriptPathSchema,
            expectedContentHash: contentHashSchema,
          },
          { additionalProperties: false },
        ),
        description:
          "Precisely edit one manuscript Markdown file with native pi replacements. Supply expectedContentHash from read. Each oldText must identify a unique non-overlapping region. Requires user authorization; TXT, materials and internal state remain protected.",
        requiresAuthorization: true,
        createAuthorization: (args) => new FileAuthorization(args, "LLM 请求修改 {path}"),
        async prepare(args) {
          // Validate business parameters and resolve the canonical manuscript target.
          if (args.edits.length === 0 || args.edits.some((edit) => edit.oldText.length === 0))
            throw new AppError("VALIDATION_ERROR", "精确修改需要非空的原文片段。");
          return {
            ...args,
            path: (await runtime.documents.resolvePath(args.path, "write")).relativePath,
          };
        },
        async execute(id, args, signal, update, context) {
          // Run native editing against the checked original and a conditional project commit.
          // 1. Read only the approved document and reject a changed source revision.
          // 2. Save through the same serialized atomic business operation as whole-file writes.
          // 3. Return the native diff or the known saved revision if cancellation followed commit.
          let saved: SavedDocument | undefined;
          const native = createEditToolDefinition(runtime.project.root, {
            operations: {
              access: async () => {
                await runtime.documents.resolvePath(args.path, "write");
              },
              readFile: async () => {
                const document = await runtime.documents.read(args.path);
                if (document.summary.contentHash !== args.expectedContentHash)
                  throw new AppError("DOCUMENT_CONFLICT", "文档已变化，请重新读取后再修改。");
                return Buffer.from(document.content, "utf8");
              },
              writeFile: async (_path, content) => {
                saved = await runtime.documents.save(args.path, content, {
                  overwrite: true,
                  expectedContentHash: args.expectedContentHash,
                  signal,
                  origin: "agent",
                });
              },
            },
          });
          try {
            const result = await native.execute(id, args, signal, update, context);
            return { ...savedResult(saved!), details: result.details };
          } catch (error) {
            if (saved !== undefined) return savedResult(saved);
            if (error instanceof AppError) throw error;
            if (signal?.aborted) throw new AppError("GENERATION_CANCELLED", "精确修改已取消。");
            throw new AppError(
              "VALIDATION_ERROR",
              "精确修改未完成，请重新读取并提供唯一且不重叠的原文片段。",
              { cause: error },
            );
          }
        },
      },
      runtime,
      approvals,
    ),
  );
}

function savedResult(saved: SavedDocument) {
  // Return the known committed file and revision in native tool content.
  return {
    content: [
      {
        type: "text" as const,
        text: `已保存：${saved.relativePath}\ncontentHash：${saved.contentHash}`,
      },
    ],
    details: undefined,
  };
}
