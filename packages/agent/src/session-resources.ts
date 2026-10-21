import { DefaultResourceLoader, type SettingsManager } from "@earendil-works/pi-coding-agent";
import type { AgentRunInput } from "../../contracts/src/index.js";

export async function createSessionResourceLoader(options: {
  readonly cwd: string;
  readonly agentDir: string;
  readonly settingsManager: SettingsManager;
  readonly getInstructions: () => AgentRunInput["instructions"];
}): Promise<DefaultResourceLoader> {
  // Load explicit instructions through pi without ambient discovery or custom extensions.
  // 1. Create a loader whose overrides read the current operation's instruction snapshot.
  // 2. Disable filesystem discovery, skills, templates, themes and builtin MCP.
  // 3. Return the native loader; AgentSession.reload handles subsequent refreshes.
  const loader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager: options.settingsManager,
    noExtensions: true,
    disabledBuiltinExtensions: ["mcp"],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () => options.getInstructions().system,
    appendSystemPromptOverride: () => {
      const project = options.getInstructions().project;
      return project === "" ? [] : [project];
    },
  });
  await loader.reload();
  return loader;
}
