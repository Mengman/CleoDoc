import {
  cleanupMaterialImportInputSchema,
  cleanupMaterialImportResultSchema,
  desktopChannels,
  desktopLlmApiSettingsResultSchema,
  desktopLlmApiSettingsSchema,
  desktopProjectOperationResultSchema,
  desktopProjectStateSchema,
  desktopRuntimeInfoSchema,
  desktopThemeBootstrapSchema,
  desktopThemeChangedEventSchema,
  desktopThemePreferenceSchema,
  desktopThemeSettingsResultSchema,
  desktopThemeSettingsSchema,
  documentChangedEventSchema,
  manuscriptDocumentsChangedEventSchema,
  manuscriptListResultSchema,
  manuscriptPathSchema,
  manuscriptReadResultSchema,
  materialDeleteResultSchema,
  materialImportHistoryResultSchema,
  materialImportProgressEventSchema,
  materialImportResultSchema,
  materialListResultSchema,
  materialReadResultSchema,
  materialRenameResultSchema,
  materialTitleSchema,
  projectActivityEventSchema,
  renameDesktopMaterialInputSchema,
  saveDesktopLlmApiSettingsInputSchema,
  showWindowMenuInputSchema,
} from "./desktop-api.js";
import {
  desktopChatCancelResultSchema,
  desktopChatMessageEventSchema,
  desktopProjectChatInputSchema,
  desktopSessionActionResultSchema,
  desktopSessionCreateResultSchema,
  desktopSessionHistoryResultSchema,
  desktopSessionInputSchema,
  desktopSessionListResultSchema,
  desktopSessionOperationInputSchema,
  renameDesktopSessionInputSchema,
  resolveDesktopToolApprovalInputSchema,
  sendDesktopChatMessageInputSchema,
  sendDesktopChatMessageResultSchema,
} from "./desktop-chat-api.js";

export const desktopInvokeContracts = {
  getRuntimeInfo: {
    channel: desktopChannels.getRuntimeInfo,
    input: undefined,
    output: desktopRuntimeInfoSchema,
  },
  getThemeBootstrap: {
    channel: desktopChannels.getThemeBootstrap,
    input: undefined,
    output: desktopThemeBootstrapSchema,
  },
  getThemeSettings: {
    channel: desktopChannels.getThemeSettings,
    input: undefined,
    output: desktopThemeSettingsSchema,
  },
  saveThemeSettings: {
    channel: desktopChannels.saveThemeSettings,
    input: desktopThemePreferenceSchema,
    output: desktopThemeSettingsResultSchema,
  },
  showWindowMenu: {
    channel: desktopChannels.showWindowMenu,
    input: showWindowMenuInputSchema,
    output: undefined,
  },
  getProjectState: {
    channel: desktopChannels.getProjectState,
    input: undefined,
    output: desktopProjectStateSchema,
  },
  chooseAndOpenProject: {
    channel: desktopChannels.chooseAndOpenProject,
    input: undefined,
    output: desktopProjectOperationResultSchema,
  },
  chooseAndCreateProject: {
    channel: desktopChannels.chooseAndCreateProject,
    input: undefined,
    output: desktopProjectOperationResultSchema,
  },
  closeProject: {
    channel: desktopChannels.closeProject,
    input: undefined,
    output: desktopProjectOperationResultSchema,
  },
  listManuscriptDocuments: {
    channel: desktopChannels.listManuscriptDocuments,
    input: undefined,
    output: manuscriptListResultSchema,
  },
  readManuscriptDocument: {
    channel: desktopChannels.readManuscriptDocument,
    input: manuscriptPathSchema,
    output: manuscriptReadResultSchema,
  },
  listMaterials: {
    channel: desktopChannels.listMaterials,
    input: undefined,
    output: materialListResultSchema,
  },
  readMaterial: {
    channel: desktopChannels.readMaterial,
    input: materialTitleSchema,
    output: materialReadResultSchema,
  },
  chooseAndImportMaterial: {
    channel: desktopChannels.chooseAndImportMaterial,
    input: undefined,
    output: materialImportResultSchema,
  },
  renameMaterial: {
    channel: desktopChannels.renameMaterial,
    input: renameDesktopMaterialInputSchema,
    output: materialRenameResultSchema,
  },
  deleteMaterial: {
    channel: desktopChannels.deleteMaterial,
    input: materialTitleSchema,
    output: materialDeleteResultSchema,
  },
  getMaterialImportHistory: {
    channel: desktopChannels.getMaterialImportHistory,
    input: undefined,
    output: materialImportHistoryResultSchema,
  },
  cleanupMaterialImport: {
    channel: desktopChannels.cleanupMaterialImport,
    input: cleanupMaterialImportInputSchema,
    output: cleanupMaterialImportResultSchema,
  },
  getLlmApiSettings: {
    channel: desktopChannels.getLlmApiSettings,
    input: undefined,
    output: desktopLlmApiSettingsSchema,
  },
  saveLlmApiSettings: {
    channel: desktopChannels.saveLlmApiSettings,
    input: saveDesktopLlmApiSettingsInputSchema,
    output: desktopLlmApiSettingsResultSchema,
  },
  listSessions: {
    channel: desktopChannels.listSessions,
    input: desktopProjectChatInputSchema,
    output: desktopSessionListResultSchema,
  },
  createSession: {
    channel: desktopChannels.createSession,
    input: desktopProjectChatInputSchema,
    output: desktopSessionCreateResultSchema,
  },
  getSessionHistory: {
    channel: desktopChannels.getSessionHistory,
    input: desktopSessionInputSchema,
    output: desktopSessionHistoryResultSchema,
  },
  renameSession: {
    channel: desktopChannels.renameSession,
    input: renameDesktopSessionInputSchema,
    output: desktopSessionActionResultSchema,
  },
  compactSession: {
    channel: desktopChannels.compactSession,
    input: desktopSessionOperationInputSchema,
    output: desktopSessionActionResultSchema,
  },
  cancelChat: {
    channel: desktopChannels.cancelChat,
    input: desktopSessionOperationInputSchema,
    output: desktopChatCancelResultSchema,
  },
  sendChatMessage: {
    channel: desktopChannels.sendChatMessage,
    input: sendDesktopChatMessageInputSchema,
    output: sendDesktopChatMessageResultSchema,
  },
  resolveToolApproval: {
    channel: desktopChannels.resolveToolApproval,
    input: resolveDesktopToolApprovalInputSchema,
    output: desktopSessionActionResultSchema,
  },
} as const;

export const desktopEventContracts = {
  themeChanged: {
    channel: desktopChannels.themeChanged,
    schema: desktopThemeChangedEventSchema,
  },
  projectStateChanged: {
    channel: desktopChannels.projectStateChanged,
    schema: desktopProjectStateSchema,
  },
  manuscriptDocumentsChanged: {
    channel: desktopChannels.manuscriptDocumentsChanged,
    schema: manuscriptDocumentsChangedEventSchema,
  },
  documentChanged: {
    channel: desktopChannels.documentChanged,
    schema: documentChangedEventSchema,
  },
  projectActivityChanged: {
    channel: desktopChannels.projectActivityChanged,
    schema: projectActivityEventSchema,
  },
  materialImportProgress: {
    channel: desktopChannels.materialImportProgress,
    schema: materialImportProgressEventSchema,
  },
  chatMessageEvent: {
    channel: desktopChannels.chatMessageEvent,
    schema: desktopChatMessageEventSchema,
  },
} as const;
