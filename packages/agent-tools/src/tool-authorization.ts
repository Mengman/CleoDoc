import { randomUUID } from "node:crypto";

import {
  AppError,
  type ToolApprovalChoice,
  type ToolApprovalHandler,
  type ToolApprovalRequest,
} from "../../contracts/src/index.js";

export interface ToolAuthorizationExtension<Args = unknown> {
  readonly args: Args;
  readonly authorizationMessageTemplate: string;
  getAuthKey(): string;
}

export class ApplicationApprovals {
  private readonly allowed = new Set<string>();

  constructor(private readonly requestApproval: ToolApprovalHandler) {}

  async authorize(
    call: Omit<ToolApprovalRequest, "requestId" | "message">,
    extension: ToolAuthorizationExtension,
    signal: AbortSignal,
  ): Promise<void> {
    // Reuse only explicit grants for the exact project, tool and developer-defined scope.
    // 1. Validate the developer's key and template before consulting the in-memory cache.
    // 2. Request an uncached decision with a unique correlation ID and cancellation signal.
    // 3. Cache only a live allow-until-exit decision; never cache refusal or cancellation.
    signal.throwIfAborted();
    const authKey = extension.getAuthKey();
    if (typeof authKey !== "string" || authKey.trim() === "")
      throw new AppError("TOOL_EXECUTION_FAILED", "工具没有提供有效的授权范围。");
    const message = renderAuthorizationMessage(extension);
    const key = JSON.stringify([call.projectId, call.toolName, authKey]);
    if (this.allowed.has(key)) return;
    const request = { ...call, requestId: randomUUID(), message };
    const decision = await waitForDecision(this.requestApproval, request, signal);
    signal.throwIfAborted();
    if (decision === "reject")
      throw new AppError("TOOL_AUTHORIZATION_DENIED", "用户拒绝了本次工具操作。");
    if (decision !== "allow_once" && decision !== "allow_until_exit")
      throw new AppError("TOOL_EXECUTION_FAILED", "工具授权决定无效。");
    if (decision === "allow_until_exit") this.allowed.add(key);
  }
}

function renderAuthorizationMessage(extension: ToolAuthorizationExtension): string {
  // Fill declared placeholders from the validated call rather than model-written approval text.
  // 1. Require a developer template and an object containing this call's business parameters.
  // 2. Render only present scalar fields, quoting strings so names cannot forge extra lines.
  // 3. Reject malformed templates before asking the user or executing the tool.
  const template = extension.authorizationMessageTemplate;
  if (
    typeof template !== "string" ||
    template.trim() === "" ||
    extension.args === null ||
    typeof extension.args !== "object"
  )
    throw new AppError("TOOL_EXECUTION_FAILED", "工具授权消息配置无效。");
  const args = extension.args as Record<string, unknown>;
  const message = template.replace(/\{([^{}]+)\}/gu, (_placeholder, field: string) => {
    // Render one declared scalar parameter without allowing names to forge extra message lines.
    const value = Object.hasOwn(args, field) ? args[field] : undefined;
    if (
      value === undefined ||
      value === null ||
      !["string", "number", "boolean"].includes(typeof value)
    )
      throw new AppError("TOOL_EXECUTION_FAILED", "工具授权模板引用了无效参数。");
    return JSON.stringify(value);
  });
  if (/[{}]/u.test(template.replace(/\{[^{}]+\}/gu, "")))
    throw new AppError("TOOL_EXECUTION_FAILED", "工具授权模板格式无效。");
  return message;
}

function waitForDecision(
  handler: ToolApprovalHandler,
  request: ToolApprovalRequest,
  signal: AbortSignal,
): Promise<ToolApprovalChoice> {
  // End approval waiting on cancellation even when a UI bridge answers late or never answers.
  return new Promise((resolve, reject) => {
    // Settle this request on an answer, failure or cancellation.
    const cancel = (): void => reject(new AppError("GENERATION_CANCELLED", "工具授权已取消。"));
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
    void Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return handler(request, signal);
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel));
  });
}
