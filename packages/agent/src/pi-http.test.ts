import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { createChatFixture, type ChatFixture } from "../../../test/pi-chat-fixture.js";

const fixtures: ChatFixture[] = [];
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function endpoint(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<string> {
  // Project native session metadata.
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing local test endpoint");
  return `http://127.0.0.1:${address.port}/v1`;
}

async function setup(): Promise<ChatFixture> {
  const fixture = await createChatFixture(undefined, { nativeHttp: true });
  fixtures.push(fixture);
  return fixture;
}

describe("M4 native model HTTP adapter", () => {
  // Verify M4 native model HTTP adapter.
  // 1. Arrange explicit project inputs and isolated dependencies.
  // 2. Exercise the requested operation through its existing owner.
  // 3. Check the visible result and retained project facts.
  it("uses pi's OpenAI-compatible protocol with only the configured endpoint, model and memory credential", async () => {
    // Verify uses pi's OpenAI-compatible protocol with only the configured endpoint, model and memory credential.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    let receivedBody = "";
    let receivedAuthorization: string | undefined;
    let receivedPath: string | undefined;
    const baseUrl = await endpoint((request, response) => {
      // Handle the scoped operation without exposing unsafe technical details.
      receivedAuthorization = request.headers.authorization;
      receivedPath = request.url;
      request.on("data", (chunk: Buffer) => {
        receivedBody += chunk.toString("utf8");
      });
      request.on("end", () => {
        // Verify end.
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(
          `data: ${JSON.stringify({ id: "local-fake", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "原生 HTTP 调用完成。" }, finish_reason: null }] })}\n\n`,
        );
        response.write(
          `data: ${JSON.stringify({ id: "local-fake", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 8, total_tokens: 108 } })}\n\n`,
        );
        response.end("data: [DONE]\n\n");
      });
    });
    fixture.config.llm.providers["openai-compatible"]!.baseUrl = baseUrl;
    const created = fixture.chat.create();
    const result = await fixture.chat.send({ sessionId: created.id, text: "使用明确选择的模型。" });
    expect(result.text).toBe("原生 HTTP 调用完成。");
    expect(receivedPath).toBe("/v1/chat/completions");
    expect(receivedAuthorization).toBe(`Bearer ${fixture.credentials.key}`);
    const body = JSON.parse(receivedBody);
    expect(body).toMatchObject({ model: "writer", stream: true });
    expect(body.max_completion_tokens ?? body.max_tokens).toBe(
      fixture.config.llm.providers["openai-compatible"]!.models.writer!.maxOutputTokens,
    );
    expect(receivedBody).not.toContain(fixture.credentials.key!);
    const manager = await fixture.manager(created.id);
    expect(await readFile(manager.getSessionFile()!, "utf8")).not.toContain(
      fixture.credentials.key!,
    );
  });

  it("uses an updated endpoint and key on the next turn while retaining the same conversation", async () => {
    // Apply explicit connection changes between turns without losing the previous dialogue.
    // 1. Serve two local OpenAI-compatible endpoints and record their requests.
    // 2. Change the endpoint, credential and model after the first completed turn.
    // 3. Confirm the next request uses the new settings and includes the prior conversation.
    const fixture = await setup();
    const received: { endpoint: string; authorization: string | undefined; body: string }[] = [];
    const connect = async (label: string): Promise<string> =>
      endpoint((request, response) => {
        // Return a deterministic native protocol response after recording the complete request.
        let body = "";
        request.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        request.on("end", () => {
          received.push({ endpoint: label, authorization: request.headers.authorization, body });
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.write(
            `data: ${JSON.stringify({ id: label, object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: label }, finish_reason: null }] })}\n\n`,
          );
          response.write(
            `data: ${JSON.stringify({ id: label, object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`,
          );
          response.end("data: [DONE]\n\n");
        });
      });
    const provider = fixture.config.llm.providers["openai-compatible"]!;
    provider.baseUrl = await connect("first endpoint");
    const session = fixture.chat.create();
    const firstKey = fixture.credentials.key;
    expect((await fixture.chat.send({ sessionId: session.id, text: "保留原来的任务" })).text).toBe(
      "first endpoint",
    );
    provider.baseUrl = await connect("second endpoint");
    provider.models.revised = { ...provider.models.writer!, displayName: "Revised model" };
    fixture.config.llm.selectedModel = "revised";
    fixture.credentials.key = "rotated-explicit-test-key";
    expect((await fixture.chat.send({ sessionId: session.id, text: "继续任务" })).text).toBe(
      "second endpoint",
    );
    expect(received).toHaveLength(2);
    expect(received[0]!.authorization).toBe(`Bearer ${firstKey}`);
    expect(received[1]!.authorization).toBe(`Bearer ${fixture.credentials.key}`);
    expect(received[1]!.endpoint).toBe("second endpoint");
    expect(JSON.parse(received[1]!.body)).toMatchObject({ model: "revised" });
    expect(received[1]!.body).toContain("保留原来的任务");
    expect(received[1]!.body).toContain("first endpoint");
    expect((await fixture.chat.list()).sessions).toMatchObject([{ id: session.id }]);
  });

  it("sanitizes a real protocol authentication error before persisting the assistant failure", async () => {
    // Verify sanitizes a real protocol authentication error before persisting the assistant failure.
    // 1. Arrange explicit project inputs and isolated dependencies.
    // 2. Exercise the requested operation through its existing owner.
    // 3. Check the visible result and retained project facts.
    const fixture = await setup();
    const baseUrl = await endpoint((_request, response) => {
      // Handle the scoped operation without exposing unsafe technical details.
      response.writeHead(401, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          error: {
            message: `Invalid API key ${fixture.credentials.key}`,
            type: "authentication_error",
          },
        }),
      );
    });
    fixture.config.llm.providers["openai-compatible"]!.baseUrl = baseUrl;
    const created = fixture.chat.create();
    await expect(
      fixture.chat.send({ sessionId: created.id, text: "测试认证错误。" }),
    ).rejects.toMatchObject({ code: "PROVIDER_AUTH_ERROR" });
    expect(JSON.stringify(await fixture.chat.history(created.id))).not.toContain(
      fixture.credentials.key!,
    );
    const manager = await fixture.manager(created.id);
    expect(await readFile(manager.getSessionFile()!, "utf8")).not.toContain(
      fixture.credentials.key!,
    );
  });

  it.each([false, true])(
    "uses native request timeout before and after an existing turn: %s",
    async (existing) => {
      // Apply the configured timeout through pi for both initial and reused sessions.
      // 1. Optionally complete an earlier request with the ordinary timeout setting.
      // 2. Select a nonresponding endpoint and a short native request timeout.
      // 3. Verify a stable timeout outcome is also recorded in the original session.
      const fixture = await setup();
      const provider = fixture.config.llm.providers["openai-compatible"]!;
      const created = fixture.chat.create();
      if (existing) {
        provider.baseUrl = await endpoint((_request, response) => {
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.end(
            `data: ${JSON.stringify({ id: "ready", choices: [{ index: 0, delta: { role: "assistant", content: "已就绪" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          );
        });
        await fixture.chat.send({ sessionId: created.id, text: "先完成一轮。" });
      }
      provider.baseUrl = await endpoint(() => undefined);
      fixture.config.llm.timeouts.connectionMs = 30;
      await expect(
        fixture.chat.send({ sessionId: created.id, text: "等待无响应的服务。" }),
      ).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
      expect(
        (await fixture.chat.history(created.id)).some(
          (entry) => entry.type === "message" && entry.errorMessage?.includes("PROVIDER_TIMEOUT"),
        ),
      ).toBe(true);
    },
  );
});
