import { app } from "electron";

import type { DesktopTheme, DesktopThemeSettings } from "../shared/desktop-api.js";
import type { DesktopLlmSettingsService } from "./desktop-llm-settings.js";
import { toDesktopOperationError } from "./desktop-project-runtime.js";
import { registerInputIpc, registerVoidIpc, type MainWindowResolver } from "./ipc-registry.js";

export function registerSettingsIpc(
  llmSettings: DesktopLlmSettingsService,
  resolveMainWindow: MainWindowResolver,
  resolveTheme: () => DesktopTheme,
  getThemeSettings: () => DesktopThemeSettings,
  setThemePreference: (preference: "light" | "dark" | "system") => Promise<DesktopThemeSettings>,
): void {
  // Register runtime info, appearance theme, and LLM API settings IPC handlers.
  // 1. Expose read-only runtime metadata and theme bootstrap/settings queries.
  // 2. Persist theme preference updates and return safe errors on failure.
  // 3. Expose LLM API settings queries and validated saves.
  registerVoidIpc("getRuntimeInfo", resolveMainWindow, () => ({
    appVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    platform: process.platform,
  }));

  registerVoidIpc("getThemeBootstrap", resolveMainWindow, () => ({ theme: resolveTheme() }));

  registerVoidIpc("getThemeSettings", resolveMainWindow, () => getThemeSettings());

  registerInputIpc("saveThemeSettings", resolveMainWindow, async (_window, preference) => {
    // Validate and persist the user's theme preference.
    try {
      return { outcome: "success", settings: await setThemePreference(preference) };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerVoidIpc("getLlmApiSettings", resolveMainWindow, () => llmSettings.get());

  registerInputIpc("saveLlmApiSettings", resolveMainWindow, async (_window, input) => {
    // Save validated LLM endpoint, model selection, and optional API key.
    try {
      return { outcome: "success", settings: await llmSettings.save(input) };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });
}
