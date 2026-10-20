import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { closeValidationHost, createValidationHost } from "./host.js";

export async function checkTools(root: string) {
  // Verify native dispatch, nested authorization hooks, and rejected tool calls.
  // 1. Register a typed probe tool and a parent using the native nested-tool API.
  // 2. Script read, nested, blocked, and invalid calls through the fake provider.
  // 3. Check actual results and side effects rather than only callback invocation counts.
  const seen: string[] = [];
  const values: unknown[] = [];
  const countSchema = Type.Object(
    { count: Type.Integer({ minimum: 1 }) },
    { additionalProperties: false },
  );
  const echo = defineTool({
    name: "probe_count",
    label: "Count probe",
    description: "Return a positive integer.",
    parameters: countSchema,
    async execute(_id, params) {
      values.push(params.count);
      return { content: [{ type: "text", text: JSON.stringify(params) }], details: {} };
    },
  });
  const nested = defineTool({
    name: "probe_nested",
    label: "Nested probe",
    description: "Call the count probe using native dispatch.",
    parameters: countSchema,
    async execute(_id, params, _signal, _update, ctx) {
      const result = await ctx.executeTool("probe_count", params);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: {} };
    },
  });
  const host = await createValidationHost({
    root,
    tools: [echo, nested],
    extensions: [
      (pi) => {
        pi.on("tool_call", (event) => {
          // Demonstrate the native block hook without implementing CleoDoc's M3 policy.
          seen.push(event.toolName);
          if (event.toolName === "probe_count" && event.input.count === 9) {
            return { block: true, reason: "M0 blocked count 9" };
          }
          return undefined;
        });
      },
    ],
  });
  try {
    await writeFile(path.join(host.cwd, "selected.txt"), "M0 selected resource", "utf8");
    host.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("read", { path: "selected.txt" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxToolCall("probe_nested", { count: 3 })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("probe_nested", { count: 9 })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("probe_count", { count: "invalid" })], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("工具验证完成"),
    ]);
    let streamed = "";
    const unsubscribe = host.session.subscribe((event) => {
      if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") {
        streamed += event.assistantMessageEvent.delta;
      }
    });
    await host.session.prompt("读取明确选择的文件并验证工具链。");
    unsubscribe();
    assert.equal(host.session.getLastAssistantText(), "工具验证完成");
    assert.equal(streamed, "工具验证完成");
    assert.deepEqual(values, [3]);
    assert.ok(
      seen.includes("read") && seen.includes("probe_nested") && seen.includes("probe_count"),
    );
    const transcript = JSON.stringify(host.manager.getEntries());
    assert.ok(transcript.includes("M0 selected resource"));
    assert.ok(transcript.includes("M0 blocked count 9"));
    assert.ok(
      host.session.messages.some((message) => message.role === "toolResult" && message.isError),
    );
    assert.equal(host.faux.getPendingResponseCount(), 0);
    return { executedCounts: values, nativeHookCalls: seen, streamedText: streamed };
  } finally {
    await closeValidationHost(host);
  }
}

export async function checkToolBoundaries(root: string) {
  // Record SDK argument-mutation and cwd behavior for the later project boundary.
  // 1. Change a validated argument inside tool_call and observe the executed value.
  // 2. Read an isolated sibling fixture with the built-in read tool.
  // 3. Report SDK limitations without treating cwd or a hook as a project sandbox.
  const values: unknown[] = [];
  const echo = defineTool({
    name: "probe_count",
    label: "Count probe",
    description: "Return a positive integer.",
    parameters: Type.Object({ count: Type.Integer({ minimum: 1 }) }),
    async execute(_id, params) {
      values.push(params.count);
      return { content: [{ type: "text", text: JSON.stringify(params) }], details: {} };
    },
  });
  const host = await createValidationHost({
    root,
    tools: [echo],
    extensions: [
      (pi) => {
        pi.on("tool_call", (event) => {
          if (event.toolName === "probe_count") event.input.count = "changed-after-validation";
        });
      },
    ],
  });
  try {
    await mkdir(root, { recursive: true });
    const sibling = path.join(root, "outside-project.txt");
    await writeFile(sibling, "M0 sibling fixture only", "utf8");
    host.faux.setResponses([
      fauxAssistantMessage([fauxToolCall("probe_count", { count: 1 })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("read", { path: sibling })], { stopReason: "toolUse" }),
      fauxAssistantMessage("边界探测完成"),
    ]);
    await host.session.prompt("探测 SDK 边界，仅访问隔离验证目录。");
    assert.deepEqual(values, ["changed-after-validation"]);
    assert.ok(JSON.stringify(host.manager.getEntries()).includes("M0 sibling fixture only"));
    return {
      hookArgumentsRevalidated: false,
      builtinCwdIsSandbox: false,
      requiredFollowup:
        "M3 must validate the final arguments and enforce the project path boundary.",
    };
  } finally {
    await closeValidationHost(host);
  }
}
