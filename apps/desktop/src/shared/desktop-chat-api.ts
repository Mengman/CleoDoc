import { z } from "zod";
import { operationErrorSchema } from "../../../../packages/contracts/src/index.js";

export const desktopProjectChatInputSchema = z.object({ projectId: z.uuid() }).strict();
export const desktopSessionInputSchema = desktopProjectChatInputSchema
  .extend({ sessionId: z.uuid() })
  .strict();
export const desktopSessionOperationInputSchema = desktopSessionInputSchema
  .extend({ requestId: z.uuid() })
  .strict();
export const renameDesktopSessionInputSchema = desktopSessionInputSchema
  .extend({ title: z.string().trim().min(1).max(200) })
  .strict();
export const sendDesktopChatMessageInputSchema = desktopSessionOperationInputSchema
  .extend({ prompt: z.string().trim().min(1).max(100_000) })
  .strict();

export const desktopSessionItemSchema = z
  .object({
    id: z.uuid(),
    title: z.string().nullable(),
    firstMessage: z.string().optional(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    messageCount: z.number().int().nonnegative(),
  })
  .strict();

export const desktopSessionMessageSchema = z
  .object({
    type: z.literal("message"),
    id: z.string().min(1),
    parentId: z.string().nullable(),
    createdAt: z.iso.datetime(),
    role: z.enum(["user", "assistant", "tool"]),
    text: z.string(),
    reasoning: z.string().optional(),
    toolCalls: z
      .array(
        z
          .object({
            id: z.string(),
            name: z.string(),
            arguments: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .optional(),
    toolCallId: z.string().optional(),
    toolName: z.string().optional(),
    isError: z.boolean().optional(),
    details: z.unknown().optional(),
    providerId: z.string().optional(),
    modelId: z.string().optional(),
    stopReason: z.string().optional(),
    errorMessage: z.string().optional(),
    usage: z
      .object({
        inputTokens: z.number().nonnegative(),
        outputTokens: z.number().nonnegative(),
        totalTokens: z.number().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const desktopSessionEntrySchema = z.discriminatedUnion("type", [
  desktopSessionMessageSchema,
  z
    .object({
      type: z.literal("compaction"),
      id: z.string().min(1),
      parentId: z.string().nullable(),
      createdAt: z.iso.datetime(),
      summary: z.string(),
      tokensBefore: z.number().nonnegative(),
      firstKeptEntryId: z.string(),
    })
    .strict(),
]);
const errorResult = z.object({ outcome: z.literal("error"), error: operationErrorSchema }).strict();
export const desktopSessionListResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      sessions: z.array(desktopSessionItemSchema),
      invalid: z.array(z.object({ fileName: z.string(), message: z.string() }).strict()),
    })
    .strict(),
  errorResult,
]);
export const desktopSessionCreateResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), session: desktopSessionItemSchema }).strict(),
  errorResult,
]);
export const desktopSessionHistoryResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), entries: z.array(desktopSessionEntrySchema) }).strict(),
  errorResult,
]);
export const desktopSessionActionResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success") }).strict(),
  errorResult,
]);
export const desktopChatCancelResultSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("success"), cancelled: z.boolean() }).strict(),
  errorResult,
]);
export const sendDesktopChatMessageResultSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("success"),
      sessionId: z.uuid(),
      status: z.enum(["completed", "cancelled"]),
      text: z.string(),
    })
    .strict(),
  errorResult,
]);

export const desktopToolApprovalChoiceSchema = z.enum(["reject", "allow_once", "allow_until_exit"]);
export const resolveDesktopToolApprovalInputSchema = desktopSessionInputSchema
  .extend({ approvalId: z.uuid(), choice: desktopToolApprovalChoiceSchema })
  .strict();
const eventScope = { projectId: z.uuid(), sessionId: z.uuid(), requestId: z.uuid() };
const compactionReason = z.enum(["manual", "threshold", "overflow"]);
export const desktopChatMessageEventSchema = z.discriminatedUnion("type", [
  z.object({ ...eventScope, type: z.literal("text-delta"), text: z.string() }).strict(),
  z.object({ ...eventScope, type: z.literal("reasoning-delta"), text: z.string() }).strict(),
  z
    .object({
      ...eventScope,
      type: z.literal("tool-start"),
      toolCallId: z.string(),
      toolName: z.string(),
    })
    .strict(),
  z
    .object({
      ...eventScope,
      type: z.literal("tool-end"),
      toolCallId: z.string(),
      toolName: z.string(),
      isError: z.boolean(),
    })
    .strict(),
  z
    .object({ ...eventScope, type: z.literal("compaction-start"), reason: compactionReason })
    .strict(),
  z
    .object({
      ...eventScope,
      type: z.literal("compaction-end"),
      reason: compactionReason,
      succeeded: z.boolean(),
    })
    .strict(),
  z
    .object({
      ...eventScope,
      type: z.literal("tool-approval-requested"),
      approvalId: z.uuid(),
      toolCallId: z.string(),
      toolName: z.string(),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({ ...eventScope, type: z.literal("tool-approval-ended"), approvalId: z.uuid() })
    .strict(),
]);

export type DesktopProjectChatInput = z.infer<typeof desktopProjectChatInputSchema>;
export type DesktopSessionInput = z.infer<typeof desktopSessionInputSchema>;
export type DesktopSessionOperationInput = z.infer<typeof desktopSessionOperationInputSchema>;
export type RenameDesktopSessionInput = z.infer<typeof renameDesktopSessionInputSchema>;
export type DesktopSessionItem = z.infer<typeof desktopSessionItemSchema>;
export type DesktopSessionMessage = z.infer<typeof desktopSessionMessageSchema>;
export type DesktopSessionEntry = z.infer<typeof desktopSessionEntrySchema>;
export type DesktopSessionListResult = z.infer<typeof desktopSessionListResultSchema>;
export type DesktopSessionHistoryResult = z.infer<typeof desktopSessionHistoryResultSchema>;
export type DesktopSessionCreateResult = z.infer<typeof desktopSessionCreateResultSchema>;
export type DesktopSessionActionResult = z.infer<typeof desktopSessionActionResultSchema>;
export type DesktopChatCancelResult = z.infer<typeof desktopChatCancelResultSchema>;
export type SendDesktopChatMessageInput = z.infer<typeof sendDesktopChatMessageInputSchema>;
export type SendDesktopChatMessageResult = z.infer<typeof sendDesktopChatMessageResultSchema>;
export type DesktopChatMessageEvent = z.infer<typeof desktopChatMessageEventSchema>;
export type DesktopToolApprovalChoice = z.infer<typeof desktopToolApprovalChoiceSchema>;
export type ResolveDesktopToolApprovalInput = z.infer<typeof resolveDesktopToolApprovalInputSchema>;
