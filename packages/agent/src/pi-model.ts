import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import type { ThinkingLevel, StreamFn } from "@earendil-works/pi-agent-core";
import {
  InMemoryCredentialStore,
  InMemoryModelsStore,
  type Model,
  type Api,
} from "@earendil-works/pi-ai";
import { ModelRuntime, type ProviderConfig } from "@earendil-works/pi-coding-agent";

import type { ProviderApi, SoftwareConfig } from "@cleodoc/config";
import { AppError } from "@cleodoc/contracts";
import { sanitizePiStreamErrors } from "./pi-stream-errors.js";

export interface PiModel {
  readonly runtime: ModelRuntime;
  readonly model: Model<Api>;
  readonly thinkingLevel: ThinkingLevel;
}

export interface PiModelOptions {
  readonly config: SoftwareConfig;
  readonly readApiKey: (providerId: string) => Promise<string | undefined>;
  readonly streamSimple?: ProviderConfig["streamSimple"];
}

export async function createPiModel(options: PiModelOptions): Promise<PiModel> {
  // Create an isolated native runtime with memory-only models and credentials.
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  return configurePiModel(runtime, options);
}

export async function configurePiModel(
  runtime: ModelRuntime,
  options: PiModelOptions,
): Promise<PiModel> {
  // Update the selected provider and model without replacing the session or runtime.
  // 1. Validate the explicit selection, endpoint, capabilities and compaction budget.
  // 2. Resolve memory credentials and register an error-sanitizing native provider transport.
  // 3. Return the selected native model and reasoning preference.
  const {
    selectedProvider: providerId,
    selectedModel: modelId,
    providers,
    modelParameters,
  } = options.config.llm;
  if (providerId === null || modelId === null)
    throw new AppError("CONFIG_ERROR", "请先明确选择模型供应商和模型。");
  const provider = providers[providerId];
  const configured = provider?.models[modelId];
  if (provider === undefined || configured === undefined)
    throw new AppError("CONFIG_ERROR", "所选供应商或模型不在软件配置中。");
  const url = new URL(provider.baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username !== "" || url.password !== "")
    throw new AppError("CONFIG_ERROR", "模型服务地址需要使用 HTTP/HTTPS，且不能包含登录凭据。");
  if (
    modelParameters.reasoningEnabled &&
    (!configured.reasoningSupported ||
      (modelParameters.reasoningEffort !== undefined &&
        !configured.reasoningEfforts.includes(modelParameters.reasoningEffort)))
  )
    throw new AppError("CONFIG_ERROR", "所选模型不支持当前推理设置。");
  const compaction = options.config.agent.compaction;
  if (compaction.reserveTokens + compaction.keepRecentTokens >= configured.contextWindowTokens)
    throw new AppError("CONFIG_ERROR", "压缩预留与保留 Token 总量需要小于所选模型上下文窗口。");
  const apiKey = await readProviderKey(options.readApiKey, providerId);
  const source: StreamFn = options.streamSimple ?? resolveProtocolStream(provider.api);
  runtime.registerProvider(providerId, {
    name: provider.displayName,
    api: provider.api,
    baseUrl: provider.baseUrl,
    streamSimple: sanitizePiStreamErrors(source),
    models: [
      {
        id: modelId,
        name: configured.displayName,
        input: ["text"],
        reasoning: configured.reasoningSupported,
        contextWindow: configured.contextWindowTokens,
        maxTokens: configured.maxOutputTokens,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      },
    ],
  });
  await runtime.setRuntimeApiKey(providerId, apiKey);
  const model = runtime.getModel(providerId, modelId);
  if (model === undefined) throw new AppError("CONFIG_ERROR", "无法载入所选模型。");
  return {
    runtime,
    model,
    thinkingLevel: modelParameters.reasoningEnabled
      ? (modelParameters.reasoningEffort ?? "medium")
      : ("off" as const),
  };
}

export async function readProviderKey(
  readApiKey: (providerId: string) => Promise<string | undefined>,
  providerId: string,
): Promise<string> {
  // Resolve the explicitly selected credential without exposing adapter failures.
  let apiKey: string | undefined;
  try {
    apiKey = await readApiKey(providerId);
  } catch {
    throw new AppError("PROVIDER_AUTH_ERROR", "无法读取所选供应商的安全凭据。");
  }
  if (apiKey === undefined || apiKey.trim() === "")
    throw new AppError("PROVIDER_AUTH_ERROR", "请先为所选供应商设置 API Key。");
  return apiKey;
}

function resolveProtocolStream(api: ProviderApi): StreamFn {
  // Route each configured provider to its matching pi-ai protocol stream implementation.
  switch (api) {
    case "openai-completions":
      return openAICompletionsApi().streamSimple as StreamFn;
    case "openai-responses":
      return openAIResponsesApi().streamSimple as StreamFn;
    case "anthropic-messages":
      return anthropicMessagesApi().streamSimple as StreamFn;
    case "google-generative-ai":
      return googleGenerativeAIApi().streamSimple as StreamFn;
  }
}
