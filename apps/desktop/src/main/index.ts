import path from "node:path";
import { fileURLToPath } from "node:url";

import { app, BrowserWindow, dialog, Menu, nativeTheme, safeStorage } from "electron";

import {
  AppStateService,
  getSoftwareUserConfigPath,
  getSoftwareConfig,
  readSystemInstructions,
  initializeSoftwareConfig,
  type AppThemePreference,
} from "../../../../packages/config/src/index.js";
import { DesktopCredentialStore } from "./desktop-credential-store.js";
import { openDesktopChat } from "./desktop-chat-runtime.js";
import { DesktopChatService } from "./desktop-chat-service.js";
import { DesktopLlmSettingsService } from "./desktop-llm-settings.js";
import { DesktopProjectRuntime, toDesktopOperationError } from "./desktop-project-runtime.js";
import { createDesktopMaterialServiceOptions } from "./desktop-material-service-options.js";
import { resolveDesktopDefaultConfigPath } from "./desktop-resource-paths.js";
import { registerDesktopIpc } from "./desktop-ipc.js";
import { confirmMaterialImportInterruption } from "./desktop-import-guard.js";
import { desktopChannels, type DesktopTheme } from "../shared/desktop-api.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

function resolveDesktopTheme(preference: AppThemePreference): DesktopTheme {
  return preference === "system"
    ? nativeTheme.shouldUseDarkColors
      ? "dark"
      : "light"
    : preference;
}

function createMainWindow(theme: DesktopTheme): BrowserWindow {
  // Create and load the hardened primary CleoDoc window.
  // 1. Configure the native window and disable renderer Node.js access.
  // 2. Block new windows and renderer-driven navigation.
  // 3. Load the development renderer or the packaged local HTML entry.
  const window = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    title: "CleoDoc",
    backgroundColor: theme === "dark" ? "#0b111a" : "#f5f7fb",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(process.platform === "darwin"
      ? {}
      : {
          titleBarOverlay: {
            color: theme === "dark" ? "#121822" : "#f5f7fb",
            symbolColor: theme === "dark" ? "#d8deea" : "#1e293b",
            height: 40,
          },
        }),
    webPreferences: {
      preload: path.join(currentDirectory, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());

  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl === undefined) {
    void window.loadFile(path.join(currentDirectory, "../renderer/index.html"));
  } else {
    void window.loadURL(rendererUrl);
  }

  return window;
}

