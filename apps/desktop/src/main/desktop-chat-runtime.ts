import { PiSessions, type PiSessionsOptions } from "../../../../packages/agent/src/index.js";
import {
  createProjectTools,
  type ApplicationApprovals,
} from "../../../../packages/agent-tools/src/index.js";
import type { ProjectDatabase } from "../../../../packages/database/src/index.js";
import { ChatService, type ProjectRuntime } from "../../../../packages/project/src/index.js";

export async function openDesktopChat(
  runtime: ProjectRuntime<ProjectDatabase>,
  options: {
    readonly agentDir: string;
    readonly approvals: ApplicationApprovals;
    readonly getConfig: PiSessionsOptions["getConfig"];
    readonly readApiKey: PiSessionsOptions["readApiKey"];
    readonly readSystemInstructions: () => Promise<string>;
    readonly streamSimple?: PiSessionsOptions["streamSimple"];
  },
): Promise<ChatService> {
  // Bind one project runtime to native pi sessions and the application's approval bridge.
  const agent = await PiSessions.open({
    root: runtime.project.root,
    projectId: runtime.project.manifest.id,
    signal: runtime.signal,
    agentDir: options.agentDir,
    tools: createProjectTools(runtime, options.approvals),
    getConfig: options.getConfig,
    readApiKey: options.readApiKey,
    streamSimple: options.streamSimple,
  });
  return new ChatService(runtime, agent, options.readSystemInstructions);
}
