import { contextBridge, ipcRenderer } from "electron";
import type { z } from "zod";

import type { CleoDocDesktopApi } from "../shared/desktop-api.js";
import { desktopEventContracts, desktopInvokeContracts } from "../shared/desktop-ipc-contracts.js";

function invokeVoid<K extends keyof typeof desktopInvokeContracts>(
  key: K,
): () => Promise<z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>> {
  // Build a typed zero-argument preload invoker that validates the IPC response.
  const contract = desktopInvokeContracts[key];
  return async () => {
    const raw = await ipcRenderer.invoke(contract.channel);
    return contract.output!.parse(raw) as z.infer<
      NonNullable<(typeof desktopInvokeContracts)[K]["output"]>
    >;
  };
}

function invokeInput<K extends keyof typeof desktopInvokeContracts>(
  key: K,
): (
  input: z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["input"]>>,
) => Promise<z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>> {
  // Build a typed preload invoker that validates both request input and response output.
  const contract = desktopInvokeContracts[key];
  return async (input) => {
    const validated = contract.input!.parse(input);
    const raw = await ipcRenderer.invoke(contract.channel, validated);
    return contract.output!.parse(raw) as z.infer<
      NonNullable<(typeof desktopInvokeContracts)[K]["output"]>
    >;
  };
}

function subscribeEvent<K extends keyof typeof desktopEventContracts>(
  key: K,
): (listener: (event: z.infer<(typeof desktopEventContracts)[K]["schema"]>) => void) => () => void {
  // Subscribe to a schema-validated IPC event stream and return its disposer.
  const contract = desktopEventContracts[key];
  return (listener) => {
    const handleEvent = (_event: Electron.IpcRendererEvent, raw: unknown): void => {
      listener(contract.schema.parse(raw) as z.infer<(typeof desktopEventContracts)[K]["schema"]>);
    };
    ipcRenderer.on(contract.channel, handleEvent);
    return () => ipcRenderer.removeListener(contract.channel, handleEvent);
  };
}

const desktopApi: CleoDocDesktopApi = {
  getRuntimeInfo: invokeVoid("getRuntimeInfo"),
  getThemeBootstrap: invokeVoid("getThemeBootstrap"),
  getThemeSettings: invokeVoid("getThemeSettings"),
  saveThemeSettings: invokeInput("saveThemeSettings"),
  onThemeChanged: subscribeEvent("themeChanged"),
  showWindowMenu: async (input) => {
    const contract = desktopInvokeContracts.showWindowMenu;
    await ipcRenderer.invoke(contract.channel, contract.input.parse(input));
  },
  getProjectState: invokeVoid("getProjectState"),
  chooseAndOpenProject: invokeVoid("chooseAndOpenProject"),
  chooseAndCreateProject: invokeVoid("chooseAndCreateProject"),
  closeProject: invokeVoid("closeProject"),
  onProjectStateChanged: subscribeEvent("projectStateChanged"),
  listManuscriptDocuments: invokeVoid("listManuscriptDocuments"),
  onManuscriptDocumentsChanged: subscribeEvent("manuscriptDocumentsChanged"),
  onDocumentChanged: subscribeEvent("documentChanged"),
  onProjectActivityChanged: subscribeEvent("projectActivityChanged"),
  readManuscriptDocument: invokeInput("readManuscriptDocument"),
  listMaterials: invokeVoid("listMaterials"),
  readMaterial: invokeInput("readMaterial"),
  chooseAndImportMaterial: invokeVoid("chooseAndImportMaterial"),
  renameMaterial: invokeInput("renameMaterial"),
  deleteMaterial: invokeInput("deleteMaterial"),
  getMaterialImportHistory: invokeVoid("getMaterialImportHistory"),
  cleanupMaterialImport: invokeInput("cleanupMaterialImport"),
  onMaterialImportProgress: subscribeEvent("materialImportProgress"),
  getLlmApiSettings: invokeVoid("getLlmApiSettings"),
  saveLlmApiSettings: invokeInput("saveLlmApiSettings"),
  listSessions: invokeInput("listSessions"),
  createSession: invokeInput("createSession"),
  getSessionHistory: invokeInput("getSessionHistory"),
  renameSession: invokeInput("renameSession"),
  compactSession: invokeInput("compactSession"),
  cancelChat: invokeInput("cancelChat"),
  sendChatMessage: invokeInput("sendChatMessage"),
  resolveToolApproval: invokeInput("resolveToolApproval"),
  onChatMessageEvent: subscribeEvent("chatMessageEvent"),
};

contextBridge.exposeInMainWorld("cleodoc", desktopApi);
