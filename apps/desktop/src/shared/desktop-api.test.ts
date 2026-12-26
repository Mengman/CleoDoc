import { describe, expect, it } from "vitest";

import {
  desktopProjectOperationResultSchema,
  desktopProjectStateSchema,
  desktopRuntimeInfoSchema,
  desktopLlmApiSettingsSchema,
  desktopSessionHistoryResultSchema,
  desktopProjectChatInputSchema,
  desktopChatMessageEventSchema,
  desktopSessionActionResultSchema,
  manuscriptListResultSchema,
  manuscriptDocumentsChangedEventSchema,
  manuscriptPathSchema,
  manuscriptReadResultSchema,
  materialListResultSchema,
  materialImportResultSchema,
  materialDeleteResultSchema,
  materialRenameResultSchema,
  materialReadResultSchema,
  materialImportHistoryResultSchema,
  materialImportProgressEventSchema,
  cleanupMaterialImportInputSchema,
  cleanupMaterialImportResultSchema,
  documentChangedEventSchema,
  projectActivityEventSchema,
  renameDesktopMaterialInputSchema,
  resolveDesktopToolApprovalInputSchema,
  saveDesktopLlmApiSettingsInputSchema,
  sendDesktopChatMessageInputSchema,
  sendDesktopChatMessageResultSchema,
  showWindowMenuInputSchema,
} from "./desktop-api.js";

describe("desktopRuntimeInfoSchema", () => {
  // Verify the runtime information allowed to cross the desktop IPC boundary.
  // 1. Accept the intended public Electron and platform fields.
  // 2. Reject additional fields that could expose private desktop state.
  it("accepts the public desktop runtime projection", () => {
    // Verify the exact public runtime projection accepted by the schema.
    expect(
      desktopRuntimeInfoSchema.parse({
        appVersion: "0.1.0",
        electronVersion: "43.1.0",
        nodeVersion: "24.18.1",
        platform: "win32",
      }),
    ).toEqual({
      appVersion: "0.1.0",
      electronVersion: "43.1.0",
      nodeVersion: "24.18.1",
      platform: "win32",
    });
  });

  it("rejects unexpected IPC fields", () => {
    // Verify that strict parsing rejects an accidental project-path disclosure.
    expect(() =>
      desktopRuntimeInfoSchema.parse({
        appVersion: "0.1.0",
        electronVersion: "43.1.0",
        nodeVersion: "24.18.1",
        platform: "win32",
        projectRoot: "D:/private-project",
      }),
    ).toThrow();
  });
});

describe("desktopProjectStateSchema", () => {
  // Verify project-state and operation-error contracts exposed to the renderer.
  // 1. Accept the safe project summary while rejecting private project fields.
  // 2. Reject error payloads that contain stack traces or internal details.
  it("accepts only the public project summary", () => {
    // Verify that an open state accepts only the documented project summary fields.
    const state = desktopProjectStateSchema.parse({
      status: "open",
      project: {
        id: "9e564f20-70ec-4a3d-b820-54299948635d",
        name: "灯塔失语者",
        folderName: "lighthouse-novel.cleo",
        language: "zh-CN",
        documentCount: 12,
        database: "ok",
      },
    });

    expect(state.status).toBe("open");
    if (state.status !== "open") throw new Error("expected an open project state");
    expect(() => {
      return desktopProjectStateSchema.parse({
        ...state,
        project: { ...state.project, root: "D:/private-project" },
      });
    }).toThrow();
  });

  it("rejects error payloads containing internal details", () => {
    // Verify that the public error contract excludes stack traces and other extra fields.
    expect(() =>
      desktopProjectOperationResultSchema.parse({
        outcome: "error",
        state: { status: "closed" },
        error: {
          code: "PROJECT_NOT_FOUND",
          message: "项目不存在。",
          stack: "internal stack",
        },
      }),
    ).toThrow();
  });
});

