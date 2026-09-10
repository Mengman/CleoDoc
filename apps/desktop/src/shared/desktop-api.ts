import { z } from "zod";

export const desktopChannels = {
  getRuntimeInfo: "desktop:get-runtime-info",
  getThemeBootstrap: "desktop:get-theme-bootstrap",
  getThemeSettings: "desktop:get-theme-settings",
  saveThemeSettings: "desktop:save-theme-settings",
  themeChanged: "desktop:theme-changed",
  showWindowMenu: "desktop:show-window-menu",
  getProjectState: "desktop:get-project-state",
  chooseAndOpenProject: "desktop:choose-and-open-project",
  chooseAndCreateProject: "desktop:choose-and-create-project",
  closeProject: "desktop:close-project",
  projectStateChanged: "desktop:project-state-changed",
  listManuscriptDocuments: "desktop:list-manuscript-documents",
  manuscriptDocumentsChanged: "desktop:manuscript-documents-changed",
  listMaterials: "desktop:list-materials",
  readMaterial: "desktop:read-material",
  chooseAndImportMaterial: "desktop:choose-and-import-material",
  getMaterialImportHistory: "desktop:get-material-import-history",
  cleanupMaterialImport: "desktop:cleanup-material-import",
  materialImportProgress: "desktop:material-import-progress",
  renameMaterial: "desktop:rename-material",
  deleteMaterial: "desktop:delete-material",
  readManuscriptDocument: "desktop:read-manuscript-document",
  getLlmApiSettings: "desktop:get-llm-api-settings",
  saveLlmApiSettings: "desktop:save-llm-api-settings",
  listConversations: "desktop:list-conversations",
  createConversation: "desktop:create-conversation",
  getConversationHistory: "desktop:get-conversation-history",
  sendChatMessage: "desktop:send-chat-message",
  resolveToolApproval: "desktop:resolve-tool-approval",
  chatMessageEvent: "desktop:chat-message-event",
} as const;

export const windowMenuIdSchema = z.enum(["file", "edit", "view", "appearance", "window"]);

export const showWindowMenuInputSchema = z
  .object({
    menuId: windowMenuIdSchema,
    x: z.number().int().min(0).max(10_000),
    y: z.number().int().min(0).max(10_000),
  })
  .strict();

export const desktopRuntimeInfoSchema = z
  .object({
    appVersion: z.string().min(1),
    electronVersion: z.string().min(1),
    nodeVersion: z.string().min(1),
    platform: z.string().min(1),
  })
  .strict();

export const desktopThemeSchema = z.enum(["light", "dark"]);
export const desktopThemePreferenceSchema = z.enum(["light", "dark", "system"]);

export const desktopThemeBootstrapSchema = z.object({ theme: desktopThemeSchema }).strict();

export const desktopThemeChangedEventSchema = desktopThemeBootstrapSchema;

export const desktopThemeSettingsSchema = z
  .object({ preference: desktopThemePreferenceSchema, theme: desktopThemeSchema })
  .strict();

export const desktopProjectSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1),
    folderName: z.string().trim().min(1),
    language: z.string().trim().min(1),
    documentCount: z.number().int().nonnegative(),
    database: z.literal("ok"),
  })
  .strict();

export const desktopProjectStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("closed") }).strict(),
  z
    .object({
      status: z.literal("open"),
      project: desktopProjectSummarySchema,
    })
    .strict(),
]);

export const desktopOperationErrorSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

export const desktopThemeSettingsResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), settings: desktopThemeSettingsSchema }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopProjectOperationResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      state: desktopProjectStateSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.literal("cancelled"),
      state: desktopProjectStateSchema,
    })
    .strict(),
  z
    .object({
      outcome: z.literal("error"),
      state: desktopProjectStateSchema,
      error: desktopOperationErrorSchema,
    })
    .strict(),
]);

export const manuscriptPathSchema = z
  .string()
  .regex(/^manuscript\/(?:[^/\\]+\/)*[^/\\]+\.(?:md|txt)$/i)
  .refine((value) => !value.split("/").some((segment) => segment === "." || segment === ".."));

export const manuscriptListResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      documents: z.array(manuscriptPathSchema),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const manuscriptDocumentsChangedEventSchema = manuscriptListResultSchema;

