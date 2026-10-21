import type { ResourceLoader } from "@earendil-works/pi-coding-agent";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import {
  createFauxCore,
  InMemoryCredentialStore,
  InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  VERSION,
  type ExtensionFactory,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";

export const PI_VALIDATION_VERSION = "1.3.0";
export const VALIDATION_SYSTEM_PROMPT = "你是 CleoDoc 主笔验证宿主。只处理本次明确选择的材料。";

export async function createValidationHost(options: {
  root: string;
  extensions?: ExtensionFactory[];
  tools?: ToolDefinition[];
  builtinTools?: string[];
  manager?: SessionManager;
  cwd?: string;
  resources?: (settings: SettingsManager, agentDir: string) => Promise<ResourceLoader>;
}) {
  // Assemble a fake-backed SDK host without reading user configuration or credentials.
  // 1. Create isolated directories and in-memory model, credential, and settings stores.
  // 2. Register a deterministic provider and disable automatic resource discovery.
  // 3. Create and bind one native AgentSession with an explicit tool allowlist.
  if (VERSION !== PI_VALIDATION_VERSION) throw new Error(`Unexpected pi SDK version: ${VERSION}`);
  const cwd = options.cwd ?? path.join(options.root, "project");
  const agentDir = path.join(options.root, "agent");
  const sessionDir = path.join(cwd, ".cleo", "sessions");
  await mkdir(options.root, { recursive: true });
  await Promise.all([mkdir(cwd, { recursive: true }), mkdir(agentDir, { recursive: true })]);
  const faux = createFauxCore({
    provider: "cleodoc-m0",
    api: "cleodoc-m0",
    models: [{ id: "m0-fake", contextWindow: 32768, maxTokens: 4096 }],
    tokensPerSecond: Number.POSITIVE_INFINITY,
  });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
    modelsPath: null,
    refreshOnCreate: false,
    allowModelNetwork: false,
  });
  modelRuntime.registerProvider("cleodoc-m0", {
    api: faux.api,
    apiKey: "m0-fake-credential",
    models: [...faux.models],
    streamSimple: faux.streamSimple,
  });
  const model = modelRuntime.getModel("cleodoc-m0", "m0-fake");
  if (model === undefined) throw new Error("The validation model was not registered.");
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 64 },
    retry: { enabled: false },
  });
  const resourceLoader =
    options.resources === undefined
      ? new DefaultResourceLoader({
          cwd,
          agentDir,
          settingsManager,
          noExtensions: true,
          noSkills: true,
          noPromptTemplates: true,
          noThemes: true,
          noContextFiles: true,
          systemPrompt: VALIDATION_SYSTEM_PROMPT,
          appendSystemPromptOverride: () => [],
          extensionFactories: options.extensions ?? [],
        })
      : await options.resources(settingsManager, agentDir);
  await resourceLoader.reload();
  const extensionsResult = resourceLoader.getExtensions();
  if (extensionsResult.errors.length > 0) {
    throw new Error(`Validation extensions failed: ${JSON.stringify(extensionsResult.errors)}`);
  }
  const manager = options.manager ?? SessionManager.create(cwd, sessionDir);
  const { session, modelFallbackMessage } = await createAgentSession({
    cwd,
    agentDir,
    model,
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager: manager,
    thinkingLevel: "off",
    tools: [
      ...(options.builtinTools ?? ["read"]),
      ...(options.tools ?? []).map((tool) => tool.name),
    ],
    customTools: options.tools ?? [],
  });
  try {
    if (modelFallbackMessage !== undefined) throw new Error(modelFallbackMessage);
    await session.bindExtensions({ mode: "json" });
    return { session, manager, faux, resourceLoader, cwd, agentDir, sessionDir };
  } catch (error) {
    session.dispose();
    throw error;
  }
}

export type ValidationHost = Awaited<ReturnType<typeof createValidationHost>>;

export async function closeValidationHost(host: ValidationHost): Promise<void> {
  // Wait for SDK work to settle before releasing the validation session.
  try {
    await host.session.abort();
    await host.session.waitForIdle();
  } finally {
    host.session.dispose();
  }
}
