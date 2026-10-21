import {
  desktopProjectChatInputSchema,
  desktopSessionInputSchema,
  desktopSessionOperationInputSchema,
  renameDesktopSessionInputSchema,
  desktopSessionActionResultSchema,
  desktopChatCancelResultSchema,
} from "../shared/desktop-api.js";
import { contextBridge, ipcRenderer } from "electron";

import {
  type CleoDocDesktopApi,
  desktopChannels,
  desktopLlmApiSettingsResultSchema,
  desktopLlmApiSettingsSchema,
  desktopSessionHistoryResultSchema,
  desktopSessionCreateResultSchema,
  desktopSessionListResultSchema,
  desktopChatMessageEventSchema,
  desktopThemeBootstrapSchema,
  desktopThemeChangedEventSchema,
  desktopThemePreferenceSchema,
  desktopThemeSettingsResultSchema,
  desktopThemeSettingsSchema,
  manuscriptListResultSchema,
  manuscriptDocumentsChangedEventSchema,
  materialListResultSchema,
  materialImportResultSchema,
  materialImportHistoryResultSchema,
  materialImportProgressEventSchema,
  cleanupMaterialImportInputSchema,
  cleanupMaterialImportResultSchema,
  materialDeleteResultSchema,
  materialRenameResultSchema,
  materialReadResultSchema,
  materialTitleSchema,
  manuscriptPathSchema,
  manuscriptReadResultSchema,
  sendDesktopChatMessageResultSchema,
  desktopProjectOperationResultSchema,
  desktopProjectStateSchema,
  desktopRuntimeInfoSchema,
  showWindowMenuInputSchema,
  saveDesktopLlmApiSettingsInputSchema,
  renameDesktopMaterialInputSchema,
  resolveDesktopToolApprovalInputSchema,
  sendDesktopChatMessageInputSchema,
} from "../shared/desktop-api.js";

