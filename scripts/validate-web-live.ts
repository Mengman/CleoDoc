import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fauxAssistantMessage, fauxToolCall, type JsonObject } from "@earendil-works/pi-ai";
import type { SessionHistoryMessage } from "../packages/contracts/src/index.js";
import { createDesktopChatFixture, type DesktopChatFixture } from "../test/desktop-chat-fixture.js";

async function main(): Promise<void> {
  // Validate the pinned plugin against public services without model credentials or user projects.
  // 1. Create isolated plugin policy, native sessions and deterministic agent responses.
  // 2. Search via actual Exa MCP, fetch a public RFC and read its cached continuation.
  // 3. Report source evidence and release all accepted project work.
  const parent = path.resolve(".npm-cache", "web-live");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(path.join(parent, "public-"));
  const fixture = await createDesktopChatFixture({
    webEnabled: true,
    agentDir: path.join(root, "pi"),
  });
  try {
    const session = fixture.desktop.createSession(fixture.projectId);
    const search = await call(fixture, session.id, "web_search", {
      query: "RFC 9110 HTTP Semantics",
      numResults: 3,
    });
    assert.ok(!search.isError, search.text);
    assert.match(search.text, /https?:\/\//u);
    const fetched = await call(fixture, session.id, "fetch_content", {
      url: "https://www.rfc-editor.org/rfc/rfc9110.txt",
    });
    assert.ok(!fetched.isError, fetched.text);
    assert.match(fetched.text, /HTTP Semantics/u);
    const details = fetched.details;
    assert.ok(
      typeof details === "object" &&
        details !== null &&
        "responseId" in details &&
        typeof details.responseId === "string",
    );
    const more = await call(fixture, session.id, "get_search_content", {
      responseId: details.responseId,
      urlIndex: 0,
      offset: 12000,
      limit: 1000,
    });
    assert.ok(!more.isError, more.text);
    assert.ok(more.text.length > 100);
    const report = {
      passed: true,
      search: search.text,
      page: "https://www.rfc-editor.org/rfc/rfc9110.txt",
      continuationChars: more.text.length,
      evidenceDirectory: root,
    };
    await writeFile(path.join(root, "report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await fixture.close();
  }
}

async function call(
  fixture: DesktopChatFixture,
  sessionId: string,
  tool: string,
  args: JsonObject,
): Promise<SessionHistoryMessage> {
  // Exercise the production desktop and native tool chain with a deterministic agent request.
  fixture.faux.setResponses([
    fauxAssistantMessage(fauxToolCall(tool, args)),
    fauxAssistantMessage("完成。"),
  ]);
  await fixture.desktop.send(fixture.command(sessionId), () => undefined);
  const entries = await fixture.desktop.history(fixture.projectId, sessionId);
  const result = entries
    .filter(
      (entry): entry is SessionHistoryMessage => entry.type === "message" && entry.role === "tool",
    )
    .at(-1);
  assert.ok(result);
  return result;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Live Web validation failed");
  process.exitCode = 1;
});
