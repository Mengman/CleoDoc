import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { PI_VALIDATION_VERSION } from "./host.js";
import {
  checkCancellation,
  checkCorruptJsonl,
  checkResourceIsolation,
  checkSessionPersistence,
} from "./session-checks.js";
import { checkToolBoundaries, checkTools } from "./tool-checks.js";

export const validationChecks = {
  resources: checkResourceIsolation,
  tools: checkTools,
  "tool-boundaries": checkToolBoundaries,
  cancellation: checkCancellation,
  persistence: checkSessionPersistence,
  "damaged-jsonl": checkCorruptJsonl,
};

export async function runPiValidation(root: string) {
  // Run the same integration checks in Node and Electron and retain inspectable evidence.
  // 1. Execute each check in its own isolated project and collect observable results.
  // 2. Save failures and successes before reporting the overall exit status.
  // 3. Leave generated JSONL and fixtures in the ignored validation directory.
  await mkdir(root, { recursive: true });
  const checks: {
    name: string;
    status: "passed" | "failed";
    evidence?: unknown;
    error?: string;
  }[] = [];
  for (const [name, check] of Object.entries(validationChecks)) {
    try {
      const evidence = await check(path.join(root, name));
      checks.push({ name, status: "passed", evidence });
    } catch (error) {
      checks.push({
        name,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const report = {
    sdk: `@earendil-works/pi-coding-agent@${PI_VALIDATION_VERSION}`,
    node: process.versions.node,
    electron: process.versions.electron ?? null,
    platform: process.platform,
    arch: process.arch,
    checkedAt: new Date().toISOString(),
    checks,
  };
  const reportPath = path.join(root, "report.json");
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(report, null, 2));
  console.log(`M0 evidence: ${reportPath}`);
  if (checks.some((check) => check.status === "failed"))
    throw new Error("M0 SDK validation failed; inspect report.json.");
  return report;
}
