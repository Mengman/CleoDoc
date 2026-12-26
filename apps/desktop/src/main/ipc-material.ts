import path from "node:path";

import type { DesktopDialogHost } from "./desktop-dialogs.js";
import { toDesktopOperationError, type DesktopProjectRuntime } from "./desktop-project-runtime.js";
import {
  registerInputIpc,
  registerVoidIpc,
  sendWindowEvent,
  type MainWindowResolver,
} from "./ipc-registry.js";

export function registerMaterialIpc(
  runtime: DesktopProjectRuntime,
  dialogs: DesktopDialogHost,
  resolveMainWindow: MainWindowResolver,
  onActivityChanged: () => void,
): void {
  // Register project material CRUD, import progress, and cleanup IPC handlers.
  // 1. Forward validated import snapshots and notify project activity changes.
  // 2. Route file picking and destructive delete confirmation through DesktopDialogHost.
  // 3. Return renderer-safe results without exposing internal storage identifiers.
  runtime.onMaterialImportProgress((event) => {
    sendWindowEvent(resolveMainWindow(), "materialImportProgress", event);
    onActivityChanged();
  });

  registerVoidIpc("getMaterialImportHistory", resolveMainWindow, () => ({
    outcome: "success",
    tasks: [...runtime.listMaterialImportHistory()],
  }));

  registerInputIpc("cleanupMaterialImport", resolveMainWindow, async (_window, input) => {
    // Remove leftover material artifacts from a failed import task.
    try {
      await runtime.cleanupMaterialImport(input.taskId);
      return { outcome: "success", taskId: input.taskId };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerVoidIpc("listMaterials", resolveMainWindow, async () => {
    // Return only user-visible material titles from the active project.
    try {
      const materials = await runtime.listMaterials();
      return { outcome: "success", materials: materials.map(({ title }) => title) };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerInputIpc("readMaterial", resolveMainWindow, async (_window, title) => {
    // Read one active-project material selected by its unique title.
    try {
      const material = await runtime.readMaterial(title);
      return { outcome: "success", title: material.source.title, content: material.content };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerVoidIpc("chooseAndImportMaterial", resolveMainWindow, async (window) => {
    // Pick one TXT/Markdown file and import it into the active project.
    const materialPath = await dialogs.selectImportMaterialFile(
      window,
      await runtime.getRecentDirectory(),
    );
    if (materialPath === null) return { outcome: "cancelled" };
    try {
      const result = await runtime.importMaterial(materialPath);
      await runtime.setRecentDirectory(path.dirname(materialPath));
      return {
        outcome: "success",
        material: {
          title: result.imported.source.title,
          inputEncoding: result.imported.inputEncoding,
          created: result.imported.created,
        },
      };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerInputIpc("renameMaterial", resolveMainWindow, async (window, input) => {
    // Rename a material by title and show a native error dialog if the rename fails.
    try {
      const material = await runtime.renameMaterial(input.title, input.newTitle);
      return { outcome: "success", title: material.title };
    } catch (error) {
      const safeError = toDesktopOperationError(error);
      await dialogs.showError(window, "无法重命名资料", safeError.message);
      return { outcome: "error", error: safeError };
    }
  });

  registerInputIpc("deleteMaterial", resolveMainWindow, async (window, title) => {
    // Confirm deletion with the user before removing the material and its derived indexes.
    if (!(await dialogs.confirmMaterialDeletion(window, title))) {
      return { outcome: "cancelled" };
    }
    try {
      const material = await runtime.deleteMaterial(title);
      return { outcome: "success", title: material.title };
    } catch (error) {
      const safeError = toDesktopOperationError(error);
      await dialogs.showError(window, "无法删除资料", safeError.message);
      return { outcome: "error", error: safeError };
    }
  });
}
