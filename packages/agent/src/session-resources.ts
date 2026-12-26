import {
  DefaultResourceLoader,
  type ExtensionFactory,
  type SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { AppError } from "@cleodoc/contracts";
import type { AgentRunInput } from "@cleodoc/contracts";

export async function createSessionResourceLoader(options: {
  readonly cwd: string;
  readonly agentDir: string;
  readonly extensions?: readonly ExtensionFactory[];
  readonly settingsManager: SettingsManager;
  readonly getInstructions: () => AgentRunInput["instructions"];
}): Promise<DefaultResourceLoader> {
  // Load explicit instructions through pi without ambient discovery.
  // 1. Create a loader whose overrides read the current operation's instruction snapshot.
  // 2. Disable filesystem discovery, skills, templates, themes and builtin MCP.
  // 3. Return the native loader; AgentSession.reload handles subsequent refreshes.
  const loader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager: options.settingsManager,
    noExtensions: true,
    extensionFactories: [...(options.extensions ?? [])],
    disabledBuiltinExtensions: ["mcp"],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () => options.getInstructions().system,
    appendSystemPromptOverride: () => {
      const { project, skills } = options.getInstructions();
      return [
        ...(project === "" ? [] : [project]),
        ...(skills ?? []).filter((skill) => skill.trim() !== ""),
      ];
    },
  });
  await loader.reload();
  if (loader.getExtensions().errors.length > 0)
    throw new AppError("CONFIG_ERROR", "Agent 扩展加载失败，请检查软件安装与设置。");
  return loader;
}
