import path from "node:path";

import { ipcMain, Menu, type BrowserWindow } from "electron";

import type { DesktopProjectOperationResult, DesktopProjectState } from "../shared/desktop-api.js";
import { desktopInvokeContracts } from "../shared/desktop-ipc-contracts.js";
import type { DesktopDialogHost } from "./desktop-dialogs.js";
import { confirmMaterialImportInterruption } from "./desktop-import-guard.js";
import { toDesktopOperationError, type DesktopProjectRuntime } from "./desktop-project-runtime.js";
import {
  registerVoidIpc,
  requireMainWindow,
  sendWindowEvent,
  type DesktopWindowTarget,
  type MainWindowResolver,
} from "./ipc-registry.js";
import { createWindowMenuTemplate } from "./window-menu-template.js";

export function sendProjectState(target: DesktopWindowTarget, state: DesktopProjectState): void {
  sendWindowEvent(target, "projectStateChanged", state);
}

export async function chooseAndOpenProject(
  window: BrowserWindow,
  runtime: DesktopProjectRuntime,
  dialogs: DesktopDialogHost,
  onStateChanged?: () => void,
): Promise<DesktopProjectOperationResult> {
  // Let the user select a project and return a validated, renderer-safe result.
  // 1. Open the native directory picker and preserve the current state on cancellation.
  // 2. Ask the project runtime to close the old project and open the selected project.
  // 3. Notify only the supplied main window and convert failures into the public contract.
  const directory = await dialogs.selectOpenProjectDirectory(
    window,
    await runtime.getRecentDirectory(),
  );
  if (directory === null) {
    return { outcome: "cancelled", state: runtime.getState() };
  }
  if (!(await confirmMaterialImportInterruption(window, runtime, "switch"))) {
    return { outcome: "cancelled", state: runtime.getState() };
  }
  try {
    const state = await runtime.open(directory);
    sendProjectState(window, state);
    onStateChanged?.();
    return { outcome: "success", state };
  } catch (error) {
    sendProjectState(window, runtime.getState());
    return {
      outcome: "error",
      state: runtime.getState(),
      error: toDesktopOperationError(error),
    };
  }
}

export async function chooseAndCreateProject(
  window: BrowserWindow,
  runtime: DesktopProjectRuntime,
  dialogs: DesktopDialogHost,
  onStateChanged?: () => void,
): Promise<DesktopProjectOperationResult> {
  // Let the user select an empty directory, create the project, and open the resulting session.
  // 1. Use the system dialog so directory selection and creation remain outside the renderer.
  // 2. Preserve the active project when the selection is cancelled or the directory is rejected.
  // 3. Publish only the new renderer-safe project state after successful creation and opening.
  const directory = await dialogs.selectCreateProjectDirectory(
    window,
    await runtime.getRecentDirectory(),
  );
  if (directory === null) {
    return { outcome: "cancelled", state: runtime.getState() };
  }
  if (!(await confirmMaterialImportInterruption(window, runtime, "switch"))) {
    return { outcome: "cancelled", state: runtime.getState() };
  }
  try {
    const state = await runtime.create(directory);
    sendProjectState(window, state);
    onStateChanged?.();
    return { outcome: "success", state };
  } catch (error) {
    const state = runtime.getState();
    sendProjectState(window, state);
    return {
      outcome: "error",
      state,
      error: toDesktopOperationError(error),
    };
  }
}

export function registerProjectIpc(
  runtime: DesktopProjectRuntime,
  dialogs: DesktopDialogHost,
  resolveMainWindow: MainWindowResolver,
  getThemePreference: () => "light" | "dark" | "system",
  setThemePreference: (preference: "light" | "dark" | "system") => Promise<unknown>,
  onStateChanged: () => void,
): void {
  // Register project lifecycle IPC handlers and native application menus.
  // 1. Expose read-only state and validated project open/create/close commands.
  // 2. Wire recent-project menu items with the same interruption and error guards.
  // 3. Publish activity updates after project switches and closures.
  registerVoidIpc("getProjectState", resolveMainWindow, () => runtime.getState());
  registerVoidIpc("chooseAndOpenProject", resolveMainWindow, (window) =>
    chooseAndOpenProject(window, runtime, dialogs, onStateChanged),
  );
  registerVoidIpc("chooseAndCreateProject", resolveMainWindow, (window) =>
    chooseAndCreateProject(window, runtime, dialogs, onStateChanged),
  );
  registerVoidIpc("closeProject", resolveMainWindow, async (window) => {
    // Confirm any running material import interruption before closing the active project.
    if (!(await confirmMaterialImportInterruption(window, runtime, "switch"))) {
      return { outcome: "cancelled", state: runtime.getState() };
    }
    try {
      const state = await runtime.close();
      sendProjectState(window, state);
      onStateChanged();
      return { outcome: "success", state };
    } catch (error) {
      return {
        outcome: "error",
        state: runtime.getState(),
        error: toDesktopOperationError(error),
      };
    }
  });

  ipcMain.handle(
    desktopInvokeContracts.showWindowMenu.channel,
    async (event, rawInput: unknown) => {
      // Display the validated native menu for the trusted main window.
      // 1. Validate caller window, menu ID, and coordinates, then load recent projects.
      // 2. Bind project, recent-project, and theme actions with native error reporting.
      // 3. Popup the built menu at the requested window coordinates.
      const input = desktopInvokeContracts.showWindowMenu.input.parse(rawInput);
      const window = requireMainWindow(event, resolveMainWindow);
      const recentProjects = await runtime.getRecentProjects();

      Menu.buildFromTemplate(
        createWindowMenuTemplate(input.menuId, process.env.ELECTRON_RENDERER_URL !== undefined, {
          onCreateProject: () => {
            void chooseAndCreateProject(window, runtime, dialogs, onStateChanged).then((result) => {
              if (result.outcome === "error") {
                void dialogs.showError(window, "无法新建项目", result.error.message);
              }
            });
          },
          onOpenProject: () => {
            void chooseAndOpenProject(window, runtime, dialogs, onStateChanged).then((result) => {
              if (result.outcome === "error") {
                void dialogs.showError(window, "无法打开项目", result.error.message);
              }
            });
          },
          recentProjects: recentProjects.map((projectRoot) => ({
            label: path.basename(projectRoot),
            onOpen: () => {
              void openRecentProject(window, runtime, dialogs, projectRoot, onStateChanged);
            },
          })),
          onClearRecentProjects: () => {
            void runtime.clearRecentProjects();
          },
          themePreference: getThemePreference(),
          onSetThemePreference: (preference) => {
            void setThemePreference(preference).catch((error: unknown) => {
              void dialogs.showError(
                window,
                "无法保存主题设置",
                toDesktopOperationError(error).message,
              );
            });
          },
        }),
      ).popup({ window, x: input.x, y: input.y });
    },
  );
}

async function openRecentProject(
  window: BrowserWindow,
  runtime: DesktopProjectRuntime,
  dialogs: DesktopDialogHost,
  projectRoot: string,
  onStateChanged: () => void,
): Promise<void> {
  // Open one remembered project, or forget it and report the failure on error.
  if (!(await confirmMaterialImportInterruption(window, runtime, "switch"))) return;
  try {
    const state = await runtime.open(projectRoot);
    sendProjectState(window, state);
    onStateChanged();
  } catch (error) {
    await runtime.removeRecentProject(projectRoot);
    await dialogs.showError(window, "无法打开项目", toDesktopOperationError(error).message);
  }
}
