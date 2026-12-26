import { toDesktopOperationError, type DesktopProjectRuntime } from "./desktop-project-runtime.js";
import {
  registerInputIpc,
  registerVoidIpc,
  sendWindowEvent,
  type MainWindowResolver,
} from "./ipc-registry.js";

export function registerDocumentIpc(
  runtime: DesktopProjectRuntime,
  resolveMainWindow: MainWindowResolver,
): void {
  // Register manuscript listing, reading (with revision), and scoped change events.
  // 1. Forward manuscript directory snapshots and individual document mutations to the main window.
  // 2. Expose portable manuscript path listing without reading document contents.
  // 3. Return readable manuscript content together with its current revision hash.
  runtime.onManuscriptDocumentsChanged((event) => {
    sendWindowEvent(resolveMainWindow(), "manuscriptDocumentsChanged", event);
  });

  runtime.onDocumentChanged((event) => {
    sendWindowEvent(resolveMainWindow(), "documentChanged", event);
  });

  registerVoidIpc("listManuscriptDocuments", resolveMainWindow, async () => {
    // Return portable paths for readable manuscript documents in the active project.
    try {
      return { outcome: "success", documents: await runtime.listManuscriptDocuments() };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });

  registerInputIpc("readManuscriptDocument", resolveMainWindow, async (_window, relativePath) => {
    // Read one manuscript document together with its current revision hash.
    try {
      const { summary, content } = await runtime.readManuscriptDocument(relativePath);
      return {
        outcome: "success",
        relativePath: summary.relativePath,
        content,
        revision: summary.contentHash,
      };
    } catch (error) {
      return { outcome: "error", error: toDesktopOperationError(error) };
    }
  });
}