export const manuscriptReadResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      relativePath: manuscriptPathSchema,
      content: z.string(),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const materialListResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      materials: z.array(z.string().trim().min(1)),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const materialTitleSchema = z.string().trim().min(1).max(200);

export const materialReadResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      title: materialTitleSchema,
      content: z.string(),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const materialImportResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      material: z
        .object({
          title: materialTitleSchema,
          inputEncoding: z.enum(["utf-8", "gb2312", "gbk", "gb18030"]),
          created: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  z.object({ outcome: z.literal("cancelled") }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const renameDesktopMaterialInputSchema = z
  .object({
    title: materialTitleSchema,
    newTitle: materialTitleSchema,
  })
  .strict();

export const materialRenameResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), title: materialTitleSchema }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const materialDeleteResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), title: materialTitleSchema }).strict(),
  z.object({ outcome: z.literal("cancelled") }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

/** Stage name shown by the import history row; carries no counters because the panel shows state only. */
export const materialImportTaskStageSchema = z.enum(["sync", "extract", "chunk", "embed"]);
export const materialImportTaskStatusSchema = z.enum(["running", "succeeded", "failed", "cleaned"]);

export const materialImportTaskSchema = z
  .object({
    taskId: z.uuid(),
    fileName: z.string().trim().min(1).max(260),
    sourceId: z.string().trim().min(1).max(200).nullable(),
    stage: materialImportTaskStageSchema.nullable(),
    status: materialImportTaskStatusSchema,
    requiresCleanup: z.boolean(),
    error: desktopOperationErrorSchema.nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
  })
  .strict();

export const materialImportHistoryResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      tasks: z.array(materialImportTaskSchema).max(50),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

/** Whole-history snapshot so a late-mounted panel or a window reload cannot miss a stage. */
export const materialImportProgressEventSchema = z
  .object({
    kind: z.literal("material-import"),
    projectId: z.string().trim().min(1).max(200),
    tasks: z.array(materialImportTaskSchema).max(50),
  })
  .strict();

export const cleanupMaterialImportInputSchema = z.object({ taskId: z.uuid() }).strict();

export const cleanupMaterialImportResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), taskId: z.uuid() }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopLlmApiSettingsSchema = z
  .object({
    baseUrl: z.url(),
    modelName: z.literal("deepseek-v4-flash"),
    apiKeyConfigured: z.boolean(),
    apiKeyLength: z.number().int().positive().max(4_096).nullable(),
    secureStorageAvailable: z.boolean(),
  })
  .strict();

export const saveDesktopLlmApiSettingsInputSchema = z
  .object({
    baseUrl: z.url(),
    modelName: z.literal("deepseek-v4-flash"),
    apiKey: z.string().trim().min(1).optional(),
  })
  .strict();

export const desktopLlmApiSettingsResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), settings: desktopLlmApiSettingsSchema }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopConversationItemSchema = z
  .object({
    id: z.uuid(),
    title: z.string().nullable(),
  })
  .strict();

export const desktopConversationMessageSchema = z
  .object({
    id: z.uuid(),
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    reasoningContent: z.string().optional(),
    sequence: z.number().int().nonnegative(),
    createdAt: z.iso.datetime(),
  })
  .strict();

const desktopUserMessageSchema = desktopConversationMessageSchema.extend({
  role: z.literal("user"),
});

const desktopAssistantMessageSchema = desktopConversationMessageSchema.extend({
  role: z.literal("assistant"),
});

export const getDesktopConversationHistoryInputSchema = z
  .object({ conversationId: z.uuid() })
  .strict();

export const createDesktopConversationInputSchema = z
  .object({ prompt: z.string().trim().min(1).max(100_000) })
  .strict();

export const sendDesktopChatMessageInputSchema = z
  .object({
    requestId: z.uuid(),
    conversationId: z.uuid(),
    prompt: z.string().trim().min(1).max(100_000),
  })
  .strict();

export const desktopToolApprovalChoiceSchema = z.enum(["reject", "allow_once", "allow_until_exit"]);

