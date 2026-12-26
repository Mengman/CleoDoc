export * from "./desktop-chat-api.js";
import type {
  DesktopProjectChatInput,
  DesktopSessionInput,
  DesktopSessionOperationInput,
  RenameDesktopSessionInput,
  DesktopSessionListResult,
  DesktopSessionHistoryResult,
  DesktopSessionCreateResult,
  DesktopSessionActionResult,
  DesktopChatCancelResult,
  SendDesktopChatMessageInput,
  SendDesktopChatMessageResult,
  ResolveDesktopToolApprovalInput,
  DesktopChatMessageEvent,
} from "./desktop-chat-api.js";
import { z } from "zod";
import {
  operationErrorSchema as desktopOperationErrorSchema,
  materialImportTaskSchema,
  type MaterialImportProgressEvent,
} from "@cleodoc/contracts";
export {
  operationErrorSchema as desktopOperationErrorSchema,
  materialImportProgressEventSchema,
  materialImportTaskSchema,
  materialImportTaskStageSchema,
  materialImportTaskStatusSchema,
  type MaterialImportProgressEvent,
  type MaterialImportTask,
  type MaterialImportTaskStage,
  type MaterialImportTaskStatus,
} from "@cleodoc/contracts";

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
  documentChanged: "desktop:document-changed",
  projectActivityChanged: "desktop:project-activity-changed",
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
  listSessions: "desktop:list-sessions",
  createSession: "desktop:create-session",
  getSessionHistory: "desktop:get-session-history",
  renameSession: "desktop:rename-session",
  compactSession: "desktop:compact-session",
  cancelChat: "desktop:cancel-chat",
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

export const manuscriptDocumentsChangedEventSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      projectId: z.uuid(),
      documents: z.array(manuscriptPathSchema),
    })
    .strict(),
  z
    .object({
      outcome: z.literal("error"),
      projectId: z.uuid(),
      error: desktopOperationErrorSchema,
    })
    .strict(),
]);

export const manuscriptReadResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      relativePath: manuscriptPathSchema,
      content: z.string(),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const documentChangedEventSchema = z
  .object({
    projectId: z.uuid(),
    relativePath: manuscriptPathSchema,
    revision: z.string(),
    origin: z.enum(["editor", "agent", "system"]),
  })
  .strict();

export const projectActivityEventSchema = z
  .object({
    projectId: z.uuid(),
    activeChatCount: z.number().int().nonnegative(),
    pendingApprovalCount: z.number().int().nonnegative(),
    materialImporting: z.boolean(),
  })
  .strict();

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

export const materialImportHistoryResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      tasks: z.array(materialImportTaskSchema).max(50),
    })
    .strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const cleanupMaterialImportInputSchema = z.object({ taskId: z.uuid() }).strict();

export const cleanupMaterialImportResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), taskId: z.uuid() }).strict(),
  z.object({ outcome: z.literal("error"), error: desktopOperationErrorSchema }).strict(),
]);

export const desktopLlmApiSettingsSchema = z
  .object({
    baseUrl: z.url(),
    modelName: z.string().trim().min(1),
    models: z.array(z.object({ id: z.string().min(1), displayName: z.string().min(1) }).strict()),
    apiKeyConfigured: z.boolean(),
    apiKeyLength: z.number().int().positive().max(4_096).nullable(),
    secureStorageAvailable: z.boolean(),
  })
  .strict();

export const saveDesktopLlmApiSettingsInputSchema = z
  .object({
    baseUrl: z.url(),
    modelName: z.string().trim().min(1),
    apiKey: z.string().trim().min(1).max(4096).optional(),
  })
  .strict();

export const desktopLlmApiSettingsResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), settings: desktopLlmApiSettingsSchema }).strict(),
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
export type DocumentChangedEvent = z.infer<typeof documentChangedEventSchema>;
export type ProjectActivityEvent = z.infer<typeof projectActivityEventSchema>;
export type MaterialListResult = z.infer<typeof materialListResultSchema>;
export type MaterialReadResult = z.infer<typeof materialReadResultSchema>;
export type MaterialImportResult = z.infer<typeof materialImportResultSchema>;
export type RenameDesktopMaterialInput = z.infer<typeof renameDesktopMaterialInputSchema>;
export type MaterialRenameResult = z.infer<typeof materialRenameResultSchema>;
export type MaterialDeleteResult = z.infer<typeof materialDeleteResultSchema>;
export type MaterialImportHistoryResult = z.infer<typeof materialImportHistoryResultSchema>;
export type CleanupMaterialImportInput = z.infer<typeof cleanupMaterialImportInputSchema>;
export type CleanupMaterialImportResult = z.infer<typeof cleanupMaterialImportResultSchema>;
export type ShowWindowMenuInput = z.infer<typeof showWindowMenuInputSchema>;
export type WindowMenuId = z.infer<typeof windowMenuIdSchema>;
export type DesktopLlmApiSettings = z.infer<typeof desktopLlmApiSettingsSchema>;
export type SaveDesktopLlmApiSettingsInput = z.infer<typeof saveDesktopLlmApiSettingsInputSchema>;
export type DesktopLlmApiSettingsResult = z.infer<typeof desktopLlmApiSettingsResultSchema>;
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
  readonly onDocumentChanged: (listener: (event: DocumentChangedEvent) => void) => () => void;
  readonly onProjectActivityChanged: (
    listener: (event: ProjectActivityEvent) => void,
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
  readonly listSessions: (input: DesktopProjectChatInput) => Promise<DesktopSessionListResult>;
  readonly createSession: (input: DesktopProjectChatInput) => Promise<DesktopSessionCreateResult>;
  readonly getSessionHistory: (input: DesktopSessionInput) => Promise<DesktopSessionHistoryResult>;
  readonly renameSession: (input: RenameDesktopSessionInput) => Promise<DesktopSessionActionResult>;
  readonly compactSession: (
    input: DesktopSessionOperationInput,
  ) => Promise<DesktopSessionActionResult>;
  readonly cancelChat: (input: DesktopSessionOperationInput) => Promise<DesktopChatCancelResult>;
  readonly sendChatMessage: (
    input: SendDesktopChatMessageInput,
  ) => Promise<SendDesktopChatMessageResult>;
  readonly resolveToolApproval: (
    input: ResolveDesktopToolApprovalInput,
  ) => Promise<DesktopSessionActionResult>;
  readonly onChatMessageEvent: (listener: (event: DesktopChatMessageEvent) => void) => () => void;
}
