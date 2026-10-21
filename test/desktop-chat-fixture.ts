import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { createFauxCore } from "@earendil-works/pi-ai";
import { TEST_MATERIAL_OPTIONS } from "./runtime-options.js";
import {
  AppStateService,
  SoftwareConfigService,
  type SoftwareConfig,
} from "../packages/config/src/index.js";
import type { ProjectRuntime } from "../packages/project/src/index.js";
import type { ProjectDatabase } from "../packages/database/src/index.js";
import type { SendDesktopChatMessageInput } from "../apps/desktop/src/shared/desktop-api.js";
import { DesktopProjectRuntime } from "../apps/desktop/src/main/desktop-project-runtime.js";
import { DesktopChatService } from "../apps/desktop/src/main/desktop-chat-service.js";
import { openDesktopChat } from "../apps/desktop/src/main/desktop-chat-runtime.js";

export interface DesktopChatFixture {
  readonly root: string;
  readonly directory: string;
  readonly config: SoftwareConfig;
  readonly runtime: DesktopProjectRuntime;
  readonly desktop: DesktopChatService;
  readonly faux: ReturnType<typeof createFauxCore>;
  readonly project: ProjectRuntime<ProjectDatabase>;
  readonly projectId: string;
  command(sessionId: string, prompt?: string): SendDesktopChatMessageInput;
  close(): Promise<void>;
}

export async function createDesktopChatFixture(
  options: { webAccess?: ExtensionFactory; webEnabled?: boolean; agentDir?: string } = {},
): Promise<DesktopChatFixture> {
  // Assemble the production desktop project and chat adapters with only model inference faked.
  // 1. Isolate configuration, SQLite, document storage and application state.
  // 2. Use the same native-session factory and tool approval bridge as the real entry point.
  // 3. Expose user commands and domain facts for functional assertions.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-desktop-chat-"));
  const config = (
    await new SoftwareConfigService({
      environment: { CLEODOC_HOME: path.join(root, "home") },
    }).load()
  ).config;
  config.agent.compaction = { enabled: false, reserveTokens: 512, keepRecentTokens: 128 };
  config.web.enabled = options.webEnabled ?? options.webAccess !== undefined;
  const faux = createFauxCore({
    provider: "openai-compatible",
    models: [{ id: config.llm.selectedModel! }],
    tokensPerSecond: 0,
  });
  let project: ProjectRuntime<ProjectDatabase>;
  const runtime: DesktopProjectRuntime = new DesktopProjectRuntime({
    busyTimeoutMs: 5000,
    materials: TEST_MATERIAL_OPTIONS,
    appStateService: new AppStateService({ CLEODOC_HOME: path.join(root, "home") }),
    openChat: async (opened) => {
      // Assemble production chat with deterministic credentials, tools and fake inference.
      project = opened;
      return openDesktopChat(opened, {
        agentDir: options.agentDir ?? path.join(root, "pi"),
        webAccessPlugin: options.webAccess,
        approvals: desktop.approvals,
        getConfig: () => config,
        readApiKey: async () => "test-only-desktop-chat-key",
        readSystemInstructions: async () => "你是 CleoDoc 主笔。",
        streamSimple: (model, context, options) => faux.streamSimple(model, context, options),
      });
    },
  });
  const desktop: DesktopChatService = new DesktopChatService(runtime);
  const directory = path.join(root, "project");
  await runtime.create(directory);
  const fixture = {
    root,
    directory,
    config,
    runtime,
    desktop,
    faux,
    get project() {
      return project;
    },
    get projectId() {
      return project.project.manifest.id;
    },
    command(sessionId: string, prompt = "继续"): SendDesktopChatMessageInput {
      return { projectId: project.project.manifest.id, sessionId, requestId: randomUUID(), prompt };
    },
  };
  return {
    ...fixture,
    async close(): Promise<void> {
      // Release project resources before deleting only this fixture's verified temporary root.
      await runtime.dispose();
      if (
        path.dirname(root) !== path.resolve(tmpdir()) ||
        !path.basename(root).startsWith("cleodoc-desktop-chat-")
      )
        throw new Error("Unexpected fixture cleanup target");
      await rm(root, { recursive: true, force: true });
    },
    get project() {
      return project;
    },
    get projectId() {
      return project.project.manifest.id;
    },
  };
}