const desktopApi: CleoDocDesktopApi = {
  getRuntimeInfo: async () =>
    desktopRuntimeInfoSchema.parse(await ipcRenderer.invoke(desktopChannels.getRuntimeInfo)),
  getThemeBootstrap: async () =>
    desktopThemeBootstrapSchema.parse(await ipcRenderer.invoke(desktopChannels.getThemeBootstrap)),
  getThemeSettings: async () =>
    desktopThemeSettingsSchema.parse(await ipcRenderer.invoke(desktopChannels.getThemeSettings)),
  saveThemeSettings: async (preference) =>
    desktopThemeSettingsResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.saveThemeSettings,
        desktopThemePreferenceSchema.parse(preference),
      ),
    ),
  onThemeChanged: (listener) => {
    const handleThemeChanged = (_event: Electron.IpcRendererEvent, rawTheme: unknown): void => {
      listener(desktopThemeChangedEventSchema.parse(rawTheme));
    };
    ipcRenderer.on(desktopChannels.themeChanged, handleThemeChanged);
    return () => ipcRenderer.removeListener(desktopChannels.themeChanged, handleThemeChanged);
  },
  showWindowMenu: async (input) => {
    await ipcRenderer.invoke(
      desktopChannels.showWindowMenu,
      showWindowMenuInputSchema.parse(input),
    );
  },
  getProjectState: async () =>
    desktopProjectStateSchema.parse(await ipcRenderer.invoke(desktopChannels.getProjectState)),
  chooseAndOpenProject: async () =>
    desktopProjectOperationResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.chooseAndOpenProject),
    ),
  chooseAndCreateProject: async () =>
    desktopProjectOperationResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.chooseAndCreateProject),
    ),
  closeProject: async () =>
    desktopProjectOperationResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.closeProject),
    ),
  onProjectStateChanged: (listener) => {
    // Validate project-state events and return a disposer for the wrapped IPC listener.
    const handleStateChanged = (_event: Electron.IpcRendererEvent, rawState: unknown): void => {
      listener(desktopProjectStateSchema.parse(rawState));
    };
    ipcRenderer.on(desktopChannels.projectStateChanged, handleStateChanged);
    return () =>
      ipcRenderer.removeListener(desktopChannels.projectStateChanged, handleStateChanged);
  },
  listManuscriptDocuments: async () =>
    manuscriptListResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.listManuscriptDocuments),
    ),
  onManuscriptDocumentsChanged: (listener) => {
    // Validate manuscript events and return a disposer for the wrapped IPC listener.
    const handleEvent = (_event: Electron.IpcRendererEvent, rawEvent: unknown): void => {
      listener(manuscriptDocumentsChangedEventSchema.parse(rawEvent));
    };
    ipcRenderer.on(desktopChannels.manuscriptDocumentsChanged, handleEvent);
    return () =>
      ipcRenderer.removeListener(desktopChannels.manuscriptDocumentsChanged, handleEvent);
  },
  readManuscriptDocument: async (relativePath) =>
    manuscriptReadResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.readManuscriptDocument,
        manuscriptPathSchema.parse(relativePath),
      ),
    ),
  listMaterials: async () =>
    materialListResultSchema.parse(await ipcRenderer.invoke(desktopChannels.listMaterials)),
  readMaterial: async (title) =>
    materialReadResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.readMaterial, materialTitleSchema.parse(title)),
    ),
  chooseAndImportMaterial: async () =>
    materialImportResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.chooseAndImportMaterial),
    ),
  renameMaterial: async (input) =>
    materialRenameResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.renameMaterial,
        renameDesktopMaterialInputSchema.parse(input),
      ),
    ),
  deleteMaterial: async (title) =>
    materialDeleteResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.deleteMaterial, materialTitleSchema.parse(title)),
    ),
  getMaterialImportHistory: async () =>
    materialImportHistoryResultSchema.parse(
      await ipcRenderer.invoke(desktopChannels.getMaterialImportHistory),
    ),
  cleanupMaterialImport: async (input) =>
    cleanupMaterialImportResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.cleanupMaterialImport,
        cleanupMaterialImportInputSchema.parse(input),
      ),
    ),
  onMaterialImportProgress: (listener) => {
    const handleEvent = (_event: Electron.IpcRendererEvent, rawEvent: unknown): void => {
      listener(materialImportProgressEventSchema.parse(rawEvent));
    };
    ipcRenderer.on(desktopChannels.materialImportProgress, handleEvent);
    return () => ipcRenderer.removeListener(desktopChannels.materialImportProgress, handleEvent);
  },
  getLlmApiSettings: async () =>
    desktopLlmApiSettingsSchema.parse(await ipcRenderer.invoke(desktopChannels.getLlmApiSettings)),
  saveLlmApiSettings: async (input) =>
    desktopLlmApiSettingsResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.saveLlmApiSettings,
        saveDesktopLlmApiSettingsInputSchema.parse(input),
      ),
    ),
  listSessions: async (input) =>
    desktopSessionListResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.listSessions,
        desktopProjectChatInputSchema.parse(input),
      ),
    ),
  createSession: async (input) =>
    desktopSessionCreateResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.createSession,
        desktopProjectChatInputSchema.parse(input),
      ),
    ),
  getSessionHistory: async (input) =>
    desktopSessionHistoryResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.getSessionHistory,
        desktopSessionInputSchema.parse(input),
      ),
    ),
  renameSession: async (input) =>
    desktopSessionActionResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.renameSession,
        renameDesktopSessionInputSchema.parse(input),
      ),
    ),
  compactSession: async (input) =>
    desktopSessionActionResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.compactSession,
        desktopSessionOperationInputSchema.parse(input),
      ),
    ),
  cancelChat: async (input) =>
    desktopChatCancelResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.cancelChat,
        desktopSessionOperationInputSchema.parse(input),
      ),
    ),
  sendChatMessage: async (input) =>
    sendDesktopChatMessageResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.sendChatMessage,
        sendDesktopChatMessageInputSchema.parse(input),
      ),
    ),
  resolveToolApproval: async (input) =>
    desktopSessionActionResultSchema.parse(
      await ipcRenderer.invoke(
        desktopChannels.resolveToolApproval,
        resolveDesktopToolApprovalInputSchema.parse(input),
      ),
    ),
  onChatMessageEvent: (listener) => {
    const handleEvent = (_event: Electron.IpcRendererEvent, rawEvent: unknown): void => {
      listener(desktopChatMessageEventSchema.parse(rawEvent));
    };
    ipcRenderer.on(desktopChannels.chatMessageEvent, handleEvent);
    return () => ipcRenderer.removeListener(desktopChannels.chatMessageEvent, handleEvent);
  },
};

contextBridge.exposeInMainWorld("cleodoc", desktopApi);
