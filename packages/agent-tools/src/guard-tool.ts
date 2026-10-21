import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

import { AppError } from "../../contracts/src/index.js";
import type { ProjectRuntime } from "../../project/src/index.js";
import type { ApplicationApprovals, ToolAuthorizationExtension } from "./tool-authorization.js";

export type ProjectToolContext = Pick<
  ProjectRuntime,
  "project" | "signal" | "startTask" | "documents" | "materials"
>;

export type CleoDocTool<Schema extends TSchema, Details = unknown> = Omit<
  ToolDefinition<Schema, Details>,
  "prepareArguments"
> & {
  readonly prepareArguments?: (args: unknown) => unknown;
  readonly prepare?: (args: Static<Schema>) => Promise<Static<Schema>>;
} & (
    | { readonly requiresAuthorization: false }
    | {
        readonly requiresAuthorization: true;
        readonly createAuthorization: (
          args: Static<Schema>,
        ) => ToolAuthorizationExtension<Static<Schema>>;
      }
  );

export function guardTool<Schema extends TSchema, Details>(
  tool: CleoDocTool<Schema, Details>,
  runtime: ProjectToolContext,
  approvals: ApplicationApprovals,
): ToolDefinition<Schema, Details> {
  // Add policy to the native execute boundary, leaving dispatch and nested calls to pi.
  // 1. Revalidate and copy final parameters after all native tool_call hooks have run.
  // 2. Normalize the target and authorize exactly that immutable call snapshot.
  // 3. Execute through project-owned work and expose only safe application errors.
  if (typeof tool.requiresAuthorization !== "boolean")
    throw new AppError("TOOL_EXECUTION_FAILED", "工具没有声明授权策略。");
  const prepareArguments = tool.prepareArguments;
  return {
    ...tool,
    // Isolate native in-place normalization from the persisted assistant message.
    prepareArguments:
      prepareArguments === undefined
        ? undefined
        : (input) => prepareArguments(structuredClone(input)) as Static<Schema>,
    async execute(id, input, nativeSignal, onUpdate, context) {
      // Keep the actual side effect bound to the same checked parameters and project lifetime.
      // 1. Track the complete operation, including approval waiting, in ProjectRuntime.
      // 2. Validate both original and normalized snapshots before rendering authorization.
      // 3. Execute the native definition without allowing context.cwd to switch projects.
      try {
        return await runtime.startTask(async ({ signal: projectSignal }) => {
          // Freeze the final call before approval and do not consult mutable hook input again.
          // 1. Combine native and project cancellation for this operation.
          // 2. Validate and normalize the copied call, then obtain any required approval.
          // 3. Check cancellation immediately before the native operation starts.
          const signal =
            nativeSignal === undefined
              ? projectSignal
              : AbortSignal.any([projectSignal, nativeSignal]);
          signal.throwIfAborted();
          if (!Value.Check(tool.parameters, input)) throw invalidArguments();
          let args = structuredClone(input);
          if (tool.prepare !== undefined) args = await tool.prepare(args);
          if (!Value.Check(tool.parameters, args)) throw invalidArguments();
          freeze(args);
          if (tool.requiresAuthorization) {
            if (typeof tool.createAuthorization !== "function")
              throw new AppError("TOOL_EXECUTION_FAILED", "工具缺少授权配置。");
            await approvals.authorize(
              {
                projectId: runtime.project.manifest.id,
                sessionId: context.sessionManager.getSessionId(),
                toolCallId: id,
                toolName: tool.name,
              },
              tool.createAuthorization(args),
              signal,
            );
          }
          signal.throwIfAborted();
          return await tool.execute(id, args, signal, onUpdate, {
            ...context,
            cwd: runtime.project.root,
          });
        }).promise;
      } catch (error) {
        if (error instanceof AppError)
          throw new AppError(error.code, `${error.code}: ${error.message}`);
        if (runtime.signal.aborted || nativeSignal?.aborted)
          throw new AppError("GENERATION_CANCELLED", "GENERATION_CANCELLED: 工具操作已取消。");
        throw new AppError("TOOL_EXECUTION_FAILED", "TOOL_EXECUTION_FAILED: 工具执行失败。", {
          cause: error,
        });
      }
    },
  };
}

function invalidArguments(): AppError {
  return new AppError("VALIDATION_ERROR", "工具参数格式无效。");
}

function freeze(value: unknown): void {
  // Prevent an approval bridge or later asynchronous mutation from changing the executed snapshot.
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}
