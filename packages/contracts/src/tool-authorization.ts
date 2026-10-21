export type ToolApprovalChoice = "allow_once" | "reject" | "allow_until_exit";

export interface ToolApprovalRequest {
  readonly requestId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly message: string;
}

export type ToolApprovalHandler = (
  request: ToolApprovalRequest,
  signal: AbortSignal,
) => Promise<ToolApprovalChoice>;
