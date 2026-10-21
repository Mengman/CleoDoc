import { SessionManager } from "@earendil-works/pi-coding-agent";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createFauxCore,
  type TranscriptContext,
  type SimpleStreamOptions,
  type Model,
  type Api,
} from "@earendil-works/pi-ai";
import { ApplicationApprovals, createProjectTools } from "../packages/agent-tools/src/index.js";
import { PiSessions } from "../packages/agent/src/index.js";
import {
  SoftwareConfigService,
  readSystemInstructions,
  type SoftwareConfig,
} from "../packages/config/src/index.js";
import type { ToolApprovalHandler } from "../packages/contracts/src/index.js";
import type { ProjectDatabase } from "../packages/database/src/index.js";
import { ChatService, ProjectService } from "../packages/project/src/index.js";
import { TEST_PROJECT_OPTIONS } from "./runtime-options.js";

export async function createChatFixture(
  approve: ToolApprovalHandler = async () => "reject",
  options: {
    nativeHttp?: boolean;
    idleTimeoutMs?: number;
    readApiKey?: (providerId: string) => Promise<string | undefined>;
  } = {},
): Promise<ChatFixture> {
  // Assemble production project use cases and pi adapters with a deterministic native fake transport.
  // 1. Isolate configuration, credentials, storage and approval scope in a temporary project.
  // 2. Retain the real model registration, session resources and native dispatch pipeline.
  // 3. Provide reopen and cleanup through the same project lifecycle used by production adapters.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m4-chat-"));
  const configuration = new SoftwareConfigService({
    environment: { CLEODOC_HOME: path.join(root, "home") },
  });
  const config = (await configuration.load()).config;
  config.llm.selectedProvider = "openai-compatible";
  config.llm.selectedModel = "writer";
  config.llm.providers = {
    "openai-compatible": {
      displayName: "M4 test provider",
      baseUrl: "http://127.0.0.1:1/v1",
      models: {
        writer: {
          displayName: "Test writer",
          contextWindowTokens: 32768,
          maxOutputTokens: 1024,
          reasoningSupported: true,
          reasoningEfforts: ["low", "medium", "high"],
        },
      },
    },
  };
  config.agent.compaction = { enabled: false, reserveTokens: 512, keepRecentTokens: 128 };
  const faux = createFauxCore({
    provider: "openai-compatible",
    models: [{ id: "writer", reasoning: true }],
    tokensPerSecond: 0,
  });
  const requests: {
    context: TranscriptContext;
    options: SimpleStreamOptions | undefined;
    model: Model<Api>;
  }[] = [];
  const credentials: { key: string | undefined } = { key: "m4-private-test-credential" };
  const approvals = new ApplicationApprovals(approve);
  const service = new ProjectService<
    ProjectDatabase,
    { chat: ChatService; agent: PiSessions; close(): Promise<void> }
  >({
    ...TEST_PROJECT_OPTIONS,
    openServices: async (runtime) => {
      // Bind project-owned use cases to the production SDK adapter without UI dependencies.
      // 1. Arrange explicit project inputs and isolated dependencies.
      // 2. Exercise the requested operation through its existing owner.
      // 3. Check the visible result and retained project facts.
      const agent = await PiSessions.open({
        root: runtime.project.root,
        projectId: runtime.project.manifest.id,
        signal: runtime.signal,
        getConfig: () => config,
        idleTimeoutMs: options.idleTimeoutMs,
        agentDir: path.join(root, "home", "agent"),
        tools: createProjectTools(runtime, approvals),
        readApiKey: options.readApiKey ?? (async () => credentials.key),
        streamSimple: options.nativeHttp
          ? undefined
          : (model, context, options) => {
              requests.push({ model, context: structuredClone(context), options });
              return faux.streamSimple(model, context, options);
            },
      });
      const chat = new ChatService(runtime, agent, () =>
        readSystemInstructions({
          bundledFile: path.resolve("resources/system.md"),
          homeDirectory: configuration.homeDirectory,
          systemInstructionFile: config.agent.systemInstructionFile,
        }),
      );
      return { chat, agent, close: () => chat.close() };
    },
  });
  const directory = path.join(root, "project");
  await service.createAndOpen(directory);
  return {
    root,
    directory,
    service,
    config,
    credentials,
    faux,
    requests,
    get runtime() {
      return service.current!;
    },
    get chat() {
      return service.current!.services!.chat;
    },
    async manager(sessionId: string) {
      // Inspect persisted native history without introducing a production storage facade.
      const sessions = await SessionManager.listAll(path.join(directory, ".cleo", "sessions"));
      return SessionManager.open(
        sessions.find((session) => session.id === sessionId)!.path,
        path.join(directory, ".cleo", "sessions"),
        directory,
      );
    },
    async reopen() {
      await service.close();
      return await service.open(directory);
    },
    async close() {
      // Release native work and project resources before deleting this fixture's verified root.
      await service.close();
      if (
        path.dirname(root) !== path.resolve(tmpdir()) ||
        !path.basename(root).startsWith("cleodoc-m4-chat-")
      )
        throw new Error("Unexpected fixture cleanup target");
      await rm(root, { recursive: true, force: true });
    },
  };
}

export interface ChatFixture {
  readonly root: string;
  readonly directory: string;
  readonly service: ProjectService<
    ProjectDatabase,
    { chat: ChatService; agent: PiSessions; close(): Promise<void> }
  >;
  readonly config: SoftwareConfig;
  readonly credentials: { key: string | undefined };
  readonly faux: ReturnType<typeof createFauxCore>;
  readonly requests: {
    context: TranscriptContext;
    options: SimpleStreamOptions | undefined;
    model: Model<Api>;
  }[];
  readonly runtime: NonNullable<ChatFixture["service"]["current"]>;
  readonly chat: ChatService;
  manager(sessionId: string): Promise<SessionManager>;
  reopen(): Promise<NonNullable<ChatFixture["service"]["current"]>>;
  close(): Promise<void>;
}
