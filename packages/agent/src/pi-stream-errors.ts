import {
  isContextOverflow,
  type AssistantMessage,
  type Model,
  type Api,
} from "@earendil-works/pi-ai";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { StreamFn } from "@earendil-works/pi-agent-core";

import { AppError } from "../../contracts/src/index.js";

export function providerFailure(message = ""): AppError {
  // Classify upstream failures without forwarding raw bodies, addresses or credentials.
  if (
    /401|403|unauthori[sz]ed|authentication|invalid.?api.?key|PROVIDER_AUTH_ERROR/iu.test(message)
  )
    return new AppError("PROVIDER_AUTH_ERROR", "模型服务认证失败，请检查所选供应商的 API Key。");
  if (/429|rate.?limit|PROVIDER_RATE_LIMITED/iu.test(message))
    return new AppError("PROVIDER_RATE_LIMITED", "模型服务请求过于频繁，请稍后重试。");
  if (/context.{0,20}(?:length|window|limit)|PROVIDER_CONTEXT_LIMIT/iu.test(message))
    return new AppError("PROVIDER_CONTEXT_LIMIT", "模型上下文超出限制，请先压缩当前 Session。");
  if (/timeout|timed.?out|PROVIDER_TIMEOUT/iu.test(message))
    return new AppError("PROVIDER_TIMEOUT", "模型请求超时，请稍后重试。");
  return new AppError("PROVIDER_UNAVAILABLE", "所选模型服务暂时不可用，请检查配置或稍后重试。");
}

export function sanitizePiStreamErrors(
  source: StreamFn,
): (...args: Parameters<StreamFn>) => AssistantMessageEventStream {
  // Sanitize provider failures before pi persists them, retaining native request behavior.
  // 1. Call the original transport with unchanged options and cancellation.
  // 2. Preserve native events and partial content, replacing only error text.
  // 3. Normalize thrown transport failures and always finish the forwarding stream.
  return (model, context, options) => {
    // Return the native stream immediately while forwarding its asynchronous events.
    // 1. Preserve the transport's own cancellation, deadlines and token limits.
    // 2. Replace terminal error text without discarding generated content or usage.
    // 3. Convert failures without a native event into a safe terminal event.
    const output = new AssistantMessageEventStream();
    void forward();
    return output;

    async function forward(): Promise<void> {
      // Forward native events with safe error messages and preserve context overflow detection.
      // 1. Pass the request options unchanged to the original provider.
      // 2. Sanitize native errors without replacing their content or metadata.
      // 3. Convert thrown failures to native events and close the output stream.
      try {
        const stream = await source(model, context, options);
        for await (const event of stream) {
          if (event.type === "error") {
            const failure = isContextOverflow(event.error, model.contextWindow)
              ? providerFailure("context_length_exceeded")
              : providerFailure(event.error.errorMessage);
            output.push({
              ...event,
              error: {
                ...event.error,
                errorMessage: safeErrorMessage(failure, event.reason === "aborted"),
              },
            });
          } else output.push(event);
        }
      } catch (error) {
        const failure = providerFailure(error instanceof Error ? error.message : "");
        const aborted = options?.signal?.aborted === true;
        output.push({
          type: "error",
          reason: aborted ? "aborted" : "error",
          error: failedMessage(model, failure, aborted),
        });
      } finally {
        output.end();
      }
    }
  };
}

function safeErrorMessage(failure: AppError, aborted: boolean): string {
  return aborted
    ? "GENERATION_CANCELLED: 操作已取消。"
    : `${failure.code}: ${failure.code === "PROVIDER_CONTEXT_LIMIT" ? "context_length_exceeded. " : ""}${failure.message}`;
}

function failedMessage(model: Model<Api>, failure: AppError, aborted: boolean): AssistantMessage {
  // Build a terminal message only when the transport supplied no native error event.
  // 1. Retain the selected model identity and native cancellation outcome.
  // 2. Store safe error text with empty content and zero usage because none was supplied.
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    timestamp: Date.now(),
    stopReason: aborted ? "aborted" : "error",
    errorMessage: safeErrorMessage(failure, aborted),
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}
