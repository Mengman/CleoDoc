import {
  openProjectAgent,
  type ProjectAgentOptions,
} from "../../../../packages/agent/src/index.js";
import type { ProjectDatabase } from "../../../../packages/database/src/index.js";
import { ChatService, type ProjectRuntime } from "../../../../packages/project/src/index.js";

export async function openDesktopChat(
  runtime: ProjectRuntime<ProjectDatabase>,
  options: ProjectAgentOptions & {
    readonly readSystemInstructions: () => Promise<string>;
  },
): Promise<ChatService> {
  const agent = await openProjectAgent(runtime, options);
  return new ChatService(runtime, agent, options.readSystemInstructions);
}
