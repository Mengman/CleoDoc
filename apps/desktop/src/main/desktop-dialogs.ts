import { dialog, type BrowserWindow } from "electron";

export interface DesktopDialogHost {
  selectOpenProjectDirectory(
    window: BrowserWindow,
    defaultPath: string | null,
  ): Promise<string | null>;
  selectCreateProjectDirectory(
    window: BrowserWindow,
    defaultPath: string | null,
  ): Promise<string | null>;
  selectImportMaterialFile(
    window: BrowserWindow,
    defaultPath: string | null,
  ): Promise<string | null>;
  confirmMaterialDeletion(window: BrowserWindow, title: string): Promise<boolean>;
  showError(window: BrowserWindow, title: string, message: string): Promise<void>;
}

export function createElectronDialogHost(): DesktopDialogHost {
  // Wrap Electron's native system dialogs behind an injectable main-process port.
  // 1. Expose directory and file pickers for project and material selection.
  // 2. Expose destructive confirmation dialogs for material deletion.
  // 3. Expose native error message boxes without coupling IPC registration to Electron dialogs.
  return {
    async selectOpenProjectDirectory(window, defaultPath) {
      // Prompt the user to choose an existing project directory.
      const selection = await dialog.showOpenDialog(window, {
        title: "打开 CleoDoc 项目",
        buttonLabel: "打开项目",
        properties: ["openDirectory"],
        ...(defaultPath === null ? {} : { defaultPath }),
      });
      return selection.canceled ? null : (selection.filePaths[0] ?? null);
    },
    async selectCreateProjectDirectory(window, defaultPath) {
      // Prompt the user to choose or create an empty directory for a new project.
      const selection = await dialog.showOpenDialog(window, {
        title: "新建 CleoDoc 项目",
        buttonLabel: "在此创建项目",
        properties: ["openDirectory", "createDirectory"],
        ...(defaultPath === null ? {} : { defaultPath }),
      });
      return selection.canceled ? null : (selection.filePaths[0] ?? null);
    },
    async selectImportMaterialFile(window, defaultPath) {
      // Prompt the user to choose one supported TXT or Markdown material file.
      const selection = await dialog.showOpenDialog(window, {
        title: "导入创作资料",
        buttonLabel: "导入资料",
        properties: ["openFile"],
        filters: [{ name: "文本与 Markdown", extensions: ["txt", "md", "markdown"] }],
        ...(defaultPath === null ? {} : { defaultPath }),
      });
      return selection.canceled ? null : (selection.filePaths[0] ?? null);
    },
    async confirmMaterialDeletion(window, title) {
      // Confirm permanent deletion of a material file and its derived indexes.
      const confirmation = await dialog.showMessageBox(window, {
        type: "warning",
        title: "删除资料",
        message: `确定删除资料“${title}”？`,
        detail: "资料文件、索引和 Embedding 将一并删除。",
        buttons: ["删除资料", "取消"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      return confirmation.response === 0;
    },
    async showError(window, title, message) {
      await dialog.showMessageBox(window, { type: "error", title, message });
    },
  };
}
