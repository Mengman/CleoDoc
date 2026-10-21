import { AppError } from "../../../../packages/contracts/src/index.js";
import type { ParsedArguments } from "../arguments.js";
import type { CliCommandContext } from "./command-context.js";

export async function runConversationCommand(
  _parsed: ParsedArguments,
  _context: CliCommandContext,
): Promise<void> {
  void _parsed;
  void _context;
  throw new AppError("FEATURE_UNAVAILABLE", "CLI 聊天功能已停用，请使用后续接入 pi 的 Desktop。 ");
}
