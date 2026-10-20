import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { validationChecks } from "./validation.js";

const directories: string[] = [];

afterEach(async () => {
  // Remove only the isolated temporary directories created by this test file.
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()))
      throw new Error("Unexpected cleanup target.");
    await rm(directory, { recursive: true, force: true });
  }
});

describe("pi 1.3.0 SDK integration", () => {
  for (const [name, check] of Object.entries(validationChecks)) {
    it(
      name,
      async () => {
        const directory = await mkdtemp(path.join(tmpdir(), "cleodoc-pi-m0-"));
        directories.push(directory);
        expect(await check(directory)).toBeDefined();
      },
      30_000,
    );
  }
});
