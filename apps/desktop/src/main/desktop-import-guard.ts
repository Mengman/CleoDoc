import { dialog, type BrowserWindow } from "electron";

import type { DesktopProjectRuntime } from "./desktop-project-runtime.js";

/**
 * Ask before a project switch or an application quit can abort a running material import.
 * 1. Allow the operation immediately while no tracked import is still running.
 * 2. Present one blocking native question whose default and cancel action keep the current state.
 * 3. Return true only when the user chose to interrupt the running import.
 */
export async function confirmMaterialImportInterruption(
  window: BrowserWindow,
  runtime: DesktopProjectRuntime,
  action: "switch" | "quit",
): Promise<boolean> {
  if (!runtime.hasRunningMaterialImports()) return true;
  const quitting = action === "quit";
  const response = await dialog.showMessageBox(window, {
    type: "question",
    title: "导入任务正在进行",
    message: quitting ? "退出 CleoDoc 会中止当前导入任务。" : "切换或关闭项目会中止当前导入任务。",
    detail: "已导入的资料可能只建立了部分索引，失败的资料可以在导入历史中清理。",
    buttons: quitting ? ["保持运行", "退出并中止"] : ["保持当前项目", "仍要切换"],
    defaultId: 0,
    cancelId: 0,
  });
  return response.response === 1;
}
