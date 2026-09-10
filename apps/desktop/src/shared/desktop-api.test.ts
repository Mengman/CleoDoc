import { describe, expect, it } from "vitest";

import {
  desktopProjectOperationResultSchema,
  desktopProjectStateSchema,
  desktopRuntimeInfoSchema,
  desktopLlmApiSettingsSchema,
  desktopConversationHistoryResultSchema,
  createDesktopConversationInputSchema,
  desktopConversationCreateResultSchema,
  desktopChatMessageEventSchema,
  desktopToolApprovalResultSchema,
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
  it("exposes only portable read-only manuscript data", () => {
    // Verify the complete renderer contract for listing and reading manuscript files.
    // 1. Accept a portable Markdown/TXT path and a flat plain-text response.
    // 2. Reject document wrappers and generated document identifiers.
    // 3. Reject absolute, traversing, or unsupported manuscript paths in responses.
    const relativePath = "manuscript/第一卷/第一章.md";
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
      }),
    ).toMatchObject({ outcome: "success", content: "# 第一章\n" });
    expect(
      manuscriptDocumentsChangedEventSchema.parse({
        outcome: "success",
        documents: [relativePath],
      }),
    ).toEqual({ outcome: "success", documents: [relativePath] });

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
  it("exposes material titles and read-only content without internal metadata", () => {
    // Verify the renderer can select a material by title and receive only safe reading content.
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
  it("accepts only the temporary DeepSeek catalog model", () => {
    // Verify the desktop boundary cannot select an undeclared model during the transition.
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
        modelName: "unknown-model",
      }),
    ).toThrow();
  });
});

describe("desktopLlmApiSettingsSchema", () => {
  it("exposes only API key status and length", () => {
    // Verify the settings response can size its mask without returning secret content.
    expect(
      desktopLlmApiSettingsSchema.parse({
        baseUrl: "https://api.deepseek.com",
        modelName: "deepseek-v4-flash",
        apiKeyConfigured: true,
        apiKeyLength: 32,
        secureStorageAvailable: true,
      }),
    ).toMatchObject({ apiKeyConfigured: true, apiKeyLength: 32 });
    expect(() =>
      desktopLlmApiSettingsSchema.parse({
        baseUrl: "https://api.deepseek.com",
        modelName: "deepseek-v4-flash",
        apiKeyConfigured: true,
        apiKeyLength: 32,
        apiKey: "sk-private",
        secureStorageAvailable: true,
      }),
    ).toThrow();
  });
});

describe("desktopConversationHistoryResultSchema", () => {
  it("accepts visible history fields and rejects internal message identifiers", () => {
    // Verify desktop history exposes reasoning but no session, model-call, or row identifiers.
    const message = {
      id: "9e564f20-70ec-4a3d-b820-54299948635d",
      role: "assistant" as const,
      content: "回答",
      reasoningContent: "思考过程",
      sequence: 8,
      createdAt: "2026-08-13T12:00:00.000Z",
    };
    expect(
      desktopConversationHistoryResultSchema.parse({
        outcome: "success",
        conversation: { id: "7e564f20-70ec-4a3d-b820-54299948635d", title: "章节讨论" },
        messages: [message],
      }),
    ).toMatchObject({ outcome: "success", messages: [message] });
    expect(() =>
      desktopConversationHistoryResultSchema.parse({
        outcome: "success",
        conversation: { id: "7e564f20-70ec-4a3d-b820-54299948635d", title: "章节讨论" },
        messages: [{ ...message, sessionId: "private-session" }],
      }),
    ).toThrow();
  });
});

describe("sendDesktopChatMessageInputSchema", () => {
  it("requires an existing conversation and request correlation identifier", () => {
    // Verify the current desktop boundary permits continuation but not conversation creation.
    expect(
      sendDesktopChatMessageInputSchema.parse({
        requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
        conversationId: "7e564f20-70ec-4a3d-b820-54299948635d",
        prompt: "继续对话",
      }),
    ).toMatchObject({ conversationId: "7e564f20-70ec-4a3d-b820-54299948635d" });
    expect(() =>
      sendDesktopChatMessageInputSchema.parse({
        requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
        prompt: "创建对话",
      }),
    ).toThrow();
  });
});