async function startDesktop(): Promise<void> {
  // Initialize the desktop process, restore project state, and manage application shutdown.
  // 1. Load software configuration and construct the single project runtime.
  // 2. Restore the remembered project before registering IPC and creating the window.
  // 3. Handle window recreation and release project resources before application exit.
  await app.whenReady();
  app.setAppUserModelId("org.cleodoc.desktop");
  Menu.setApplicationMenu(null);

  const defaultConfigPath = resolveDesktopDefaultConfigPath({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
  });
  const loadedConfig = await initializeSoftwareConfig({ defaultConfigPath });
  const appStateService = new AppStateService();
  const appState = await appStateService.read();
  let themePreference = appState.themePreference;
  let currentTheme = resolveDesktopTheme(themePreference);
  const credentialStore = new DesktopCredentialStore(
    path.join(path.dirname(getSoftwareUserConfigPath()), "credentials", "openai-compatible.bin"),
    {
      isAvailable: async () => {
        const available = await safeStorage.isAsyncEncryptionAvailable();
        return (
          available &&
          (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")
        );
      },
      encrypt: (plainText) => safeStorage.encryptStringAsync(plainText),
      decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
    },
  );
  const homeDirectory = path.dirname(getSoftwareUserConfigPath());
  const projectRuntime: DesktopProjectRuntime = new DesktopProjectRuntime({
    appStateService,
    busyTimeoutMs: loadedConfig.config.database.busyTimeoutMs,
    openChat: (runtime) =>
      openDesktopChat(runtime, {
        agentDir: path.join(homeDirectory, "pi"),
        approvals: desktopChat.approvals,
        getConfig: getSoftwareConfig,
        readApiKey: (providerId) => credentialStore.readApiKey(providerId),
        readSystemInstructions: () =>
          readSystemInstructions({
            bundledFile: path.resolve(path.dirname(defaultConfigPath), "..", "system.md"),
            homeDirectory,
            systemInstructionFile: getSoftwareConfig().agent.systemInstructionFile,
          }),
      }),
    materials: createDesktopMaterialServiceOptions(
      loadedConfig.config,
      path.resolve(path.dirname(defaultConfigPath), ".."),
    ),
  });
  const llmSettings = new DesktopLlmSettingsService(credentialStore);
  const desktopChat: DesktopChatService = new DesktopChatService(projectRuntime);
  let restoreError: { code: string; message: string } | undefined;
  try {
    await projectRuntime.restorePreviousProject();
  } catch (error) {
    restoreError = toDesktopOperationError(error);
  }

  let mainWindow: BrowserWindow | null = null;
  const getThemeSettings = () => ({ preference: themePreference, theme: currentTheme });
  const applyThemePreference = async (preference: AppThemePreference) => {
    // Persist the preference, then update the active native window and Renderer theme.
    themePreference = (await appStateService.setThemePreference(preference)).themePreference;
    currentTheme = resolveDesktopTheme(themePreference);
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(currentTheme === "dark" ? "#0b111a" : "#f5f7fb");
      mainWindow.webContents.send(desktopChannels.themeChanged, { theme: currentTheme });
    }
    return getThemeSettings();
  };
  const openMainWindow = (): BrowserWindow => {
    // Create the only main window and clear its reference after native destruction.
    const window = createMainWindow(currentTheme);
    mainWindow = window;
    window.once("closed", () => {
      if (mainWindow === window) mainWindow = null;
    });
    return window;
  };

  registerDesktopIpc(
    projectRuntime,
    llmSettings,
    desktopChat,
    () => mainWindow,
    () => currentTheme,
    getThemeSettings,
    applyThemePreference,
  );
  const window = openMainWindow();
  nativeTheme.on("updated", () => {
    if (themePreference !== "system") return;
    currentTheme = resolveDesktopTheme(themePreference);
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    mainWindow.setBackgroundColor(currentTheme === "dark" ? "#0b111a" : "#f5f7fb");
    mainWindow.webContents.send(desktopChannels.themeChanged, { theme: currentTheme });
  });
  if (restoreError !== undefined) {
    window.once("ready-to-show", () => {
      void dialog.showMessageBox(window, {
        type: "warning",
        title: "未能恢复上次项目",
        message: restoreError.message,
      });
    });
  }

  app.on("activate", () => {
    if (mainWindow === null) openMainWindow();
  });

  let projectClosedForExit = false;
  let quitApproved = false;
  app.on("before-quit", (event) => {
    // Delay a quit until the project is released and an interrupted import has been approved.
    // 1. Let the quit that follows resource release proceed without further questions.
    // 2. Ask the user before a running material import is aborted by the exit.
    // 3. Release project resources and request the quit again.
    if (projectClosedForExit) return;
    event.preventDefault();
    if (!quitApproved) {
      void confirmQuitWithMaterialImports().then((approved) => {
        if (!approved) return;
        quitApproved = true;
        app.quit();
      });
      return;
    }
    void projectRuntime.dispose().finally(() => {
      projectClosedForExit = true;
      app.quit();
    });
  });

  async function confirmQuitWithMaterialImports(): Promise<boolean> {
    if (mainWindow === null || mainWindow.isDestroyed()) return true;
    return await confirmMaterialImportInterruption(mainWindow, projectRuntime, "quit");
  }
}

void startDesktop().catch((error: unknown) => {
  const safeError = toDesktopOperationError(error);
  dialog.showErrorBox("CleoDoc 启动失败", safeError.message);
  app.exit(1);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