describe("desktop manuscript document schemas", () => {
  // Keep manuscript IPC restricted to portable read-only document views.
  // 1. Accept paths and content needed by the document workspace.
  // 2. Preserve Unicode names and validate manuscript events.
  // 3. Refuse absolute paths, traversal and unexpected private fields.
  it("exposes only portable read-only manuscript data", () => {
    // Verify the complete renderer contract for listing and reading manuscript files.
    // 1. Accept a portable Markdown/TXT path and a flat plain-text response.
    // 2. Reject document wrappers and generated document identifiers.
    // 3. Reject absolute, traversing, or unsupported manuscript paths in responses.
    const relativePath = "manuscript/第一卷/第一章.md";
    const projectId = "6e564f20-70ec-4a3d-b820-54299948635d";
    const revision = "a".repeat(64);
    expect(
      manuscriptListResultSchema.parse({
        outcome: "success",
        documents: [relativePath],
      }),
    ).toMatchObject({ outcome: "success", documents: [relativePath] });
    expect(
      manuscriptReadResultSchema.parse({
        outcome: "success",
        relativePath,
        content: "# 第一章\n",
        revision,
      }),
    ).toMatchObject({ outcome: "success", content: "# 第一章\n", revision });
    expect(
      manuscriptDocumentsChangedEventSchema.parse({
        outcome: "success",
        projectId,
        documents: [relativePath],
      }),
    ).toEqual({ outcome: "success", projectId, documents: [relativePath] });
    expect(
      documentChangedEventSchema.parse({
        projectId,
        relativePath,
        revision,
        origin: "agent",
      }),
    ).toEqual({ projectId, relativePath, revision, origin: "agent" });
    expect(
      projectActivityEventSchema.parse({
        projectId,
        activeChatCount: 1,
        pendingApprovalCount: 0,
        materialImporting: false,
      }),
    ).toEqual({
      projectId,
      activeChatCount: 1,
      pendingApprovalCount: 0,
      materialImporting: false,
    });

    expect(() =>
      manuscriptListResultSchema.parse({
        outcome: "success",
        documents: [{ relativePath, id: "doc_0123456789abcdef" }],
      }),
    ).toThrow();
    expect(() => manuscriptPathSchema.parse("doc_0123456789abcdef")).toThrow();
    for (const relativePath of [
      "D:/private/第一章.md",
      "manuscript/../第一章.md",
      "manuscript/第一章.json",
    ]) {
      expect(() =>
        manuscriptListResultSchema.parse({
          outcome: "success",
          documents: [relativePath],
        }),
      ).toThrow();
    }
  });
});

describe("desktop material list schema", () => {
  // Keep material transport focused on titles and explicit readable content.
  // 1. Accept the renderer's list and read projections.
  // 2. Validate rename and deletion results.
  // 3. Refuse internal source, project and indexing fields.
  it("exposes material titles and read-only content without internal metadata", () => {
    // Verify the renderer can select a material by title and receive only safe reading content.
    // 1. Parse list, content and explicit rename/removal projections.
    // 2. Preserve the user-visible material identity and readable text.
    // 3. Reject storage paths, project IDs and internal indexing metadata.
    expect(
      materialListResultSchema.parse({
        outcome: "success",
        materials: ["人物名册", "港口资料"],
      }),
    ).toEqual({ outcome: "success", materials: ["人物名册", "港口资料"] });
    expect(() =>
      materialListResultSchema.parse({
        outcome: "success",
        materials: [{ title: "人物名册", relativePath: "materials/private.json" }],
      }),
    ).toThrow();
    expect(
      materialReadResultSchema.parse({
        outcome: "success",
        title: "人物名册",
        content: "林默\n港口守夜人",
      }),
    ).toEqual({ outcome: "success", title: "人物名册", content: "林默\n港口守夜人" });
    expect(() =>
      materialReadResultSchema.parse({
        outcome: "success",
        title: "人物名册",
        content: "林默",
        relativePath: "materials/private.txt",
      }),
    ).toThrow();
    expect(
      materialImportResultSchema.parse({
        outcome: "success",
        material: { title: "港口资料", inputEncoding: "gb18030", created: true },
      }),
    ).toMatchObject({ outcome: "success", material: { title: "港口资料" } });
    expect(() =>
      materialImportResultSchema.parse({
        outcome: "success",
        material: { title: "港口资料", inputEncoding: "unknown", created: true },
      }),
    ).toThrow();
    expect(
      renameDesktopMaterialInputSchema.parse({ title: "人物名册", newTitle: "灯塔人物名册" }),
    ).toEqual({ title: "人物名册", newTitle: "灯塔人物名册" });
    expect(materialRenameResultSchema.parse({ outcome: "success", title: "灯塔人物名册" })).toEqual(
      { outcome: "success", title: "灯塔人物名册" },
    );
    expect(() =>
      materialRenameResultSchema.parse({
        outcome: "success",
        title: "灯塔人物名册",
        materialId: "private",
      }),
    ).toThrow();
    expect(materialDeleteResultSchema.parse({ outcome: "cancelled" })).toEqual({
      outcome: "cancelled",
    });
    expect(materialDeleteResultSchema.parse({ outcome: "success", title: "人物名册" })).toEqual({
      outcome: "success",
      title: "人物名册",
    });
  });
});

describe("showWindowMenuInputSchema", () => {
  // Verify that native menu requests accept only known menus and bounded coordinates.
  it("accepts a bounded menu request", () => {
    expect(showWindowMenuInputSchema.parse({ menuId: "view", x: 144, y: 40 })).toEqual({
      menuId: "view",
      x: 144,
      y: 40,
    });
  });

  it("rejects unknown menus and unbounded coordinates", () => {
    expect(() => showWindowMenuInputSchema.parse({ menuId: "developer", x: -1, y: 40 })).toThrow();
  });
});

