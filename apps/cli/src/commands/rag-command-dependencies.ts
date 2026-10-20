import { getSoftwareConfig } from "../../../../packages/config/src/index.js";
import { resolveProjectRoot, type CliCommandContext } from "./command-context.js";
import type { RagCommandDependencies } from "./rag-command-types.js";

export function createRagCommandDependencies(context: CliCommandContext): RagCommandDependencies {
  // Reuse material services owned by the command project lifecycle.
  return {
    output: context.output,
    defaultDebug: getSoftwareConfig().debug.enabled,
    resolveProjectRoot: async (explicitProject) =>
      await resolveProjectRoot(context, explicitProject),
    openMaterials: async (projectRoot) => {
      return (await context.projectService.open(projectRoot)).materials;
    },
    closeProject: async () => await context.projectService.close(),
  };
}
