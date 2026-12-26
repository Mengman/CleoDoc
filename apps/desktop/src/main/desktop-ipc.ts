import type { DesktopTheme, DesktopThemeSettings } from "../shared/desktop-api.js";
import { registerDesktopChatIpc } from "./desktop-chat-ipc.js";
import type { DesktopChatService } from "./desktop-chat-service.js";
import { createElectronDialogHost } from "./desktop-dialogs.js";
import type { DesktopLlmSettingsService } from "./desktop-llm-settings.js";
import type { DesktopProjectRuntime } from "./desktop-project-runtime.js";
import { registerDocumentIpc } from "./ipc-document.js";
import { registerMaterialIpc } from "./ipc-material.js";
import { registerProjectIpc, sendProjectState } from "./ipc-project.js";
import { requireMainWindow, sendWindowEvent, type MainWindowResolver } from "./ipc-registry.js";
import { registerSettingsIpc } from "./ipc-settings.js";

export { sendProjectState };

export function registerDesktopIpc(
  runtime: DesktopProjectRuntime,
  llmSettings: DesktopLlmSettingsService,
  chat: DesktopChatService,
  resolveMainWindow: MainWindowResolver,
  resolveTheme: () => DesktopTheme,
  getThemeSettings: () => DesktopThemeSettings,
  setThemePreference: (preference: "light" | "dark" | "system") => Promise<DesktopThemeSettings>,
): void {
  // Register all validated domain IPC modules and broadcast project-scoped activity updates.
  // 1. Construct the system dialog host and activity-summary publisher for the active project.
  // 2. Register settings, project, document, material, and chat IPC modules.
  // 3. Subscribe to chat activity changes so StatusBar stays synchronized.
  const dialogs = createElectronDialogHost();
  const publishActivity = (): void => {
    // Emit the active project's aggregated chat, approval, and material-import activity.
    const state = runtime.getState();
    if (state.status !== "open") return;
    const chatActivity = chat.getActivitySummary(state.project.id);
    sendWindowEvent(resolveMainWindow(), "projectActivityChanged", {
      projectId: state.project.id,
      activeChatCount: chatActivity.activeChatCount,
      pendingApprovalCount: chatActivity.pendingApprovalCount,
      materialImporting: runtime.hasRunningMaterialImports(),
    });
  };

  registerSettingsIpc(
    llmSettings,
    resolveMainWindow,
    resolveTheme,
    getThemeSettings,
    setThemePreference,
  );
  registerProjectIpc(
    runtime,
    dialogs,
    resolveMainWindow,
    () => getThemeSettings().preference,
    setThemePreference,
    publishActivity,
  );
  registerDocumentIpc(runtime, resolveMainWindow);
  registerMaterialIpc(runtime, dialogs, resolveMainWindow, publishActivity);
  registerDesktopChatIpc(chat, (event) => requireMainWindow(event, resolveMainWindow));
  chat.onActivityChanged(publishActivity);
}
