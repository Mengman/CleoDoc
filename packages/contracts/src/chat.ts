export interface ModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
}

export interface SessionSummary {
  readonly id: string;
  readonly title: string | null;
  readonly firstMessage?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messageCount: number;
}

export interface SessionList {
  readonly sessions: SessionSummary[];
  readonly invalid: { fileName: string; message: string }[];
}

export interface SessionHistoryMessage {
  readonly type: "message";
  readonly id: string;
  readonly parentId: string | null;
  readonly createdAt: string;
  readonly role: "user" | "assistant" | "tool";
  readonly text: string;
  readonly reasoning?: string;
  readonly toolCalls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: Readonly<Record<string, unknown>>;
  }[];
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly details?: unknown;
  readonly providerId?: string;
  readonly modelId?: string;
  readonly stopReason?: string;
  readonly errorMessage?: string;
  readonly usage?: ModelUsage;
}

export interface SessionHistoryCompaction {
  readonly type: "compaction";
  readonly id: string;
  readonly parentId: string | null;
  readonly createdAt: string;
  readonly summary: string;
  readonly tokensBefore: number;
  readonly firstKeptEntryId: string;
}

export type SessionHistoryEntry = SessionHistoryMessage | SessionHistoryCompaction;

export type ChatEvent = { readonly projectId: string; readonly sessionId: string } & (
  | { readonly type: "text-delta" | "reasoning-delta"; readonly text: string }
  | { readonly type: "tool-start"; readonly toolCallId: string; readonly toolName: string }
  | {
      readonly type: "tool-end";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly isError: boolean;
    }
  | { readonly type: "compaction-start"; readonly reason: "manual" | "threshold" | "overflow" }
  | {
      readonly type: "compaction-end";
      readonly reason: "manual" | "threshold" | "overflow";
      readonly succeeded: boolean;
    }
);

export interface AgentRunInput {
  readonly sessionId: string;
  readonly instructions: {
    readonly system: string;
    readonly project: string;
    readonly skills?: readonly string[];
  };
  readonly signal: AbortSignal;
  readonly onEvent?: (event: ChatEvent) => void;
}

export interface ChatRunResult {
  readonly sessionId: string;
  readonly status: "completed" | "cancelled";
  readonly text: string;
}

export interface AgentSessions {
  create(): SessionSummary;
  list(): Promise<SessionList>;
  rename(sessionId: string, title: string): Promise<void>;
  history(sessionId: string): Promise<SessionHistoryEntry[]>;
  prompt(input: AgentRunInput & { readonly text: string }): Promise<ChatRunResult>;
  compact(input: AgentRunInput): Promise<void>;
  close(): Promise<void>;
}