export const resolveDesktopToolApprovalInputSchema = z
  .object({
    requestId: z.uuid(),
    conversationId: z.uuid(),
    choice: desktopToolApprovalChoiceSchema,
  })
  .strict();

export const desktopChatMessageEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("reasoning-delta"),
      requestId: z.uuid(),
      conversationId: z.uuid(),
      text: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("reasoning-complete"),
      requestId: z.uuid(),
      conversationId: z.uuid(),
    })
    .strict(),
  z
    .object({
      type: z.literal("content-delta"),
      requestId: z.uuid(),
      conversationId: z.uuid(),
      text: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("tool-approval-requested"),
      requestId: z.uuid(),
      conversationId: z.uuid(),
      approvalLabel: z.string().trim().min(1).max(100),
    })
    .strict(),
]);

export const desktopConversationListResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      conversations: z.array(desktopConversationItemSchema),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopConversationHistoryResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      conversation: desktopConversationItemSchema,
      messages: z.array(desktopConversationMessageSchema).max(20),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopConversationCreateResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), conversation: desktopConversationItemSchema }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const sendDesktopChatMessageResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      conversation: desktopConversationItemSchema,
      messages: z.tuple([desktopUserMessageSchema, desktopAssistantMessageSchema]),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopToolApprovalResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success") }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export type DesktopRuntimeInfo = z.infer<typeof desktopRuntimeInfoSchema>;
export type DesktopTheme = z.infer<typeof desktopThemeSchema>;
export type DesktopThemePreference = z.infer<typeof desktopThemePreferenceSchema>;
export type DesktopThemeBootstrap = z.infer<typeof desktopThemeBootstrapSchema>;
export type DesktopThemeSettings = z.infer<typeof desktopThemeSettingsSchema>;
export type DesktopThemeSettingsResult = z.infer<typeof desktopThemeSettingsResultSchema>;
export type DesktopProjectState = z.infer<typeof desktopProjectStateSchema>;
export type DesktopProjectOperationResult = z.infer<typeof desktopProjectOperationResultSchema>;
export type ManuscriptListResult = z.infer<typeof manuscriptListResultSchema>;
export type ManuscriptDocumentsChangedEvent = z.infer<typeof manuscriptDocumentsChangedEventSchema>;
export type ManuscriptReadResult = z.infer<typeof manuscriptReadResultSchema>;
export type MaterialListResult = z.infer<typeof materialListResultSchema>;
export type MaterialReadResult = z.infer<typeof materialReadResultSchema>;
export type MaterialImportResult = z.infer<typeof materialImportResultSchema>;
export type RenameDesktopMaterialInput = z.infer<typeof renameDesktopMaterialInputSchema>;
export type MaterialRenameResult = z.infer<typeof materialRenameResultSchema>;
export type MaterialDeleteResult = z.infer<typeof materialDeleteResultSchema>;
export type MaterialImportTaskStage = z.infer<typeof materialImportTaskStageSchema>;
export type MaterialImportTaskStatus = z.infer<typeof materialImportTaskStatusSchema>;
export type MaterialImportTask = z.infer<typeof materialImportTaskSchema>;
export type MaterialImportHistoryResult = z.infer<typeof materialImportHistoryResultSchema>;
export type MaterialImportProgressEvent = z.infer<typeof materialImportProgressEventSchema>;
export type CleanupMaterialImportInput = z.infer<typeof cleanupMaterialImportInputSchema>;
export type CleanupMaterialImportResult = z.infer<typeof cleanupMaterialImportResultSchema>;
export type ShowWindowMenuInput = z.infer<typeof showWindowMenuInputSchema>;
export type WindowMenuId = z.infer<typeof windowMenuIdSchema>;
export type DesktopLlmApiSettings = z.infer<typeof desktopLlmApiSettingsSchema>;
export type SaveDesktopLlmApiSettingsInput = z.infer<typeof saveDesktopLlmApiSettingsInputSchema>;
export type DesktopLlmApiSettingsResult = z.infer<typeof desktopLlmApiSettingsResultSchema>;
export type DesktopConversationItem = z.infer<typeof desktopConversationItemSchema>;
export type DesktopConversationMessage = z.infer<typeof desktopConversationMessageSchema>;
export type GetDesktopConversationHistoryInput = z.infer<
  typeof getDesktopConversationHistoryInputSchema
