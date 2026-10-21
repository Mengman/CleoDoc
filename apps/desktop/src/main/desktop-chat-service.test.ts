import { describe, expect, it } from "vitest";
import { DesktopChatService } from "./desktop-chat-service.js";

describe("Desktop chat migration boundary", () => {
  // Verify that the operation Desktop chat migration boundary.
  it("explicitly refuses legacy chat until the native pi Desktop adapter is connected", async () => {
    // Verify that the operation explicitly refuses legacy chat until the native pi Desktop adapter is connected.
    const chat = new DesktopChatService();
    await expect(chat.createConversation("开始创作")).rejects.toMatchObject({
      code: "FEATURE_UNAVAILABLE",
    });
    await expect(
      chat.send(
        { requestId: "request", conversationId: "session", prompt: "继续" },
        () => undefined,
      ),
    ).rejects.toMatchObject({ code: "FEATURE_UNAVAILABLE" });
  });
});
