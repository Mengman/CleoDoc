import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";
import type { z } from "zod";

import { desktopEventContracts, desktopInvokeContracts } from "../shared/desktop-ipc-contracts.js";

export type MainWindowResolver = () => BrowserWindow | null;

export interface DesktopWindowTarget {
  readonly isDestroyed: () => boolean;
  readonly webContents: {
    readonly send: (channel: string, payload: unknown) => void;
  };
}

export function requireMainWindow(
  event: IpcMainInvokeEvent,
  resolveMainWindow: MainWindowResolver,
): BrowserWindow {
  // Accept IPC only from the live primary window's main frame.
  const window = BrowserWindow.fromWebContents(event.sender);
  if (
    window === null ||
    window !== resolveMainWindow() ||
    window.isDestroyed() ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error("拒绝来自非 CleoDoc 主窗口的 IPC 请求。");
  }
  return window;
}

export function sendWindowEvent<K extends keyof typeof desktopEventContracts>(
  target: DesktopWindowTarget | null,
  key: K,
  payload: z.infer<(typeof desktopEventContracts)[K]["schema"]>,
): void {
  if (target === null || target.isDestroyed()) return;
  const contract = desktopEventContracts[key];
  target.webContents.send(contract.channel, contract.schema.parse(payload));
}

export function registerVoidIpc<K extends keyof typeof desktopInvokeContracts>(
  key: K,
  resolveMainWindow: MainWindowResolver,
  handler: (
    window: BrowserWindow,
  ) =>
    | z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>
    | Promise<z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>>,
): void {
  // Register a zero-argument IPC handler with caller and output schema validation.
  const contract = desktopInvokeContracts[key];
  ipcMain.handle(contract.channel, async (event) => {
    const window = requireMainWindow(event, resolveMainWindow);
    const result = await handler(window);
    return contract.output!.parse(result);
  });
}

export function registerInputIpc<K extends keyof typeof desktopInvokeContracts>(
  key: K,
  resolveMainWindow: MainWindowResolver,
  handler: (
    window: BrowserWindow,
    input: z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["input"]>>,
  ) =>
    | z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>
    | Promise<z.infer<NonNullable<(typeof desktopInvokeContracts)[K]["output"]>>>,
): void {
  // Register an input-taking IPC handler with caller, input, and output schema validation.
  const contract = desktopInvokeContracts[key];
  ipcMain.handle(contract.channel, async (event, rawInput: unknown) => {
    const window = requireMainWindow(event, resolveMainWindow);
    const input = contract.input!.parse(rawInput) as z.infer<
      NonNullable<(typeof desktopInvokeContracts)[K]["input"]>
    >;
    const result = await handler(window, input);
    return contract.output!.parse(result);
  });
}
