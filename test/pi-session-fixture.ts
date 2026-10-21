import { mkdir } from "node:fs/promises";
import path from "node:path";
import {
  createFauxCore,
  InMemoryCredentialStore,
  InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionFactory,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { AgentRunInput } from "../packages/contracts/src/index.js";
import { createSessionResourceLoader } from "../packages/agent/src/session-resources.js";

export interface PiSessionFixture {
  readonly session: AgentSession;
  readonly manager: SessionManager;
  readonly faux: ReturnType<typeof createFauxCore>;
}

export async function createPiSessionFixture(options: {
  root: string;
  cwd: string;
  extensions?: ExtensionFactory[];
  tools?: ToolDefinition[];
  manager?: SessionManager;
  getInstructions?: () => AgentRunInput["instructions"];
}): Promise<PiSessionFixture> {
  // Create a native session for tool and instruction tests with no remote inference.
  // 1. Isolate the model, credential and settings stores in memory.
  // 2. Reuse production resource isolation with explicit instructions and tools.
  // 3. Bind native extensions and return only the test controls still used by callers.
  const agentDir = path.join(options.root, "agent");
  await Promise.all([
    mkdir(options.cwd, { recursive: true }),
    mkdir(agentDir, { recursive: true }),
  ]);
  const faux = createFauxCore({
    provider: "cleodoc-test",
    api: "cleodoc-test",
    models: [{ id: "test-model", contextWindow: 32768, maxTokens: 4096 }],
    tokensPerSecond: Number.POSITIVE_INFINITY,
  });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  modelRuntime.registerProvider("cleodoc-test", {
    api: faux.api,
    apiKey: "test-only-credential",
    models: [...faux.models],
    streamSimple: faux.streamSimple,
  });
  const model = modelRuntime.getModel("cleodoc-test", "test-model");
  if (model === undefined) throw new Error("The test model was not registered.");
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 64 },
    retry: { enabled: false },
  });
  const resourceLoader = await createSessionResourceLoader({
    cwd: options.cwd,
    agentDir,
    settingsManager,
    extensions: options.extensions,
    getInstructions: options.getInstructions ?? (() => ({ system: "你是测试主笔。", project: "" })),
  });
  const manager =
    options.manager ??
    SessionManager.create(options.cwd, path.join(options.cwd, ".cleo", "sessions"));
  const tools = options.tools ?? [];
  const { session, modelFallbackMessage } = await createAgentSession({
    cwd: options.cwd,
    agentDir,
    model,
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager: manager,
    thinkingLevel: "off",
    tools: tools.map((tool) => tool.name),
    customTools: tools,
  });
  try {
    if (modelFallbackMessage !== undefined) throw new Error(modelFallbackMessage);
    await session.bindExtensions({ mode: "json" });
    return { session, manager, faux };
  } catch (error) {
    session.dispose();
    throw error;
  }
}