describe("saveDesktopLlmApiSettingsInputSchema", () => {
  // Validate an explicit endpoint, model identifier and optional new credential.
  it("accepts an explicit model identifier and rejects an empty selection", () => {
    // Catalog availability is checked by the settings use case, while IPC validates the input shape.
    expect(
      saveDesktopLlmApiSettingsInputSchema.parse({
        baseUrl: "https://api.deepseek.com/v1",
        modelName: "deepseek-v4-flash",
        apiKey: "sk-private",
      }),
    ).toMatchObject({ modelName: "deepseek-v4-flash" });
    expect(() =>
      saveDesktopLlmApiSettingsInputSchema.parse({
        baseUrl: "https://api.deepseek.com/v1",
        modelName: "  ",
      }),
    ).toThrow();
  });
});

describe("desktopLlmApiSettingsSchema", () => {
  // Expose only the configured catalog and credential status to settings UI.
  // 1. Accept endpoint, model and secret-length metadata.
  // 2. Keep the actual API key outside the response contract.
  it("exposes only API key status and length", () => {
    // Verify the settings response can size its mask without returning secret content.
    // 1. Parse safe model catalog and key-status metadata.
    // 2. Reject a response containing the actual secret.
    expect(
      desktopLlmApiSettingsSchema.parse({
        baseUrl: "https://api.deepseek.com",
        modelName: "deepseek-v4-flash",
        models: [{ id: "deepseek-v4-flash", displayName: "DeepSeek" }],
        apiKeyConfigured: true,
        apiKeyLength: 32,
        secureStorageAvailable: true,
      }),
    ).toMatchObject({ apiKeyConfigured: true, apiKeyLength: 32 });
    expect(() =>
      desktopLlmApiSettingsSchema.parse({
        baseUrl: "https://api.deepseek.com",
        modelName: "deepseek-v4-flash",
        models: [{ id: "deepseek-v4-flash", displayName: "DeepSeek" }],
        apiKeyConfigured: true,
        apiKeyLength: 32,
        apiKey: "sk-private",
        secureStorageAvailable: true,
      }),
    ).toThrow();
  });
});

describe("native desktop session contracts", () => {
  // Preserve native identity and full history while keeping IPC strictly project-scoped.
  // 1. Accept native short entry IDs, tool evidence and histories longer than twenty messages.
  // 2. Require explicit project, session and request identities for streamed operations.
  // 3. Distinguish command correlation from approval identity and reject legacy fields.
  const projectId = "6e564f20-70ec-4a3d-b820-54299948635d";
  const sessionId = "7e564f20-70ec-4a3d-b820-54299948635d";
  const requestId = "8e564f20-70ec-4a3d-b820-54299948635d";
  const scope = { projectId, sessionId, requestId };
  it("accepts complete native history and rejects private transport extras", () => {
    // A native entry ID is not a UUID and a complete branch is not limited to twenty rows.
    const entries = Array.from({ length: 25 }, (_, index) => ({
      type: "message",
      id: `entry${index}`,
      parentId: null,
      role: "assistant",
      text: "正文",
      reasoning: "思考",
      createdAt: "2026-10-21T00:00:00.000Z",
    }));
    expect(desktopSessionHistoryResultSchema.parse({ outcome: "success", entries })).toMatchObject({
      entries,
    });
    expect(() =>
      desktopSessionHistoryResultSchema.parse({
        outcome: "success",
        entries,
        databasePath: "private",
      }),
    ).toThrow();
  });
  it("requires project scope before creating or continuing a session", () => {
    // Require project identity for a native session command and retain cancellation status.
    expect(desktopProjectChatInputSchema.parse({ projectId })).toEqual({ projectId });
    expect(sendDesktopChatMessageInputSchema.parse({ ...scope, prompt: "继续" })).toMatchObject(
      scope,
    );
    expect(() =>
      sendDesktopChatMessageInputSchema.parse({ sessionId, requestId, prompt: "缺少项目" }),
    ).toThrow();
    expect(
      sendDesktopChatMessageResultSchema.parse({
        outcome: "success",
        sessionId,
        status: "cancelled",
        text: "部分正文",
      }),
    ).toMatchObject({ status: "cancelled" });
  });
  it("keeps command and approval identities separate with a complete operation message", () => {
    // An approval response must identify its exact project, session and unique tool request.
    // 1. Parse a fully scoped operation message and independent approval ID.
    // 2. Accept only a matching decision contract.
    // 3. Reject the old command-ID-only approval shape.
    const approvalId = "9e564f20-70ec-4a3d-b820-54299948635d";
    expect(
      desktopChatMessageEventSchema.parse({
        ...scope,
        type: "tool-approval-requested",
        approvalId,
        toolCallId: "call-1",
        toolName: "write",
        message: 'LLM 请求修改 "manuscript/chapter.md"',
      }),
    ).toMatchObject({ approvalId, requestId });
    expect(
      resolveDesktopToolApprovalInputSchema.parse({
        projectId,
        sessionId,
        approvalId,
        choice: "allow_until_exit",
      }),
    ).toMatchObject({ approvalId });
    expect(() =>
      resolveDesktopToolApprovalInputSchema.parse({
        projectId,
        sessionId,
        requestId,
        choice: "allow_once",
      }),
    ).toThrow();
    expect(desktopSessionActionResultSchema.parse({ outcome: "success" })).toEqual({
      outcome: "success",
    });
  });
});

