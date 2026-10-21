import { createFileTools } from "./file-tools.js";
import { createMaterialTools } from "./material-tools.js";
import type { ProjectToolContext } from "./guard-tool.js";
import type { ApplicationApprovals } from "./tool-authorization.js";

export * from "./tool-authorization.js";
export * from "./guard-tool.js";
export * from "./web-access.js";

export function createProjectTools(runtime: ProjectToolContext, approvals: ApplicationApprovals) {
  return [...createFileTools(runtime, approvals), ...createMaterialTools(runtime, approvals)];
}
