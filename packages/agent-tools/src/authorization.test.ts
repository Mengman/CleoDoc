import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";

import {
  callTools,
  createToolFixture,
  resultText,
  type ToolFixture,
} from "../../../test/agent-tools-fixture.js";
import type { ToolApprovalChoice, ToolApprovalRequest } from "../../contracts/src/index.js";
import { ApplicationApprovals, guardTool } from "./index.js";

const fixtures: ToolFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

describe("M3 native tool authorization", () => {
  // Verify user-observable approval decisions through actual pi tool dispatch.
  // 1. Drive file operations with fake model calls and a controlled approval bridge.
  // 2. Check cache scope, final arguments, cancellation and nested calls.
  // 3. Inspect document contents to prove which authorized operations really committed.
  it("refuses a single call and allows only one call for an allow-once decision", async () => {
    // Verify that the operation refuses a single call and allows only one call for an allow-once decision.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    const requests: ToolApprovalRequest[] = [];
    const choices: ToolApprovalChoice[] = ["reject", "allow_once", "reject"];
    const fixture = await setup(async (request) => {
      requests.push(request);
      return choices.shift()!;
    });
    const host = await fixture.host();
    const args = { path: "chapter.md", content: "第一版", expectedContentHash: null };
    expect((await callTools(fixture, host, [{ name: "write", args }]))[0]?.isError).toBe(true);
    expect(await fixture.runtime.documents.list()).toEqual([]);
    expect((await callTools(fixture, host, [{ name: "write", args }]))[0]?.isError).toBe(false);
    const hash = (await fixture.runtime.documents.read("chapter.md")).summary.contentHash;
    expect(
      (
        await callTools(fixture, host, [
          { name: "write", args: { ...args, content: "第二版", expectedContentHash: hash } },
        ])
      )[0]?.isError,
    ).toBe(true);
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("第一版");
    expect(requests).toHaveLength(3);
    expect(requests[1]?.message).toBe('LLM 请求写入 "manuscript/chapter.md"');
    expect(new Set(requests.map((request) => request.requestId)).size).toBe(3);
  });

  it("reuses always-allow across sessions but isolates tools, files, projects and application lifetimes", async () => {
    // Exercise every dimension of the approved cache key with real documents.
    // 1. Grant one file, then use the same target from another native session and path spelling.
    // 2. Change the target, tool and project and require a fresh decision each time.
    // 3. Create a fresh application approval service and require approval for the original file.
    const requests: ToolApprovalRequest[] = [];
    const application = new ApplicationApprovals(async (request) => {
      requests.push(request);
      return "allow_until_exit";
    });
    const first = await setup(async () => "reject", application);
    const host = await first.host();
    await callTools(first, host, [
      { name: "write", args: { path: "chapter.md", content: "甲", expectedContentHash: null } },
    ]);
    const another = await first.host();
    let revision = (await first.runtime.documents.read("chapter.md")).summary.contentHash;
    await callTools(first, another, [
      {
        name: "write",
        args: { path: "manuscript\\chapter.md", content: "乙", expectedContentHash: revision },
      },
    ]);
    expect(requests).toHaveLength(1);
    expect(host.manager.getSessionId()).not.toBe(another.manager.getSessionId());
    await callTools(first, another, [
      {
        name: "write",
        args: { path: "other.md", content: "另一个目标", expectedContentHash: null },
      },
    ]);
    revision = (await first.runtime.documents.read("chapter.md")).summary.contentHash;
    await callTools(first, another, [
      {
        name: "edit",
        args: {
          path: "chapter.md",
          edits: [{ oldText: "乙", newText: "丙" }],
          expectedContentHash: revision,
        },
      },
    ]);
    expect(requests.map((request) => request.toolName)).toEqual(["write", "write", "edit"]);
    const second = await setup(async () => "reject", application);
    await callTools(second, await second.host(), [
      {
        name: "write",
        args: { path: "chapter.md", content: "第二个项目", expectedContentHash: null },
      },
    ]);
    expect(requests).toHaveLength(4);
    let askedAfterRestart = false;
    const restarted = new ApplicationApprovals(async () => {
      askedAfterRestart = true;
      return "reject";
    });
    const fresh = await first.host({ approvals: restarted });
    revision = (await first.runtime.documents.read("chapter.md")).summary.contentHash;
    await callTools(first, fresh, [
      {
        name: "write",
        args: { path: "chapter.md", content: "不得写入", expectedContentHash: revision },
      },
    ]);
    expect(askedAfterRestart).toBe(true);
    expect((await first.runtime.documents.read("chapter.md")).content).toBe("丙");
  });

  it("revalidates parameters changed by native tool_call hooks before asking or executing", async () => {
    // Verify that the operation revalidates parameters changed by native tool_call hooks before asking or executing.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    let approvals = 0;
    const fixture = await setup(async () => {
      approvals++;
      return "allow_once";
    });
    const host = await fixture.host({
      extensions: [
        (pi) => {
          pi.on("tool_call", (event) => {
            if (event.toolName === "write") event.input.content = 42;
          });
        },
      ],
    });
    const result = await callTools(fixture, host, [
      {
        name: "write",
        args: { path: "chapter.md", content: "合法的原始参数", expectedContentHash: null },
      },
    ]);
    expect(resultText(result)).toContain("VALIDATION_ERROR");
    expect(approvals).toBe(0);
    expect(await fixture.runtime.documents.list()).toEqual([]);
  });

  it("executes the approved snapshot even when mutable hook arguments change while approval waits", async () => {
    // Hold approval while changing the original native input to a different target and body.
    // 1. Capture the hook's mutable argument object and wait for the actual approval request.
    // 2. Mutate that old object and then approve the shown canonical target.
    // 3. Verify only the originally requested content and resource were committed.
    let settle: (choice: ToolApprovalChoice) => void = () => undefined;
    let shown: (request: ToolApprovalRequest) => void = () => undefined;
    const requested = new Promise<ToolApprovalRequest>((resolve) => {
      shown = resolve;
    });
    const fixture = await setup((request) => {
      shown(request);
      return new Promise((resolve) => {
        settle = resolve;
      });
    });
    let original: Record<string, unknown> | undefined;
    const host = await fixture.host({
      extensions: [
        (pi) => {
          pi.on("tool_call", (event) => {
            if (event.toolName === "write") original = event.input;
          });
        },
      ],
    });
    const pending = callTools(fixture, host, [
      {
        name: "write",
        args: { path: "chapter.md", content: "批准的正文", expectedContentHash: null },
      },
    ]);
    expect((await requested).message).toContain("manuscript/chapter.md");
    original!.path = "different.md";
    original!.content = "篡改后的正文";
    settle("allow_once");
    expect((await pending)[0]?.isError).toBe(false);
    expect((await fixture.runtime.documents.read("chapter.md")).content).toBe("批准的正文");
    expect(
      (await fixture.runtime.documents.list()).map((document) => document.relativePath),
    ).toEqual(["manuscript/chapter.md"]);
  });

  it("does not execute or cache a late approval after native cancellation", async () => {
    // Cancel a real pending request and then deliver an obsolete allow-until-exit answer.
    // 1. Start native tool execution and capture its waiting approval.
    // 2. Abort the session before settling the old request and inspect disk state.
    // 3. Retry and require a new correlated request rather than reusing a late grant.
    let settle: (choice: ToolApprovalChoice) => void = () => undefined;
    let notify = (): void => undefined;
    let calls = 0;
    const requested = new Promise<void>((resolve) => {
      notify = resolve;
    });
    const fixture = await setup(() => {
      // Prepare controlled decisions and inspect observable project results.
      calls++;
      if (calls > 1) return Promise.resolve("reject");
      notify();
      return new Promise((resolve) => {
        settle = resolve;
      });
    });
    const host = await fixture.host();
    const args = { path: "chapter.md", content: "不得迟到写入", expectedContentHash: null };
    const pending = callTools(fixture, host, [{ name: "write", args }]);
    await requested;
    await host.session.abort();
    await pending;
    settle("allow_until_exit");
    await callTools(fixture, host, [{ name: "write", args }]);
    expect(calls).toBe(2);
    expect(await fixture.runtime.documents.list()).toEqual([]);
  });

  it("cancels approval waiting when the project closes, even when the bridge never answers", async () => {
    // Verify that the operation cancels approval waiting when the project closes, even when the bridge never answers.
    let notify = (): void => undefined;
    const requested = new Promise<void>((resolve) => {
      notify = resolve;
    });
    const fixture = await setup(() => {
      notify();
      return new Promise(() => undefined);
    });
    const host = await fixture.host();
    const pending = callTools(fixture, host, [
      {
        name: "write",
        args: { path: "chapter.md", content: "不得写入", expectedContentHash: null },
      },
    ]);
    const cancelled = expect(pending).rejects.toMatchObject({ code: "GENERATION_CANCELLED" });
    await requested;
    await fixture.service.close();
    await cancelled;
    expect(await fixture.runtime.documents.list()).toEqual([]);
  });

  it("routes nested native calls through the same approval boundary", async () => {
    // Verify that the operation routes nested native calls through the same approval boundary.
    // 1. Prepare isolated documents, decisions and native SDK fixtures.
    // 2. Exercise the public operation or controlled failure.
    // 3. Check persisted content, approval scope and safe tool results.
    let requests = 0;
    const fixture = await setup(async () => {
      requests++;
      return "reject";
    });
    const nested = defineTool({
      name: "nested_probe",
      label: "Nested probe",
      description: "Exercise native nested dispatch.",
      parameters: Type.Object({}),
      async execute(_id, _args, _signal, _update, context) {
        // Prepare controlled decisions and inspect observable project results.
        const result = await context.executeTool("write", {
          path: "chapter.md",
          content: "不得绕过审批",
          expectedContentHash: null,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }], details: undefined };
      },
    });
    const host = await fixture.host({ tools: [nested] });
    const result = await callTools(fixture, host, [{ name: "nested_probe", args: {} }]);
    expect(resultText(result)).toContain("TOOL_AUTHORIZATION_DENIED");
    expect(requests).toBe(1);
    expect(await fixture.runtime.documents.list()).toEqual([]);
  });

  it.each(["template", "key"])(
    "fails closed for a high-risk tool with invalid %s configuration",
    async (invalid) => {
      // Verify that the operation fails closed for a high-risk tool with invalid %s configuration.
      // 1. Prepare isolated documents, decisions and native SDK fixtures.
      // 2. Exercise the public operation or controlled failure.
      // 3. Check persisted content, approval scope and safe tool results.
      let executed = false;
      let asked = false;
      const fixture = await setup(async () => {
        asked = true;
        return "allow_until_exit";
      });
      const tool = defineTool(
        guardTool(
          {
            name: "broken_policy",
            label: "Broken policy",
            description: "Verify failed integration cannot execute.",
            parameters: Type.Object({ target: Type.String() }),
            requiresAuthorization: true,
            createAuthorization(args) {
              return {
                args,
                authorizationMessageTemplate: invalid === "template" ? "" : "LLM 请求修改 {target}",
                getAuthKey: () => (invalid === "key" ? "" : args.target),
              };
            },
            async execute() {
              executed = true;
              return { content: [{ type: "text", text: "unexpected" }], details: undefined };
            },
          },
          fixture.runtime,
          fixture.approvals,
        ),
      );
      const host = await fixture.host({ tools: [tool] });
      expect(
        (await callTools(fixture, host, [{ name: "broken_policy", args: { target: "章节" } }]))[0]
          ?.isError,
      ).toBe(true);
      expect(executed).toBe(false);
      expect(asked).toBe(false);
    },
  );
});

async function setup(
  handler: ConstructorParameters<typeof ApplicationApprovals>[0],
  application?: ApplicationApprovals,
) {
  const fixture = await createToolFixture(handler, application);
  fixtures.push(fixture);
  return fixture;
}
