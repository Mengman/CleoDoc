import {
  DefaultResourceLoader,
  type ExtensionFactory,
  type SettingsManager,
} from "@earendil-works/pi-coding-agent";

export interface SessionInstructionReaders {
  readonly readSystem: () => Promise<string>;
  readonly readProject: () => Promise<{ content: string }>;
}

export async function createSessionResources(options: {
  readonly cwd: string;
  readonly agentDir: string;
  readonly settingsManager: SettingsManager;
  readonly instructions: SessionInstructionReaders;
  readonly extensions?: ExtensionFactory[];
}) {
  // Build a controlled loader whose explicit snapshots are refreshed before each generation.
  // 1. Read both instruction files before constructing any SDK resource loader.
  // 2. Disable ambient resource discovery, including AGENTS and SYSTEM files.
  // 3. Refresh both snapshots together; callers reload their idle native session afterwards.
  let snapshot = await readSnapshot(options.instructions);
  const loader = new DefaultResourceLoader({
    cwd: options.cwd,
    agentDir: options.agentDir,
    settingsManager: options.settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: snapshot.system,
    systemPromptOverride: () => snapshot.system,
    appendSystemPromptOverride: () => (snapshot.project === "" ? [] : [snapshot.project]),
    extensionFactories: options.extensions ?? [],
  });
  await loader.reload();
  return {
    loader,
    async refresh(): Promise<void> {
      snapshot = await readSnapshot(options.instructions);
      await loader.reload();
    },
  };
}

async function readSnapshot(readers: SessionInstructionReaders) {
  const [system, project] = await Promise.all([readers.readSystem(), readers.readProject()]);
  return { system, project: project.content };
}
