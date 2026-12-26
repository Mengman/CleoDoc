import { openProjectAgent, type ProjectAgentOptions } from "@cleodoc/agent";
import type { ProjectDatabase } from "@cleodoc/database";
import { ChatService, type ProjectRuntime } from "@cleodoc/project";

export async function openDesktopChat(
  runtime: ProjectRuntime<ProjectDatabase>,
  options: ProjectAgentOptions & {
    readonly readSystemInstructions: () => Promise<string>;
  },
): Promise<ChatService> {
  const agent = await openProjectAgent(runtime, options);
  return new ChatService(runtime, agent, options.readSystemInstructions);
}