describe("material import progress contracts", () => {
  // Preserve complete material-task snapshots and safe cleanup controls.
  // 1. Define deterministic finished and failed import facts.
  // 2. Accept whole-history snapshots and explicit cleanup results.
  // 3. Reject fabricated stages, states and private transport fields.
  const finishedRow = {
    taskId: "6e564f20-70ec-4a3d-b820-54299948635d",
    fileName: "民国铁路资料.md",
    sourceId: null,
    stage: null,
    status: "succeeded",
    requiresCleanup: false,
    error: null,
    startedAt: "2026-03-08T09:12:31.000Z",
    finishedAt: "2026-03-08T09:12:36.000Z",
  };
  const snapshot = {
    kind: "material-import",
    projectId: "9e564f20-70ec-4a3d-b820-54299948635d",
    tasks: [finishedRow],
  };

  it("accepts one whole-history snapshot for a late-mounted panel", () => {
    // Verify a snapshot alone can rebuild the visible import history after a stage was already sent.
    const parsed = materialImportProgressEventSchema.parse(snapshot);
    expect(parsed.kind).toBe("material-import");
    expect(parsed.tasks[0]?.status).toBe("succeeded");
    expect(
      materialImportHistoryResultSchema.parse({ outcome: "success", tasks: [finishedRow] }),
    ).toMatchObject({ outcome: "success" });
    expect(
      cleanupMaterialImportResultSchema.parse({
        outcome: "success",
        taskId: "6e564f20-70ec-4a3d-b820-54299948635d",
      }),
    ).toMatchObject({ outcome: "success", taskId: "6e564f20-70ec-4a3d-b820-54299948635d" });
  });

  it("reports a failed import with a safe reason and an optional cleanup offer", () => {
    // Verify the cleanup offer is only describable together with a stored material and a safe error.
    // 1. Describe a failed embedding task with committed material facts.
    // 2. Keep its retry and cleanup information in the public snapshot.
    // 3. Verify the failure projection contains the expected stable state.
    const parsed = materialImportProgressEventSchema.parse({
      ...snapshot,
      tasks: [
        {
          ...finishedRow,
          stage: "embed",
          status: "failed",
          sourceId: "5e564f20-70ec-4a3d-b820-54299948635d",
          requiresCleanup: true,
          error: {
            code: "EMBEDDING_MODEL_NOT_FOUND",
            message: "Embedding 模型不可用。",
          },
          finishedAt: null,
        },
      ],
    });
    expect(parsed.tasks[0]).toMatchObject({
      status: "failed",
      requiresCleanup: true,
      sourceId: "5e564f20-70ec-4a3d-b820-54299948635d",
    });
    expect(() =>
      materialImportProgressEventSchema.parse({
        ...snapshot,
        tasks: [
          {
            ...finishedRow,
            status: "failed",
            requiresCleanup: true,
            error: { code: "E", message: "失败", stack: "at secret" },
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects invented stages, states, and unexpected IPC fields", () => {
    // Verify a compromised sender cannot widen the import contract toward arbitrary desktop state.
    expect(() =>
      materialImportProgressEventSchema.parse({
        ...snapshot,
        tasks: [{ ...finishedRow, stage: "vectorize" }],
      }),
    ).toThrow();
    expect(() =>
      materialImportProgressEventSchema.parse({
        ...snapshot,
        tasks: [{ ...finishedRow, status: "paused" }],
      }),
    ).toThrow();
    expect(() =>
      materialImportProgressEventSchema.parse({
        ...snapshot,
        tasks: [{ ...finishedRow, projectRoot: "D:/private-project" }],
      }),
    ).toThrow();
    expect(() => materialImportProgressEventSchema.parse({ ...snapshot, kind: "chat" })).toThrow();
    expect(() => cleanupMaterialImportInputSchema.parse({ taskId: "not-a-uuid" })).toThrow();
  });
});
