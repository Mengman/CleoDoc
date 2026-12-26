import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  DesktopCredentialStore,
  type DesktopSecretProtection,
} from "./desktop-credential-store.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("DesktopCredentialStore", () => {
  it("persists only protected API key bytes and isolates providers by slot", async () => {
    // Verify that encrypted credential files never contain plaintext and stay isolated per provider.
    const fixture = await createFixture();
    await fixture.store.saveApiKey("openai-compatible", "sk-private-value");
    await fixture.store.saveApiKey("tavily-search", "tvly-secret-value");

    const fileBytes = await readFile(path.join(fixture.credentialsDir, "openai-compatible.bin"));
    expect(fileBytes.toString("utf8")).not.toContain("sk-private-value");
    expect(await fixture.store.readApiKey("openai-compatible")).toBe("sk-private-value");
    expect(await fixture.store.readApiKey("tavily-search")).toBe("tvly-secret-value");
    expect(await fixture.store.readApiKey("unconfigured-provider")).toBeUndefined();

    await fixture.store.deleteApiKey("tavily-search");
    await expect(fixture.store.hasApiKey("tavily-search")).resolves.toBe(false);
  });

  it("refuses to persist when secure OS protection is unavailable", async () => {
    // Verify that an unavailable system key store cannot fall back to plaintext persistence.
    const fixture = await createFixture(false);

    await expect(
      fixture.store.saveApiKey("openai-compatible", "sk-private-value"),
    ).rejects.toMatchObject({
      code: "CONFIG_ERROR",
    });
    await expect(fixture.store.hasApiKey("openai-compatible")).resolves.toBe(false);
  });
});

async function createFixture(available = true): Promise<{
  readonly credentialsDir: string;
  readonly store: DesktopCredentialStore;
}> {
  // Create an isolated credential directory backed by reversible fake protection.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-credentials-"));
  temporaryDirectories.push(root);
  const protection: DesktopSecretProtection = {
    isAvailable: async () => available,
    encrypt: async (value) => Buffer.from(value, "utf8").reverse(),
    decrypt: async (value) => ({
      result: Buffer.from(value).reverse().toString("utf8"),
      shouldReEncrypt: false,
    }),
  };
  const credentialsDir = path.join(root, "credentials");
  return { credentialsDir, store: new DesktopCredentialStore(credentialsDir, protection) };
}