describe("createDesktopConversationInputSchema", () => {
  it("accepts a first message and returns only its renderer-safe conversation", () => {
    // Verify list submission cannot create a conversation with hidden project or database fields.
    expect(createDesktopConversationInputSchema.parse({ prompt: "开始讨论" })).toEqual({
      prompt: "开始讨论",
    });
    expect(
      desktopConversationCreateResultSchema.parse({
        outcome: "success",
        conversation: { id: "7e564f20-70ec-4a3d-b820-54299948635d", title: "开始讨论" },
      }),
    ).toEqual({
      outcome: "success",
      conversation: { id: "7e564f20-70ec-4a3d-b820-54299948635d", title: "开始讨论" },
    });
    expect(() => createDesktopConversationInputSchema.parse({ prompt: "  " })).toThrow();
  });
});

describe("sendDesktopChatMessageResultSchema", () => {
  it("returns exactly the persisted user and assistant messages for the completed turn", () => {
    // Verify a send result is incremental and cannot be confused with a history page.
    const identity = {
      conversation: { id: "7e564f20-70ec-4a3d-b820-54299948635d", title: "章节讨论" },
    };
    const messages = [
      {
        id: "8e564f20-70ec-4a3d-b820-54299948635d",
        role: "user",
        content: "继续写",
        sequence: 20,
        createdAt: "2026-08-13T12:00:00.000Z",
      },
      {
        id: "9e564f20-70ec-4a3d-b820-54299948635d",
        role: "assistant",
        content: "回答",
        reasoningContent: "思考",
        sequence: 21,
        createdAt: "2026-08-13T12:00:01.000Z",
      },
    ];

    expect(
      sendDesktopChatMessageResultSchema.parse({ outcome: "success", ...identity, messages }),
    ).toMatchObject({ outcome: "success", messages });
    expect(() =>
      sendDesktopChatMessageResultSchema.parse({
        outcome: "success",
        ...identity,
        messages: [...messages, messages[0]],
      }),
    ).toThrow();
  });
});

describe("desktopChatMessageEventSchema", () => {
  it("accepts correlated streaming and pending-approval events", () => {
    // Verify streaming IPC exposes only the state needed by the chat and authorization controls.
    const identity = {
      requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
      conversationId: "7e564f20-70ec-4a3d-b820-54299948635d",
    };
    expect(
      desktopChatMessageEventSchema.parse({
        type: "reasoning-delta",
        ...identity,
        text: "分析",
      }),
    ).toMatchObject({ type: "reasoning-delta", text: "分析" });
    expect(
      desktopChatMessageEventSchema.parse({ type: "reasoning-complete", ...identity }),
    ).toMatchObject({ type: "reasoning-complete" });
    expect(
      desktopChatMessageEventSchema.parse({
        type: "tool-approval-requested",
        ...identity,
        approvalLabel: "文件写入",
      }),
    ).toMatchObject({ type: "tool-approval-requested", approvalLabel: "文件写入" });
    expect(() =>
      desktopChatMessageEventSchema.parse({ type: "tool-call", ...identity, name: "secret" }),
    ).toThrow();
  });
});

describe("resolveDesktopToolApprovalInputSchema", () => {
  it("accepts only a correlated approval choice", () => {
    // Verify the renderer can settle only one request and cannot include Tool input or project state.
    expect(
      resolveDesktopToolApprovalInputSchema.parse({
        requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
        conversationId: "7e564f20-70ec-4a3d-b820-54299948635d",
        choice: "allow_once",
      }),
    ).toMatchObject({ choice: "allow_once" });
    expect(desktopToolApprovalResultSchema.parse({ outcome: "success" })).toEqual({
      outcome: "success",
    });
    expect(() =>
      resolveDesktopToolApprovalInputSchema.parse({
        requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
        conversationId: "7e564f20-70ec-4a3d-b820-54299948635d",
        choice: "allow_forever",
      }),
    ).toThrow();
  });
});

describe("material import progress contracts", () => {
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
