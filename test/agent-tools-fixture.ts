import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { fauxAssistantMessage, fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import type { ExtensionFactory, ToolDefinition } from "@earendil-works/pi-coding-agent";

import { ApplicationApprovals, createProjectTools } from "../packages/agent-tools/src/index.js";
import { createValidationHost } from "../packages/agent/src/pi-validation/host.js";
import { SessionStore } from "../packages/agent/src/session-store.js";
import type { ToolApprovalHandler } from "../packages/contracts/src/index.js";
import type { ProjectDatabase } from "../packages/database/src/index.js";
import { ProjectService } from "../packages/project/src/index.js";
import { TEST_PROJECT_OPTIONS } from "./runtime-options.js";

export async function createToolFixture(
  handler: ToolApprovalHandler,
  application?: ApplicationApprovals,
) {
  // Assemble actual project storage, native sessions and policy using deterministic local models.
  // 1. Create isolated project storage and bind native session lifetime.
  // 2. Provide only explicit guarded tools and fake model responses.
  // 3. Release the project before removing the verified temporary directory.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m3-tools-"));
  const service = new ProjectService<ProjectDatabase, SessionStore>({
    ...TEST_PROJECT_OPTIONS,
    openServices: (runtime) =>
      SessionStore.open(runtime.project.root, runtime.project.manifest.id, runtime.signal),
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
      const manager = runtime.services!.create();
      const tools = [
        ...createProjectTools(runtime, options.approvals ?? approvals),
        ...(options.tools ?? []),
      ];
      return await createValidationHost({
        root,
        cwd: runtime.project.root,
        manager,
        tools,
        builtinTools: [],
        extensions: options.extensions,
      });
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

export type ToolFixture = Awaited<ReturnType<typeof createToolFixture>>;
export type ToolHost = Awaited<ReturnType<ToolFixture["host"]>>;

export async function callTools(
  fixture: ToolFixture,
  host: ToolHost,
  calls: { name: string; args: JsonObject }[],
) {
  // Drive real native dispatch with fake model output and retain the actual pi tool results.
  host.faux.setResponses([
    fauxAssistantMessage(
      calls.map(({ name, args }) => fauxToolCall(name, args)),
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("本轮工具处理完成。"),
  ]);
  const before = host.session.messages.length;
  await fixture.runtime.services!.run(host.manager, host.session, () =>
    host.session.prompt("执行本次明确选择的项目操作。"),
  );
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
