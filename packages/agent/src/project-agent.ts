import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  createProjectTools,
  createWebAccessExtension,
  initializeWebAccess,
  WEB_ACCESS_TOOL_NAMES,
  type ApplicationApprovals,
  type ProjectToolContext,
} from "../../agent-tools/src/index.js";
import { PiSessions, type PiSessionsOptions } from "./pi-sessions.js";

export interface ProjectAgentOptions extends Pick<
  PiSessionsOptions,
  "agentDir" | "getConfig" | "readApiKey" | "streamSimple" | "idleTimeoutMs"
> {
  readonly approvals: ApplicationApprovals;
  readonly webAccessPlugin?: ExtensionFactory;
}

export async function openProjectAgent(
  runtime: ProjectToolContext,
  options: ProjectAgentOptions,
): Promise<PiSessions> {
  // Assemble the project's native agent and tools without application-specific dependencies.
  // 1. Load the configured web plugin unless an explicit factory was supplied.
  // 2. Bind project tools and the selected extension to the project execution boundary.
  // 3. Open native session management with the application's model and credential callbacks.
  const webAccessPlugin =
    options.webAccessPlugin ??
    (await initializeWebAccess(options.agentDir, options.getConfig().web));
  return PiSessions.open({
    root: runtime.project.root,
    projectId: runtime.project.manifest.id,
    signal: runtime.signal,
    agentDir: options.agentDir,
    tools: createProjectTools(runtime, options.approvals),
    extensions:
      webAccessPlugin === undefined
        ? undefined
        : {
            factories: [createWebAccessExtension(webAccessPlugin, runtime, options.approvals)],
            toolNames: WEB_ACCESS_TOOL_NAMES,
          },
    getConfig: options.getConfig,
    readApiKey: options.readApiKey,
    streamSimple: options.streamSimple,
    idleTimeoutMs: options.idleTimeoutMs,
  });
}
