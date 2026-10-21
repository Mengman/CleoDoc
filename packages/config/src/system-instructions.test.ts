import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { SoftwareConfigService } from "./software-config-service.js";
import { readSystemInstructions } from "./system-instructions.js";

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe("M2 system instruction selection", () => {
  // Verify that the operation M2 system instruction selection.
  // 1. Prepare isolated fixtures for the stated behavior.
  // 2. Exercise the public operation or the controlled failure.
  // 3. Check visible results and release owned resources.
  it("replaces the bundled text with a separate file relative to software home and explicitly resets it", async () => {
    // Verify that the operation replaces the bundled text with a separate file relative to software home and explicitly resets it.
    const root = await fixture();
    const home = path.join(root, "home");
    await mkdir(home);
    const bundledFile = path.join(root, "system.md");
    await writeFile(bundledFile, "软件默认指令");
    await writeFile(path.join(home, "custom.md"), "用户的完整替代指令");
    const config = new SoftwareConfigService({ environment: { CLEODOC_HOME: home } });
    const selectedText = async () =>
      readSystemInstructions({
        bundledFile,
        homeDirectory: home,
        systemInstructionFile: (await config.load()).config.agent.systemInstructionFile,
      });
    expect(await selectedText()).toBe("软件默认指令");
    await config.saveSystemInstructionFile("custom.md");
    expect(await selectedText()).toBe("用户的完整替代指令");
    expect(await readFile(bundledFile, "utf8")).toBe("软件默认指令");
    await config.saveSystemInstructionFile(null);
    expect(await selectedText()).toBe("软件默认指令");
  });

  it.each(["missing.md", "", 42])(
    "rejects selected invalid instructions (%s) without silent fallback",
    async (selected) => {
      // Verify that the operation rejects selected invalid instructions (%s) without silent fallback.
      const root = await fixture();
      const config = new SoftwareConfigService({ environment: { CLEODOC_HOME: root } });
      await writeFile(
        config.userConfigPath,
        `schemaVersion: 1\nagent:\n  systemInstructionFile: ${JSON.stringify(selected)}\n`,
      );
      const load = async () => {
        // Build and inspect isolated fixtures for the public behavior.
        const loaded = await config.load();
        return readSystemInstructions({
          bundledFile: path.join(root, "system.md"),
          homeDirectory: root,
          systemInstructionFile: loaded.config.agent.systemInstructionFile,
        });
      };
      await expect(load()).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    },
  );
});

async function fixture(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m2-instructions-"));
  directories.push(root);
  return root;
}
