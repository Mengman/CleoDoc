import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { AppError } from "../../../../packages/contracts/src/index.js";
import {
  desktopChannels,
  desktopChatMessageEventSchema,
  desktopProjectChatInputSchema,
  desktopSessionInputSchema,
  desktopSessionOperationInputSchema,
  renameDesktopSessionInputSchema,
  sendDesktopChatMessageInputSchema,
  resolveDesktopToolApprovalInputSchema,
  desktopSessionListResultSchema,
  desktopSessionCreateResultSchema,
  desktopSessionHistoryResultSchema,
  desktopSessionActionResultSchema,
  desktopChatCancelResultSchema,
  sendDesktopChatMessageResultSchema,
  type DesktopChatMessageEvent,
} from "../shared/desktop-api.js";
import type { DesktopChatService } from "./desktop-chat-service.js";
import { toDesktopOperationError } from "./desktop-project-runtime.js";

export function registerDesktopChatIpc(
  chat: DesktopChatService,
  requireWindow: (event: IpcMainInvokeEvent) => BrowserWindow,
): void {
  // Expose project-scoped session operations through the existing trusted main-window boundary.
  // 1. Validate every command and result at the transport boundary.
  // 2. Delegate session behavior directly to the desktop adapter and project use cases.
  // 3. Deliver validated stream and approval events only to the invoking window.
  const emitTo =
    (event: IpcMainInvokeEvent) =>
    (message: DesktopChatMessageEvent): void => {
      // Validate every event and deliver it only to its original trusted window.
      const window = requireWindow(event);
      if (!window.isDestroyed())
        window.webContents.send(
          desktopChannels.chatMessageEvent,
          desktopChatMessageEventSchema.parse(message),
        );
    };
  register(
    desktopChannels.listSessions,
    desktopProjectChatInputSchema,
    desktopSessionListResultSchema,
    async (input) => chat.listSessions(input.projectId),
  );
  register(
    desktopChannels.createSession,
    desktopProjectChatInputSchema,
    desktopSessionCreateResultSchema,
    (input) => ({ session: chat.createSession(input.projectId) }),
  );
  register(
    desktopChannels.getSessionHistory,
    desktopSessionInputSchema,
    desktopSessionHistoryResultSchema,
    async (input) => ({ entries: await chat.history(input.projectId, input.sessionId) }),
  );
  register(
    desktopChannels.renameSession,
    renameDesktopSessionInputSchema,
    desktopSessionActionResultSchema,
    async (input) => {
      await chat.rename(input.projectId, input.sessionId, input.title);
      return {};
    },
  );
  register(
    desktopChannels.sendChatMessage,
    sendDesktopChatMessageInputSchema,
    sendDesktopChatMessageResultSchema,
    (input, event) => chat.send(input, emitTo(event)),
  );
  register(
    desktopChannels.compactSession,
    desktopSessionOperationInputSchema,
    desktopSessionActionResultSchema,
    async (input, event) => {
      await chat.compact(input, emitTo(event));
      return {};
    },
  );
  register(
    desktopChannels.cancelChat,
    desktopSessionOperationInputSchema,
    desktopChatCancelResultSchema,
    async (input) => ({ cancelled: await chat.cancel(input) }),
  );
  register(
    desktopChannels.resolveToolApproval,
    resolveDesktopToolApprovalInputSchema,
    desktopSessionActionResultSchema,
    (input) => {
      if (!chat.resolveToolApproval(input))
        throw new AppError("VALIDATION_ERROR", "当前授权请求已失效。");
      return {};
    },
  );

  function register<Input>(
    channel: string,
    inputSchema: z.ZodType<Input>,
    resultSchema: z.ZodType,
    operation: (input: Input, event: IpcMainInvokeEvent) => object | Promise<object>,
  ): void {
    // Use the same caller checks and safe result envelope for every chat command.
    ipcMain.handle(channel, async (event, raw: unknown) => {
      // Validate the caller and normalize every command failure into the public result.
      requireWindow(event);
      try {
        const result = await operation(inputSchema.parse(raw), event);
        return resultSchema.parse({ outcome: "success", ...result });
      } catch (error) {
        return resultSchema.parse({
          outcome: "error",
          error: toDesktopOperationError(
            error instanceof z.ZodError
              ? new AppError("VALIDATION_ERROR", "对话请求或返回数据无效。", { cause: error })
              : error,
          ),
        });
      }
    });
  }
}
