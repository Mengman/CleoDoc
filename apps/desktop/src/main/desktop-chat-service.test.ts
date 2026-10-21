import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDesktopChatFixture,
  type DesktopChatFixture,
} from "../../../../test/desktop-chat-fixture.js";
import {
  desktopChatMessageEventSchema,
  desktopSessionHistoryResultSchema,
  type DesktopChatMessageEvent,
} from "../shared/desktop-api.js";

const fixtures: DesktopChatFixture[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

async function setup(): Promise<DesktopChatFixture> {
  const fixture = await createDesktopChatFixture();
  fixtures.push(fixture);
  return fixture;
}

type ApprovalEvent = Extract<DesktopChatMessageEvent, { type: "tool-approval-requested" }>;

describe("M5 desktop native chat", () => {
  // Verify desktop delivery against the real project lifecycle and native pi execution.
  // 1. Import and retrieve material, approve manuscript writes and reopen saved sessions.
  // 2. Exercise all three decisions, cached scope and late approval rejection.
  // 3. Preserve concurrency, cancellation, full history and compaction through desktop transport.
  it("imports material, queries RAG, authorizes a write and restores the native session", async () => {
    // Exercise the desktop core loop with real files, indexes, native dispatch and safe IPC data.
    // 1. Import synthetic material through the desktop project use case.
    // 2. Stream a query and approve the exact manuscript write from its developer template.
    // 3. Reopen the project and inspect the same title, complete native history and saved text.
    const fixture = await setup();
    const material = path.join(fixture.root, "灯塔资料.md");
    await writeFile(material, "灯塔守卫凌晨三点换灯，信件藏在铜灯座下。");
    await fixture.runtime.importMaterial(material);
    const session = fixture.desktop.createSession(fixture.projectId);
    await fixture.desktop.rename(fixture.projectId, session.id, "灯塔研究");
    fixture.faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("list_materials", {}),
        fauxToolCall("search_materials", { query: "灯塔守卫", title: "灯塔资料", limit: 3 }),
      ]),
      fauxAssistantMessage(
        fauxToolCall("write", {
          path: "chapter.md",
          content: "守卫发现了信。",
          expectedContentHash: null,
        }),
      ),
      fauxAssistantMessage("正文已保存。"),
    ]);
    const events: DesktopChatMessageEvent[] = [];
    const input = fixture.command(session.id, "查询资料并保存第一章");
    const result = await fixture.desktop.send(input, (event) => {
      // Validate each streamed event before collecting its full authorization scope.
      events.push(desktopChatMessageEventSchema.parse(event));
      if (event.type === "tool-approval-requested") {
        expect(event.message).toContain("manuscript/chapter.md");
        expect(
          fixture.desktop.resolveToolApproval({
            projectId: event.projectId,
            sessionId: event.sessionId,
            approvalId: event.approvalId,
            choice: "allow_once",
          }),
        ).toBe(true);
      }
    });
    expect(result.text).toBe("正文已保存。");
    expect(events.filter((event) => event.type === "tool-approval-requested")).toHaveLength(1);
    expect(
      events.every(
        (event) =>
          event.projectId === input.projectId &&
          event.sessionId === session.id &&
          event.requestId === input.requestId,
      ),
    ).toBe(true);
    expect((await fixture.project.documents.read("chapter.md")).content).toBe("守卫发现了信。");
    const before = await fixture.desktop.history(fixture.projectId, session.id);
    desktopSessionHistoryResultSchema.parse({ outcome: "success", entries: before });
    expect(
      before.some(
        (entry) =>
          entry.type === "message" &&
          entry.role === "tool" &&
          entry.toolName === "search_materials",
      ),
    ).toBe(true);
    await fixture.runtime.close();
    await fixture.runtime.open(fixture.directory);
    expect((await fixture.desktop.listSessions(fixture.projectId)).sessions).toMatchObject([
      { id: session.id, title: "灯塔研究" },
    ]);
    expect(await fixture.desktop.history(fixture.projectId, session.id)).toEqual(before);
    expect(await readFile(path.join(fixture.directory, "manuscript", "chapter.md"), "utf8")).toBe(
      "守卫发现了信。",
    );
  });

  it.each(["reject", "allow_once", "allow_until_exit"] as const)(
    "applies %s and keeps only the intended approval scope across reopening",
    async (choice) => {
      // Verify decisions through actual native writes and a reopened desktop project.
      // 1. Decide the first exact file operation and inspect its saved outcome.
      // 2. Reopen the project and write the same file from another session.
      // 3. Reuse only an application-lifetime grant, asking again for refusal or one-time approval.
      const fixture = await setup();
      let asked = 0;
      const emit = (event: DesktopChatMessageEvent): void => {
        // Count approval prompts and return the selected decision for each exact request.
        if (event.type !== "tool-approval-requested") return;
        asked++;
        fixture.desktop.resolveToolApproval({
          projectId: event.projectId,
          sessionId: event.sessionId,
          approvalId: event.approvalId,
          choice,
        });
      };
      const first = fixture.desktop.createSession(fixture.projectId);
      fixture.faux.setResponses([
        fauxAssistantMessage(
          fauxToolCall("write", {
            path: "chapter.md",
            content: "第一次",
            expectedContentHash: null,
          }),
        ),
        fauxAssistantMessage("已处理"),
      ]);
      await fixture.desktop.send(fixture.command(first.id), emit);
      if (choice === "reject")
        await expect(fixture.project.documents.read("chapter.md")).rejects.toMatchObject({
          code: "DOCUMENT_NOT_FOUND",
        });
      else expect((await fixture.project.documents.read("chapter.md")).content).toBe("第一次");
      await fixture.runtime.close();
      await fixture.runtime.open(fixture.directory);
      const revision =
        choice === "reject"
          ? null
          : (await fixture.project.documents.read("chapter.md")).summary.contentHash;
      const second = fixture.desktop.createSession(fixture.projectId);
      fixture.faux.setResponses([
        fauxAssistantMessage(
          fauxToolCall("write", {
            path: "chapter.md",
            content: "第二次",
            expectedContentHash: revision,
          }),
        ),
        fauxAssistantMessage("已处理"),
      ]);
      await fixture.desktop.send(fixture.command(second.id), emit);
      expect(asked).toBe(choice === "allow_until_exit" ? 1 : 2);
      if (choice !== "reject")
        expect((await fixture.project.documents.read("chapter.md")).content).toBe("第二次");
    },
  );

  it("runs B while A awaits approval and rejects late decisions and stale cancellation", async () => {
    // Isolate requests across sessions while keeping a cancelled approval unusable.
    // 1. Hold A at a real write approval and complete B through the same desktop bridge.
    // 2. Reject overlapping A and stale cancellation without disturbing its live route.
    // 3. Cancel A, switch projects and verify its old authorization cannot modify either project.
    const fixture = await setup();
    const first = fixture.desktop.createSession(fixture.projectId);
    const second = fixture.desktop.createSession(fixture.projectId);
    let ready: (event: ApprovalEvent) => void = () => undefined;
    const pending = new Promise<ApprovalEvent>((resolve) => {
      ready = resolve;
    });
    fixture.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("write", {
          path: "chapter.md",
          content: "不得写入",
          expectedContentHash: null,
        }),
      ),
      fauxAssistantMessage("B 已完成"),
    ]);
    const command = fixture.command(first.id);
    const running = fixture.desktop.send(command, (event) => {
      if (event.type === "tool-approval-requested") ready(event);
    });
    const approval = await pending;
    await expect(
      fixture.desktop.send(fixture.command(first.id), () => undefined),
    ).rejects.toMatchObject({ code: "PROJECT_BUSY" });
    expect((await fixture.desktop.send(fixture.command(second.id), () => undefined)).text).toBe(
      "B 已完成",
    );
    expect(await fixture.desktop.cancel({ ...command, requestId: randomUUID() })).toBe(false);
    expect(await fixture.desktop.cancel(command)).toBe(true);
    expect((await running).status).toBe("cancelled");
    expect(
      fixture.desktop.resolveToolApproval({
        projectId: approval.projectId,
        sessionId: first.id,
        approvalId: approval.approvalId,
        choice: "allow_once",
      }),
    ).toBe(false);
    await fixture.runtime.create(path.join(fixture.root, "another-project"));
    expect(() =>
      fixture.desktop.resolveToolApproval({
        projectId: approval.projectId,
        sessionId: first.id,
        approvalId: approval.approvalId,
        choice: "allow_once",
      }),
    ).toThrow("项目已切换");
    await expect(fixture.project.documents.read("chapter.md")).rejects.toMatchObject({
      code: "DOCUMENT_NOT_FOUND",
    });
  });

  it("settles a pending approval before closing the project and preserves the accepted user turn", async () => {
    // Closing must settle native work rather than leaving a UI approval promise alive.
    // 1. Start an authorized-write request and hold its pending decision.
    // 2. Close the project without providing a decision and wait for cancellation.
    // 3. Reopen the accepted user turn and confirm the manuscript was never written.
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    let ready = (): void => undefined;
    const pending = new Promise<void>((resolve) => {
      ready = resolve;
    });
    fixture.faux.setResponses([
      fauxAssistantMessage(
        fauxToolCall("write", {
          path: "chapter.md",
          content: "不得写入",
          expectedContentHash: null,
        }),
      ),
    ]);
    const result = fixture.desktop
      .send(fixture.command(session.id, "关闭前的委托"), (event) => {
        if (event.type === "tool-approval-requested") ready();
      })
      .catch((error: unknown) => error);
    await pending;
    await fixture.runtime.close();
    expect(await result).toMatchObject({ code: "GENERATION_CANCELLED" });
    await fixture.runtime.open(fixture.directory);
    expect(JSON.stringify(await fixture.desktop.history(fixture.projectId, session.id))).toContain(
      "关闭前的委托",
    );
    await expect(fixture.project.documents.read("chapter.md")).rejects.toMatchObject({
      code: "DOCUMENT_NOT_FOUND",
    });
  });

  it("returns more than twenty native messages and retains them after compaction", async () => {
    // Desktop history must represent the full branch rather than the model's compacted context.
    // 1. Generate enough completed turns to exceed the old desktop history cap.
    // 2. Compact through the same correlated desktop operation and inspect native events.
    // 3. Reopen and verify original messages plus the compaction record remain available.
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    for (let turn = 0; turn < 12; turn++) {
      fixture.faux.setResponses([
        fauxAssistantMessage(`正文 ${turn}：${"灯塔守卫整理信件。".repeat(30)}`),
      ]);
      await fixture.desktop.send(fixture.command(session.id, `委托 ${turn}`), () => undefined);
    }
    const original = await fixture.desktop.history(fixture.projectId, session.id);
    expect(original).toHaveLength(24);
    fixture.faux.setResponses(
      Array.from({ length: 4 }, () => fauxAssistantMessage("灯塔资料与创作摘要。")),
    );
    const events: DesktopChatMessageEvent[] = [];
    await fixture.desktop.compact(fixture.command(session.id), (event) => events.push(event));
    expect(events.some((event) => event.type === "compaction-end" && event.succeeded)).toBe(true);
    const compacted = await fixture.desktop.history(fixture.projectId, session.id);
    expect(compacted.filter((entry) => entry.type === "message")).toEqual(original);
    desktopSessionHistoryResultSchema.parse({ outcome: "success", entries: compacted });
    await fixture.runtime.close();
    await fixture.runtime.open(fixture.directory);
    expect(await fixture.desktop.history(fixture.projectId, session.id)).toEqual(compacted);
  });
});
