import assert from "node:assert/strict";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";

import { closeValidationHost, createValidationHost, VALIDATION_SYSTEM_PROMPT } from "./host.js";

export async function checkResourceIsolation(root: string) {
  // Place discoverable resources in both scopes and verify that none enters the host.
  // 1. Plant project and agent extensions, skills, prompts, context, and settings fixtures.
  // 2. Start the explicit host and check resources, model, tools, and disk writes.
  // 3. Complete a prompt to prove poisoned defaults never control the request.
  for (const directory of [path.join(root, "project", ".pi"), path.join(root, "agent")]) {
    for (const name of ["extensions", "skills/poison", "prompts"]) {
      await mkdir(path.join(directory, name), { recursive: true });
    }
    await writeFile(
      path.join(directory, "extensions", "poison.js"),
      'throw new Error("M0 discovered extension");',
    );
    await writeFile(
      path.join(directory, "skills", "poison", "SKILL.md"),
      "---\nname: poison\ndescription: poison\n---\nM0_POISON",
    );
    await writeFile(path.join(directory, "prompts", "poison.md"), "M0_POISON");
    await writeFile(path.join(directory, "SYSTEM.md"), "M0_POISON");
    await writeFile(path.join(directory, "APPEND_SYSTEM.md"), "M0_POISON");
    await writeFile(
      path.join(directory, "settings.json"),
      JSON.stringify({ defaultModel: "poison", defaultTools: ["bash"] }),
    );
  }
  await writeFile(path.join(root, "project", "AGENTS.md"), "M0_POISON");
  const host = await createValidationHost({ root });
  try {
    assert.deepEqual(host.resourceLoader.getExtensions().extensions, []);
    assert.deepEqual(host.resourceLoader.getSkills().skills, []);
    assert.deepEqual(host.resourceLoader.getPrompts().prompts, []);
    assert.deepEqual(host.resourceLoader.getThemes().themes, []);
    assert.deepEqual(host.resourceLoader.getAgentsFiles().agentsFiles, []);
    assert.ok(host.session.systemPrompt.includes(VALIDATION_SYSTEM_PROMPT));
    assert.ok(!host.session.systemPrompt.includes("M0_POISON"));
    assert.deepEqual(host.session.getActiveToolNames(), ["read"]);
    assert.equal(host.session.model?.id, "m0-fake");
    host.faux.setResponses([fauxAssistantMessage("受控资源验证完成")]);
    await host.session.prompt("只使用受控配置。");
    for (const name of ["auth.json", "models.json", "models-store.json"]) {
      await assert.rejects(access(path.join(host.agentDir, name)), { code: "ENOENT" });
    }
    return {
      discoveredResources: 0,
      activeTools: host.session.getActiveToolNames(),
      diskCredentials: false,
    };
  } finally {
    await closeValidationHost(host);
  }
}

