import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { TEST_PROJECT_OPTIONS } from "../../../../test/runtime-options.js";

import { afterEach, describe, expect, it } from "vitest";

import {
  AppStateService,
  initializeSoftwareConfig,
} from "../../../../packages/config/src/index.js";
import type {
  ModelEvent,
  ModelProvider,
  ProviderHealth,
} from "../../../../packages/contracts/src/index.js";
import { ProjectService } from "../../../../packages/project/src/index.js";
import { MutableModelMessageSender } from "../../../../test/model-sender.js";
import {
  TEST_CHAT_OPTIONS,
  TEST_DATABASE_OPTIONS,
  TEST_MATERIAL_OPTIONS,
} from "../../../../test/runtime-options.js";
import type { DesktopChatMessageEvent } from "../shared/desktop-api.js";
import { DesktopChatService } from "./desktop-chat-service.js";
import { DesktopProjectRuntime } from "./desktop-project-runtime.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("DesktopChatService", () => {
  it("creates a project conversation from its first list message", async () => {
    // Verify a list composer can create a project-bound conversation before streaming its first turn.
    const fixture = await createFixture();
    const chat = new DesktopChatService(fixture.runtime);

    const conversation = await chat.createConversation("讨论第三章的冲突");

    expect(conversation.title).toBe("讨论第三章的冲突");
    expect(fixture.runtime.listConversations()).toEqual([
      expect.objectContaining({ id: conversation.id, title: "讨论第三章的冲突" }),
    ]);
    await fixture.runtime.dispose();
  });

  it("continues a project conversation and emits only desktop chat events", async () => {
    // Verify the desktop use case returns only this turn instead of reloading recent history.
    const fixture = await createFixture();
    const initial = await fixture.runtime.runChatTask(({ projectId, signal, chat }) =>
      chat.send({
        projectId,
        prompt: "开始对话",
        signal,
      }),
    );
    const events: DesktopChatMessageEvent[] = [];

    fixture.provider.use(new ScriptedProvider("最终回答", "先思考"), "deepseek-v4-flash");
    const result = await new DesktopChatService(fixture.runtime).send(
      {
        requestId: "8e564f20-70ec-4a3d-b820-54299948635d",
        conversationId: initial.conversationId,
        prompt: "继续对话",
      },
      (event) => events.push(event),
    );

    expect(events.map((event) => event.type)).toEqual([
      "reasoning-delta",
      "reasoning-complete",
      "content-delta",
    ]);
    expect(result.conversation.id).toBe(initial.conversationId);
    expect(result.messages.map(({ role, content }) => ({ role, content }))).toEqual([
      { role: "user", content: "继续对话" },
      { role: "assistant", content: "最终回答" },
    ]);
    await fixture.runtime.dispose();
  });

  it("waits for a desktop approval before executing a write Tool", async () => {
    // Verify the renderer can settle one pending Tool request without exposing its input over events.
    const fixture = await createFixture();
    const initial = await fixture.runtime.runChatTask(({ projectId, signal, chat }) =>
      chat.send({ projectId, prompt: "开始对话", signal }),
    );
    fixture.provider.use(new ApprovalProvider(), "deepseek-v4-flash");
    const chat = new DesktopChatService(fixture.runtime);
    const requestId = "8e564f20-70ec-4a3d-b820-54299948635d";
    const events: DesktopChatMessageEvent[] = [];

    const result = await chat.send(
      { requestId, conversationId: initial.conversationId, prompt: "保存章节" },
      (event) => {
        events.push(event);
        if (event.type === "tool-approval-requested") {
          expect(
            chat.resolveToolApproval({
              requestId: event.requestId,
              conversationId: event.conversationId,
              choice: "allow_once",
            }),
          ).toBe(true);
        }
      },
    );

    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool-approval-requested",
        requestId,
        approvalLabel: "文件写入",
      }),
    );
    expect(result.messages[1].content).toBe("章节已保存。");
    expect((await fixture.runtime.readManuscriptDocument("manuscript/approval.md")).content).toBe(
      "# 授权章节\n",
    );
    await fixture.runtime.dispose();
  });
});

class ScriptedProvider implements ModelProvider {
  readonly id = "openai-compatible";
  readonly displayName = "OpenAI-compatible";

  constructor(
    private readonly content: string,
    private readonly reasoning?: string,
  ) {}

  async validateConfiguration(): Promise<ProviderHealth> {
    return { ok: true, message: "ready" };
  }

  async *stream(): AsyncIterable<ModelEvent> {
    if (this.reasoning !== undefined) yield { type: "reasoning-delta", text: this.reasoning };
    yield { type: "text-delta", text: this.content };
    yield { type: "done", finishReason: "stop" };
  }
}

class ApprovalProvider implements ModelProvider {
  readonly id = "approval-script";
  readonly displayName = "Approval Script Provider";
  private requestCount = 0;

  async validateConfiguration(): Promise<ProviderHealth> {
    return { ok: true, message: "ready" };
  }

  async *stream(): AsyncIterable<ModelEvent> {
    this.requestCount += 1;
    if (this.requestCount === 1) {
      yield {
        type: "tool-call",
        call: {
          id: "approval-write-1",
          name: "write_project_document",
          argumentsJson: JSON.stringify({
            path: "manuscript/approval.md",
            content: "# 授权章节\n",
          }),
        },
      };
      yield { type: "done", finishReason: "tool_calls" };
      return;
    }
    yield { type: "text-delta", text: "章节已保存。" };
    yield { type: "done", finishReason: "stop" };
  }
}

async function createFixture(): Promise<{
  readonly runtime: DesktopProjectRuntime;
  readonly provider: MutableModelMessageSender;
}> {
  // Create one open project with isolated application and database state.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-desktop-chat-"));
  temporaryDirectories.push(root);
  await initializeSoftwareConfig({
    environment: { CLEODOC_HOME: path.join(root, "config") },
    defaultConfigPath: path.resolve("resources/config/software-default.yaml"),
  });
  const appStateService = new AppStateService({
    CLEODOC_HOME: path.join(root, "home"),
  });
  const provider = new MutableModelMessageSender(
    new ScriptedProvider("初始回答"),
    "deepseek-v4-flash",
  );
  const runtime = new DesktopProjectRuntime({
    busyTimeoutMs: TEST_DATABASE_OPTIONS.busyTimeoutMs,
    appStateService,
    chat: TEST_CHAT_OPTIONS,
    materials: TEST_MATERIAL_OPTIONS,
    provider,
  });
  const project = await new ProjectService(TEST_PROJECT_OPTIONS).create(
    path.join(root, "chat.cleo"),
  );
  await runtime.open(project.root);
  return { runtime, provider };
}
