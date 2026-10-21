import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { initializeWebAccess } from "./web-access.js";
import {
  createDesktopChatFixture,
  type DesktopChatFixture,
} from "../../../test/desktop-chat-fixture.js";
import type { SessionHistoryMessage } from "../../contracts/src/index.js";

const PAGE = "https://93.184.216.34/article";
const TEXT = "灯塔守卫在暴风雨前发现了一封信。".repeat(300);
let root: string;
let plugin: ExtensionFactory | undefined;
const fixtures: DesktopChatFixture[] = [];
const requests: string[] = [];

beforeAll(async () => {
  // Isolate the real plugin's software policy and cache for all sample projects.
  root = await mkdtemp(path.join(tmpdir(), "cleodoc-m6-"));
  plugin = await initializeWebAccess(root, {
    enabled: true,
    fetchTimeoutMs: 2000,
    maxInlineChars: 1000,
  });
});
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
  vi.unstubAllGlobals();
  requests.length = 0;
});
afterAll(async () => {
  // Remove only the known plugin fixture after every native session has closed.
  if (
    path.dirname(root) !== path.resolve(tmpdir()) ||
    !path.basename(root).startsWith("cleodoc-m6-")
  )
    throw new Error("Unexpected plugin cleanup target");
  await rm(root, { recursive: true, force: true });
});

async function setup(): Promise<DesktopChatFixture> {
  const fixture = await createDesktopChatFixture({ webAccess: plugin });
  fixtures.push(fixture);
  return fixture;
}

function mockNetwork(): void {
  // Replace only external transport while retaining native plugin extraction and storage.
  // 1. Record requests from the original upstream adapters.
  // 2. Return sourced Exa JSON-RPC data and a substantial HTML article.
  // 3. Reject every unplanned external request.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      // Supply deterministic upstream responses while preserving extraction and cache behavior.
      // 1. Record the exact destination requested by the plugin.
      // 2. Return sourced search data or an HTML article.
      // 3. Reject requests beyond these public samples.
      const url = String(input);
      requests.push(url);
      if (url.startsWith("https://mcp.exa.ai/mcp"))
        return Response.json({
          jsonrpc: "2.0",
          id: 1,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  results: [{ title: "灯塔资料", url: PAGE, text: "公开的航海史资料" }],
                }),
              },
            ],
          },
        });
      if (url === PAGE)
        return new Response(
          `<html><head><title>灯塔资料</title></head><body><article><h1>灯塔资料</h1><p>${TEXT}</p></article></body></html>`,
          { headers: { "content-type": "text/html" } },
        );
      throw new Error("Unexpected external request");
    }),
  );
}

async function call(
  fixture: DesktopChatFixture,
  sessionId: string,
  tool: string,
  args: JsonObject,
): Promise<SessionHistoryMessage> {
  // Dispatch through real desktop, project, SDK and guarded upstream tool execution.
  fixture.faux.setResponses([
    fauxAssistantMessage(fauxToolCall(tool, args)),
    fauxAssistantMessage("操作完成。"),
  ]);
  await fixture.desktop.send(fixture.command(sessionId), () => undefined);
  const history = await fixture.desktop.history(fixture.projectId, sessionId);
  const result = history
    .filter(
      (entry): entry is SessionHistoryMessage => entry.type === "message" && entry.role === "tool",
    )
    .at(-1);
  expect(result?.toolName).toBe(tool);
  return result!;
}