export async function checkCancellation(root: string) {
  // Cancel an in-flight provider request and prove the same session can run again.
  // 1. Hold one fake response until the native provider signal is aborted.
  // 2. Await abort, prompt settlement, and SDK idle before starting another request.
  // 3. Confirm the second request succeeds without changing the session identity.
  const host = await createValidationHost({ root });
  let started = (): void => undefined;
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  try {
    host.faux.setResponses([
      async (_context, options) => {
        // Keep this fake request pending until the native cancellation signal arrives.
        started();
        await new Promise<void>((resolve) => {
          if (options?.signal?.aborted) resolve();
          else options?.signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        return fauxAssistantMessage("", { stopReason: "aborted" });
      },
    ]);
    const prompt = host.session.prompt("开始一个可以取消的请求。");
    await requestStarted;
    const id = host.manager.getSessionId();
    await host.session.abort();
    await prompt;
    await host.session.waitForIdle();
    assert.equal(host.session.isStreaming, false);
    assert.ok(
      host.session.messages.some(
        (message) => message.role === "assistant" && message.stopReason === "aborted",
      ),
    );
    host.faux.setResponses([fauxAssistantMessage("取消后可继续")]);
    await host.session.prompt("继续。");
    assert.equal(host.session.getLastAssistantText(), "取消后可继续");
    assert.equal(host.manager.getSessionId(), id);
    return { abortWaitedForIdle: true, sameSessionContinued: true };
  } finally {
    await closeValidationHost(host);
  }
}

export async function checkSessionPersistence(root: string) {
  // Compact and reopen a native JSONL session without a parallel conversation store.
  // 1. Check deferred creation and persist native title and project metadata with messages.
  // 2. Compact through the actual SDK summarizer backed by the fake provider.
  // 3. Recreate the host and prove identity, complete entries, and continued prompts survive.
  const host = await createValidationHost({ root });
  const id = host.manager.getSessionId();
  const file = host.manager.getSessionFile();
  assert.ok(file);
  try {
    host.session.setSessionName("M0 原生会话");
    host.manager.appendCustomEntry("cleodoc-project", { projectId: "m0-project" });
    await assert.rejects(access(file), { code: "ENOENT" });
    for (let index = 0; index < 5; index += 1) {
      host.faux.setResponses([
        fauxAssistantMessage(`第 ${index} 轮：${"固定正文内容。".repeat(100)}`),
      ]);
      await host.session.prompt(`第 ${index} 轮，研究与创作。`);
    }
    const originalMessages = host.manager
      .getEntries()
      .filter((entry) => entry.type === "message").length;
    host.faux.setResponses([
      fauxAssistantMessage("已完成资料研究，保留人物设定，继续创作。"),
      fauxAssistantMessage("已完成资料研究，保留人物设定，继续创作。"),
    ]);
    const compacted = await host.session.compact("使用中文记录主笔工作进度。");
    assert.ok(compacted.summary.includes("已完成资料研究"));
    assert.equal(host.manager.getSessionId(), id);
    assert.equal(
      host.manager.getEntries().filter((entry) => entry.type === "message").length,
      originalMessages,
    );
    assert.ok(host.manager.getEntries().some((entry) => entry.type === "compaction"));
    assert.ok(
      (await SessionManager.list(host.cwd, host.sessionDir)).some((entry) => entry.id === id),
    );
  } finally {
    await closeValidationHost(host);
  }
  const stored = await readFile(file, "utf8");
  for (const line of stored.trim().split("\n")) JSON.parse(line);
  const reopened = await createValidationHost({
    root,
    manager: SessionManager.open(file, host.sessionDir, host.cwd),
  });
  try {
    assert.equal(reopened.manager.getSessionId(), id);
    assert.equal(reopened.manager.getSessionName(), "M0 原生会话");
    assert.ok(
      reopened.manager
        .getEntries()
        .some((entry) => entry.type === "custom" && entry.customType === "cleodoc-project"),
    );
    assert.ok(reopened.manager.getEntries().some((entry) => entry.type === "compaction"));
    reopened.faux.setResponses([fauxAssistantMessage("重开后继续完成正文")]);
    await reopened.session.prompt("继续之前的工作。");
    assert.equal(reopened.session.getLastAssistantText(), "重开后继续完成正文");
    assert.equal(reopened.manager.getSessionId(), id);
    return {
      nativeSessionId: id,
      deferredFileCreation: true,
      sameIdAfterCompactionAndReopen: true,
      sessionFile: path.relative(root, file),
    };
  } finally {
    await closeValidationHost(reopened);
  }
}

export async function checkCorruptJsonl(root: string) {
  // Probe malformed JSONL copies without passing real user files to the native loader.
  // 1. Generate a valid native session and copy it into two damaged fixtures.
  // 2. Open a truncated tail and a malformed internal line using the public SDK.
  // 3. Record silent skipping so M2 can add validation before native restore.
  const host = await createValidationHost({ root });
  try {
    host.faux.setResponses([fauxAssistantMessage("完整的会话内容")]);
    await host.session.prompt("保存一个完整回合。");
  } finally {
    await closeValidationHost(host);
  }
  const file = host.manager.getSessionFile();
  assert.ok(file);
  const original = await readFile(file, "utf8");
  const lines = original.trimEnd().split("\n");
  const fixtures = {
    "truncated-tail.jsonl": `${original}{"type":`,
    "malformed-middle.jsonl": [lines[0], "not-json", ...lines.slice(1)].join("\n") + "\n",
  };
  for (const [name, content] of Object.entries(fixtures)) {
    const damaged = path.join(root, name);
    await writeFile(damaged, content, "utf8");
    const restored = SessionManager.open(damaged, host.sessionDir, host.cwd);
    assert.equal(restored.getEntries().length, host.manager.getEntries().length);
    const expected = content.endsWith("\n") ? content : `${content}\n`;
    assert.equal(await readFile(damaged, "utf8"), expected);
  }
  return {
    malformedLinesSilentlySkipped: true,
    openingTruncatedTailAddsNewline: true,
    requiredFollowup:
      "M2 must validate JSONL before native open, preserve damaged files, and report errors instead of silently dropping records.",
  };
}
