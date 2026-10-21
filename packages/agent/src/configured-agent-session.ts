import {
  createAgentSession,
  SettingsManager,
  type AgentSession,
  type SessionManager,
  type ToolDefinition,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import type { AgentRunInput } from "../../contracts/src/index.js";
import { AppError } from "../../contracts/src/index.js";
import { createPiModel, type PiModelOptions } from "./pi-model.js";
import { createSessionResourceLoader } from "./session-resources.js";

export async function createConfiguredAgentSession(
  options: PiModelOptions & {
    readonly manager: SessionManager;
    readonly agentDir: string;
    readonly tools: readonly ToolDefinition[];
    readonly extensions?: {
      readonly factories: readonly ExtensionFactory[];
      readonly toolNames: readonly string[];
    };
    readonly getInstructions: () => AgentRunInput["instructions"];
  },
): Promise<AgentSession> {
  // Assemble one native session around the existing record, without a host wrapper.
  // 1. Prepare isolated native models, memory settings and explicit resources.
  // 2. Register only the project tools and retain native compaction behavior.
  // 3. Reject model fallback and bind the native runtime before returning it.
  const { runtime, model, thinkingLevel } = await createPiModel(options);
  const settingsManager = SettingsManager.inMemory({
    compaction: options.config.agent.compaction,
    retry: {
      enabled: false,
      provider: { maxRetries: 0, timeoutMs: options.config.llm.timeouts.connectionMs },
    },
    cacheWarming: "off",
  });
  const resourceLoader = await createSessionResourceLoader({
    cwd: options.manager.getCwd(),
    agentDir: options.agentDir,
    settingsManager,
    getInstructions: options.getInstructions,
    extensions: options.extensions?.factories,
  });
  const { session, modelFallbackMessage } = await createAgentSession({
    cwd: options.manager.getCwd(),
    agentDir: options.agentDir,
    model,
    modelRuntime: runtime,
    thinkingLevel,
    settingsManager,
    resourceLoader,
    sessionManager: options.manager,
    tools: [...options.tools.map((tool) => tool.name), ...(options.extensions?.toolNames ?? [])],
    customTools: [...options.tools],
  });
  try {
    if (
      modelFallbackMessage !== undefined ||
      session.model?.provider !== model.provider ||
      session.model.id !== model.id
    )
      throw new AppError("CONFIG_ERROR", "所选模型不可用，已拒绝 SDK 模型替换。");
    await session.bindExtensions({ mode: "json" });
    return session;
  } catch (error) {
    session.dispose();
    throw error;
  }
}