>;
export type CreateDesktopConversationInput = z.infer<typeof createDesktopConversationInputSchema>;
export type SendDesktopChatMessageInput = z.infer<typeof sendDesktopChatMessageInputSchema>;
export type DesktopToolApprovalChoice = z.infer<typeof desktopToolApprovalChoiceSchema>;
export type ResolveDesktopToolApprovalInput = z.infer<typeof resolveDesktopToolApprovalInputSchema>;
export type DesktopChatMessageEvent = z.infer<typeof desktopChatMessageEventSchema>;
export type DesktopConversationListResult = z.infer<typeof desktopConversationListResultSchema>;
export type DesktopConversationHistoryResult = z.infer<
  typeof desktopConversationHistoryResultSchema
>;
export type DesktopConversationCreateResult = z.infer<typeof desktopConversationCreateResultSchema>;
export type SendDesktopChatMessageResult = z.infer<typeof sendDesktopChatMessageResultSchema>;
export type DesktopToolApprovalResult = z.infer<typeof desktopToolApprovalResultSchema>;

export interface CleoDocDesktopApi {
  readonly getRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
  readonly getThemeBootstrap: () => Promise<DesktopThemeBootstrap>;
  readonly getThemeSettings: () => Promise<DesktopThemeSettings>;
  readonly saveThemeSettings: (
    preference: DesktopThemePreference,
  ) => Promise<DesktopThemeSettingsResult>;
  readonly onThemeChanged: (listener: (theme: DesktopThemeBootstrap) => void) => () => void;
  readonly showWindowMenu: (input: ShowWindowMenuInput) => Promise<void>;
  readonly getProjectState: () => Promise<DesktopProjectState>;
  readonly chooseAndOpenProject: () => Promise<DesktopProjectOperationResult>;
  readonly chooseAndCreateProject: () => Promise<DesktopProjectOperationResult>;
  readonly closeProject: () => Promise<DesktopProjectOperationResult>;
  readonly onProjectStateChanged: (listener: (state: DesktopProjectState) => void) => () => void;
  readonly listManuscriptDocuments: () => Promise<ManuscriptListResult>;
  readonly onManuscriptDocumentsChanged: (
    listener: (event: ManuscriptDocumentsChangedEvent) => void,
  ) => () => void;
  readonly readManuscriptDocument: (relativePath: string) => Promise<ManuscriptReadResult>;
  readonly listMaterials: () => Promise<MaterialListResult>;
  readonly readMaterial: (title: string) => Promise<MaterialReadResult>;
  readonly chooseAndImportMaterial: () => Promise<MaterialImportResult>;
  readonly renameMaterial: (input: RenameDesktopMaterialInput) => Promise<MaterialRenameResult>;
  readonly deleteMaterial: (title: string) => Promise<MaterialDeleteResult>;
  readonly getMaterialImportHistory: () => Promise<MaterialImportHistoryResult>;
  readonly cleanupMaterialImport: (
    input: CleanupMaterialImportInput,
  ) => Promise<CleanupMaterialImportResult>;
  readonly onMaterialImportProgress: (
    listener: (event: MaterialImportProgressEvent) => void,
  ) => () => void;
  readonly getLlmApiSettings: () => Promise<DesktopLlmApiSettings>;
  readonly saveLlmApiSettings: (
    input: SaveDesktopLlmApiSettingsInput,
  ) => Promise<DesktopLlmApiSettingsResult>;
  readonly listConversations: () => Promise<DesktopConversationListResult>;
  readonly createConversation: (
    input: CreateDesktopConversationInput,
  ) => Promise<DesktopConversationCreateResult>;
  readonly getConversationHistory: (
    input: GetDesktopConversationHistoryInput,
  ) => Promise<DesktopConversationHistoryResult>;
  readonly sendChatMessage: (
    input: SendDesktopChatMessageInput,
  ) => Promise<SendDesktopChatMessageResult>;
  readonly resolveToolApproval: (
    input: ResolveDesktopToolApprovalInput,
  ) => Promise<DesktopToolApprovalResult>;
  readonly onChatMessageEvent: (listener: (event: DesktopChatMessageEvent) => void) => () => void;
}