describe("M6 integrated pi-web-access", () => {
  // Verify public research through the actual pinned plugin and application session boundary.
  // 1. Search, extract HTML and page through the original cached content.
  // 2. Refuse foreign session references and preserve ownership across reopening.
  // 3. Refuse filesystem and privileged inputs before network access.
  it("searches and extracts public pages without approval, then reads the saved continuation", async () => {
    // Keep native extraction and full-content retrieval observable through desktop history.
    // 1. Return a sourced search result through the real Exa MCP adapter.
    // 2. Extract the HTML article with the upstream readability pipeline.
    // 3. Retrieve a later page without another network request.
    mockNetwork();
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    const search = await call(fixture, session.id, "web_search", { query: "灯塔史" });
    expect(search.isError).not.toBe(true);
    expect(search.text).toContain(PAGE);
    const fetched = await call(fixture, session.id, "fetch_content", { url: PAGE });
    expect(fetched.isError).not.toBe(true);
    expect(fetched.text).toContain("灯塔");
    const responseId = resultId(fetched);
    expect(typeof responseId).toBe("string");
    const count = requests.length;
    const page = await call(fixture, session.id, "get_search_content", {
      responseId,
      urlIndex: 0,
      offset: 1200,
      limit: 400,
    });
    expect(page.isError).not.toBe(true);
    expect(page.text).toContain("暴风雨");
    expect(requests).toHaveLength(count);
  });
  it("rejects another session's response ID and restores the owning session after project reopening", async () => {
    // Preserve native JSONL ownership while isolating another live conversation.
    // 1. Cache one public article in session A.
    // 2. Refuse its ID in B without returning article content.
    // 3. Reopen A and read its persisted cache reference.
    mockNetwork();
    const fixture = await setup();
    const a = fixture.desktop.createSession(fixture.projectId);
    const responseId = resultId(await call(fixture, a.id, "fetch_content", { url: PAGE }));
    const b = fixture.desktop.createSession(fixture.projectId);
    const denied = await call(fixture, b.id, "get_search_content", { responseId, urlIndex: 0 });
    expect(denied.isError).toBe(true);
    expect(denied.text).not.toContain("暴风雨");
    const other = await setup();
    const foreign = other.desktop.createSession(other.projectId);
    expect((await call(other, foreign.id, "get_search_content", { responseId })).isError).toBe(
      true,
    );
    await fixture.runtime.close();
    await fixture.runtime.open(fixture.directory);
    const restored = await call(fixture, a.id, "get_search_content", { responseId, urlIndex: 0 });
    expect(restored.isError).not.toBe(true);
    expect(restored.text).toContain("灯塔");
  });
  it.each<JsonObject>([
    { url: "file:///etc/passwd" },
    { url: "https://user:password@93.184.216.34/article" },
    { url: PAGE, auth: true },
    { url: "https://m.youtube.com/watch?v=secret" },
  ])("refuses non-page or privileged input before transport: %j", async (args) => {
    // Keep filesystem, credentials and media outside ordinary public-page access.
    mockNetwork();
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    const denied = await call(fixture, session.id, "fetch_content", args);
    expect(denied.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
  it("blocks private destinations and redirects without contacting their target", async () => {
    // Reuse the plugin's real address policy for both the original URL and redirects.
    // 1. Refuse a loopback target before opening a connection.
    // 2. Return a public response that redirects to the same private address.
    // 3. Verify neither route sends a private request.
    mockNetwork();
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    const direct = await call(fixture, session.id, "fetch_content", {
      url: "http://127.0.0.1/private",
    });
    expect(direct.isError).toBe(true);
    expect(requests).toHaveLength(0);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        requests.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "http://127.0.0.1/private" },
        });
      }),
    );
    const redirect = await call(fixture, session.id, "fetch_content", { url: PAGE });
    expect(redirect.isError).toBe(true);
    expect(requests.every((url) => url === PAGE)).toBe(true);
  });
  it("bounds oversized responses and allows a later ordinary read", async () => {
    // Retain native body limits without damaging the session after a failed page.
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("oversized", {
            headers: { "content-type": "text/html", "content-length": String(6 * 1024 * 1024) },
          }),
      ),
    );
    const large = await call(fixture, session.id, "fetch_content", { url: PAGE });
    expect(large.isError).toBe(true);
    expect(large.text).toContain("响应过大");
    mockNetwork();
    expect((await call(fixture, session.id, "fetch_content", { url: PAGE })).isError).not.toBe(
      true,
    );
  });
  it("hides native plugin setup hints and absolute cache paths when extraction fails", async () => {
    // Keep third-party failure diagnostics outside user-visible history and model context.
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html><title>broken</title></html>", {
            headers: { "content-type": "text/html" },
          }),
      ),
    );
    const result = await call(fixture, session.id, "fetch_content", { url: PAGE });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Web 工具执行失败");
    expect(result.text).not.toContain(root);
    expect(result.text).not.toContain("web-search.json");
    expect(result.text).not.toContain("tinyfishApiKey");
    expect(JSON.stringify(result.details ?? null)).not.toContain(root);
  });
  it("cancels a waiting page independently while another session searches", async () => {
    // Keep independent native sessions responsive while cancelling one pending network request.
    // 1. Hold A's page until its actual tool cancellation signal fires.
    // 2. Complete B's search through the real Exa adapter.
    // 3. Cancel only A and retain B's complete native history.
    const fixture = await setup();
    const a = fixture.desktop.createSession(fixture.projectId);
    const b = fixture.desktop.createSession(fixture.projectId);
    let started!: () => void;
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    const normal = vi.fn(async () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({ results: [{ title: "灯塔", url: PAGE, text: "公开资料" }] }),
            },
          ],
        },
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, options?: RequestInit) => {
        // Wait only for the page and let the other session's search respond normally.
        if (String(input).startsWith("https://mcp.exa.ai/mcp")) return normal();
        started();
        return new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }),
    );
    fixture.faux.setResponses([fauxAssistantMessage(fauxToolCall("fetch_content", { url: PAGE }))]);
    const command = fixture.command(a.id);
    const running = fixture.desktop.send(command, () => undefined);
    await waiting;
    const result = await call(fixture, b.id, "web_search", { query: "灯塔" });
    expect(result.isError).not.toBe(true);
    expect(await fixture.desktop.cancel(command)).toBe(true);
    expect((await running).status).toBe("cancelled");
    expect((await fixture.desktop.history(fixture.projectId, b.id)).length).toBeGreaterThan(1);
  });
  it("reports a native page timeout and keeps the same session usable", async () => {
    // Verify that native network timeout preserves subsequent use of the same conversation.
    // 1. Leave the transport pending until the upstream timeout aborts it.
    // 2. Observe a tool failure without losing the saved session.
    // 3. Restore transport and successfully fetch again in that session.
    const fixture = await setup();
    const session = fixture.desktop.createSession(fixture.projectId);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_input: unknown, options?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          }),
      ),
    );
    const timedOut = await call(fixture, session.id, "fetch_content", { url: PAGE });
    expect(timedOut.isError).toBe(true);
    expect(timedOut.text).toContain("超时");
    mockNetwork();
    expect((await call(fixture, session.id, "fetch_content", { url: PAGE })).isError).not.toBe(
      true,
    );
  });
  it("keeps web tools unavailable when software policy disables the integration", async () => {
    // Refuse a model-requested search when the software-level feature is disabled.
    mockNetwork();
    const disabled = await initializeWebAccess(root, {
      enabled: false,
      fetchTimeoutMs: 2000,
      maxInlineChars: 1000,
    });
    const fixture = await createDesktopChatFixture({ webAccess: disabled });
    fixtures.push(fixture);
    const session = fixture.desktop.createSession(fixture.projectId);
    expect((await call(fixture, session.id, "web_search", { query: "灯塔" })).isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
  it("waits for extension resource cleanup before completing project close", async () => {
    // Preserve the project shutdown boundary when a native extension releases resources asynchronously.
    // 1. Load the real plugin and add a controlled native cleanup hook.
    // 2. Start project close and verify it waits for the resource owner.
    // 3. Release the hook and confirm the close operation completes.
    let begin!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fixture = await createDesktopChatFixture({
      webAccess: async (pi) => {
        // Keep native plugin behavior and delay resource release until explicitly signalled.
        await plugin!(pi);
        pi.on("session_shutdown", async (event) => {
          if (event.reason !== "quit") return;
          begin();
          await released;
        });
      },
    });
    fixtures.push(fixture);
    mockNetwork();
    const session = fixture.desktop.createSession(fixture.projectId);
    await call(fixture, session.id, "web_search", { query: "灯塔" });
    let closed = false;
    const closing = fixture.runtime.close().then(() => {
      closed = true;
    });
    try {
      await started;
      expect(closed).toBe(false);
    } finally {
      release();
      await closing;
    }
    expect(closed).toBe(true);
  });
  it("fails explicitly when an extension cannot load instead of hiding missing tools", async () => {
    // Keep loader diagnostics outside user errors while refusing an incomplete tool environment.
    const fixture = await createDesktopChatFixture({
      webAccess: () => {
        throw new Error("private-path-secret");
      },
    });
    fixtures.push(fixture);
    const session = fixture.desktop.createSession(fixture.projectId);
    await expect(
      fixture.desktop.send(fixture.command(session.id), () => undefined),
    ).rejects.toMatchObject({
      code: "CONFIG_ERROR",
      message: "Agent 扩展加载失败，请检查软件安装与设置。",
    });
  });
});

function resultId(message: SessionHistoryMessage): string {
  // Read the upstream response reference from the native tool's untrusted details.
  const details = message.details;
  if (
    typeof details !== "object" ||
    details === null ||
    !("responseId" in details) ||
    typeof details.responseId !== "string"
  )
    throw new Error("Missing native web response reference");
  return details.responseId;
}
