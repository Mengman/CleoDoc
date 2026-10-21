import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  fauxAssistantMessage,
  fauxToolCall,
  type JsonObject,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import {
  SessionManager,
  type AgentSession,
  type ExtensionFactory,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";

import { ApplicationApprovals, createProjectTools } from "../packages/agent-tools/src/index.js";
import { createValidationHost } from "../packages/agent/src/pi-validation/host.js";
import { checkpointSession } from "../packages/agent/src/session-files.js";
import { AppError, type ToolApprovalHandler } from "../packages/contracts/src/index.js";
import type { ProjectDatabase } from "../packages/database/src/index.js";
import { ProjectService, type ProjectRuntime } from "../packages/project/src/index.js";
import { TEST_PROJECT_OPTIONS } from "./runtime-options.js";

export async function createToolFixture(
  handler: ToolApprovalHandler,
  application?: ApplicationApprovals,
): Promise<ToolFixture> {
  // Assemble actual project storage, native sessions and policy using deterministic local models.
  // 1. Create isolated project storage and bind native session lifetime.
  // 2. Provide only explicit guarded tools and fake model responses.
  // 3. Release the project before removing the verified temporary directory.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m3-tools-"));
  const hosts: AgentSession[] = [];
  const service = new ProjectService<ProjectDatabase, { close(): Promise<void> }>({
    ...TEST_PROJECT_OPTIONS,
    openServices: async () => ({
      async close() {
        // Settle native test hosts before releasing project storage.
        for (const session of hosts.splice(0)) {
          await session.abort();
          session.dispose();
        }
      },
    }),
  });
  const runtime = await service.createAndOpen(path.join(root, "project"));
  const approvals = application ?? new ApplicationApprovals(handler);
  return {
    root,
    runtime,
    service,
    approvals,
    async host(
      options: {
        approvals?: ApplicationApprovals;
        extensions?: ExtensionFactory[];
        tools?: ToolDefinition[];
      } = {},
    ) {
      // Create an isolated native session with only the selected guarded tools.
      // 1. Create native identity and assemble guarded project tools.
      // 2. Bind a deterministic validation host to the project lifetime.
      // 3. Retain the host for orderly fixture shutdown.
      const manager = SessionManager.create(
        runtime.project.root,
        path.join(runtime.project.root, ".cleo", "sessions"),
      );
      manager.appendCustomEntry("cleodoc-project", {
        schemaVersion: 1,
        projectId: runtime.project.manifest.id,
      });
      const tools = [
        ...createProjectTools(runtime, options.approvals ?? approvals),
        ...(options.tools ?? []),
      ];
      const host = await createValidationHost({
        root,
        cwd: runtime.project.root,
        manager,
        tools,
        builtinTools: [],
        extensions: options.extensions,
      });
      hosts.push(host.session);
      runtime.signal.addEventListener(
        "abort",
        () => {
          void host.session.abort();
        },
        { once: true },
      );
      return host;
    },
    async close() {
      // Release pending SDK work before deleting only this fixture's verified temporary root.
      await service.close();
      if (
        path.dirname(root) !== path.resolve(tmpdir()) ||
        !path.basename(root).startsWith("cleodoc-m3-tools-")
      )
        throw new Error("Unexpected fixture cleanup target");
      await rm(root, { recursive: true, force: true });
    },
  };
}

export interface ToolFixture {
  readonly root: string;
  readonly runtime: ProjectRuntime<ProjectDatabase, { close(): Promise<void> }>;
  readonly service: ProjectService<ProjectDatabase, { close(): Promise<void> }>;
  readonly approvals: ApplicationApprovals;
  host(options?: {
    approvals?: ApplicationApprovals;
    extensions?: ExtensionFactory[];
    tools?: ToolDefinition[];
  }): Promise<ToolHost>;
  close(): Promise<void>;
}

export type ToolHost = Awaited<ReturnType<typeof createValidationHost>>;

export async function callTools(
  fixture: ToolFixture,
  host: ToolHost,
  calls: { name: string; args: JsonObject }[],
): Promise<ToolResultMessage[]> {
  // Drive real native dispatch with fake model output and retain the actual pi tool results.
  // 1. Queue explicit tool calls and a final assistant response.
  // 2. Run dispatch in a project task and verify persisted evidence.
  // 3. Return only the tool results produced by this operation.
  host.faux.setResponses([
    fauxAssistantMessage(
      calls.map(({ name, args }) => fauxToolCall(name, args)),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("本轮工具处理完成。"),
  ]);
  const before = host.session.messages.length;
  await fixture.runtime.startTask(async ({ signal }) => {
    // Exercise native dispatch and verify persisted tool evidence.
    await host.session.prompt("执行本次明确选择的项目操作。");
    if (signal.aborted) throw new AppError("GENERATION_CANCELLED", "项目任务已取消。");
    await checkpointSession(
      fixture.runtime.project.root,
      fixture.runtime.project.manifest.id,
      path.join(fixture.runtime.project.root, ".cleo", "sessions"),
      host.manager,
    );
  }).promise;
  return host.session.messages.slice(before).filter((message) => message.role === "toolResult");
}

export function resultText(results: Awaited<ReturnType<typeof callTools>>): string {
  // Read model-visible text from native tool results.
  return results
    .map((result) =>
      result.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
    )
    .join("\n");
}
