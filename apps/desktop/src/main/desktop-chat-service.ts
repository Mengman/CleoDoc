import { AppError } from "../../../../packages/contracts/src/index.js";
import type {
  DesktopChatMessageEvent,
  ResolveDesktopToolApprovalInput,
  SendDesktopChatMessageInput,
} from "../shared/desktop-api.js";

export interface DesktopChatResult {
  readonly conversation: { readonly id: string; readonly title: string | null };
  readonly messages: readonly [DesktopTurnMessage<"user">, DesktopTurnMessage<"assistant">];
}

interface DesktopTurnMessage<Role extends "user" | "assistant"> {
  readonly id: string;
  readonly role: Role;
  readonly content: string;
  readonly reasoningContent?: string;
  readonly sequence: number;
  readonly createdAt: string;
}

export class DesktopChatService {
  async createConversation(_prompt: string): Promise<DesktopChatResult["conversation"]> {
    void _prompt;
    throw unavailable();
  }

  async send(
    _input: SendDesktopChatMessageInput,
    _emitEvent: (event: DesktopChatMessageEvent) => void,
  ): Promise<DesktopChatResult> {
    void _input;
    void _emitEvent;
    throw unavailable();
  }

  resolveToolApproval(_input: ResolveDesktopToolApprovalInput): boolean {
    void _input;
    return false;
  }
}

function unavailable(): AppError {
  return new AppError(
    "FEATURE_UNAVAILABLE",
    "聊天存储已切换为 pi Session，Desktop 聊天入口将在 M5 接入。",
  );
}
