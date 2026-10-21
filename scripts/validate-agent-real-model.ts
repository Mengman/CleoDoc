import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { createDesktopMaterialServiceOptions } from "../apps/desktop/src/main/desktop-material-service-options.js";
import { ApplicationApprovals, createProjectTools } from "../packages/agent-tools/src/index.js";
import { PiSessions } from "../packages/agent/src/index.js";
import {
  initializeSoftwareConfig,
  readSystemInstructions,
  SoftwareConfigService,
} from "../packages/config/src/index.js";
import { AppError } from "../packages/contracts/src/index.js";
import { acquireProjectWriteLock, ProjectDatabase } from "../packages/database/src/index.js";
import { createMaterialCapabilities } from "../packages/material/src/index.js";
import { ChatService, ProjectService } from "../packages/project/src/index.js";

async function validate(): Promise<void> {
  // Exercise the production adapters against explicitly configured remote and local models.
  // 1. Require an explicit process credential and write approval before creating an isolated sample.
  // 2. Use synthetic project data for RAG, authorized writing and two native compactions.
  // 3. Reopen the same session, compare complete history and retain evidence for review.
  const apiKey = process.env.CLEODOC_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "")
    throw new AppError(
      "PROVIDER_AUTH_ERROR",
      "真实模型验证需要为当前进程设置 CLEODOC_API_KEY，不会读取或打印密钥文件。",
    );
  if (process.env.CLEODOC_REAL_MODEL_ALLOW_WRITE !== "1")
    throw new AppError(
      "TOOL_AUTHORIZATION_DENIED",
      "请先检查本验证脚本，再设置 CLEODOC_REAL_MODEL_ALLOW_WRITE=1，批准工具修改独立验收样例项目。",
    );
  const config = structuredClone((await initializeSoftwareConfig()).config);
  const configuration = new SoftwareConfigService();
  config.agent.compaction = { enabled: false, reserveTokens: 512, keepRecentTokens: 128 };
  const output = path.resolve(".npm-cache", "agent-real-model", `real-${Date.now()}`);
  const directory = path.join(output, "project");
  await mkdir(output, { recursive: true });
  const materials = createDesktopMaterialServiceOptions(config, path.resolve("resources"));
  const approvals = new ApplicationApprovals(async (request) => {
    console.log(request.message);
    return "allow_once";
  });
  const service = new ProjectService<
    ProjectDatabase,
    { chat: ChatService; close(): Promise<void> }
  >({
    openDatabase: (root, projectId) =>
      ProjectDatabase.open(root, { projectId, busyTimeoutMs: config.database.busyTimeoutMs }),
    acquireWriteLock: acquireProjectWriteLock,
    materials,
    createMaterialCapabilities: (project, database) =>
      createMaterialCapabilities(project, database, materials),
    openServices: async (runtime) => {
      // Handle the scoped operation without exposing unsafe technical details.
      const agent = await PiSessions.open({
        root: runtime.project.root,
        projectId: runtime.project.manifest.id,
        signal: runtime.signal,
        agentDir: path.join(output, "agent"),
        getConfig: () => config,
        tools: createProjectTools(runtime, approvals),
        readApiKey: async () => apiKey,
      });
      const chat = new ChatService(runtime, agent, () =>
        readSystemInstructions({
          bundledFile: path.resolve("resources/system.md"),
          homeDirectory: configuration.homeDirectory,
          systemInstructionFile: config.agent.systemInstructionFile,
        }),
      );
      return { chat, close: () => chat.close() };
    },
  });
  try {
    const runtime = await service.createAndOpen(directory);
    await runtime.materials.addText("灯塔守卫凌晨三点更换煤油灯，信件藏在铜灯座下。", {
      title: "灯塔验收资料",
    });
    await runtime.materials.embedIndex();
    const chat = runtime.services!.chat;
    const session = chat.create();
    await chat.rename(session.id, "真实模型验收");
    await chat.send({
      sessionId: session.id,
      text: "仅使用当前项目的灯塔验收资料。先调用 search_materials 查询灯塔守卫，再根据查询结果创作约300字正文，用 write 创建 chapter.md，expectedContentHash 为 null。最后简短报告。",
    });
    assert.ok((await runtime.documents.read("chapter.md")).content.length > 0);
    for (let index = 0; index < 2; index++) {
      await chat.send({
        sessionId: session.id,
        text: "列出8条后续创作与修订事项，每条至少20字；不要修改文件。",
      });
      await chat.compact({ sessionId: session.id });
    }
    const before = await chat.history(session.id);
    assert.equal(before.filter((entry) => entry.type === "compaction").length, 2);
    assert.ok(
      before.some(
        (entry) =>
          entry.type === "message" &&
          entry.role === "tool" &&
          entry.toolName === "search_materials" &&
          !entry.isError,
      ),
    );
    assert.ok(
      before.some(
        (entry) =>
          entry.type === "message" &&
          entry.role === "tool" &&
          entry.toolName === "write" &&
          !entry.isError,
      ),
    );
    await service.close();
    const reopened = await service.open(directory);
    assert.deepEqual(await reopened.services!.chat.history(session.id), before);
    const result = await reopened.services!.chat.send({
      sessionId: session.id,
      text: "简要说明目前进度，不调用工具。",
    });
    assert.equal(result.sessionId, session.id);
    assert.equal(result.status, "completed");
    await writeFile(
      path.join(output, "report.json"),
      JSON.stringify(
        {
          sdk: "1.3.0",
          providerId: config.llm.selectedProvider,
          modelId: config.llm.selectedModel,
          sessionId: session.id,
          compactions: 2,
          fullHistorySurvivedReopen: true,
          authorizedWrite: true,
          fixtureOnly: true,
          verificationCompaction: config.agent.compaction,
        },
        null,
        2,
      ),
    );
    console.log(`真实模型验证通过，证据目录：${path.relative(process.cwd(), output)}`);
  } finally {
    await service.close();
  }
}

await validate().catch((error: unknown) => {
  // Handle the scoped operation without exposing unsafe technical details.
  console.error(
    error instanceof AppError
      ? `${error.code}: ${error.message}`
      : "真实模型验证未通过；请检查样例文件和配置。详情未输出，以保护凭据和用户内容。",
  );
  process.exitCode = 1;
});
