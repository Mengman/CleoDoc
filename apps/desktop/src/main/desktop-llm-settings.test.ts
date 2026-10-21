import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import {
  getSoftwareConfig,
  initializeSoftwareConfig,
} from "../../../../packages/config/src/index.js";
import { DesktopCredentialStore } from "./desktop-credential-store.js";
import { DesktopLlmSettingsService } from "./desktop-llm-settings.js";

const roots: string[] = [];
afterEach(async () => {
  // Remove only the isolated test directories registered by this fixture.
  for (const root of roots.splice(0)) {
    if (
      path.dirname(root) !== path.resolve(tmpdir()) ||
      !path.basename(root).startsWith("cleodoc-m5-settings-")
    )
      throw new Error("Unexpected cleanup target");
    await rm(root, { recursive: true, force: true });
  }
});
async function setup(): Promise<{
  settings: DesktopLlmSettingsService;
  credentials: DesktopCredentialStore;
}> {
  // Load an isolated two-model catalog and a test-only secret protection adapter.
  // 1. Copy the packaged defaults and add one explicitly configured alternate model.
  // 2. Initialize the real configuration runtime in a temporary home.
  // 3. Reuse the desktop settings service and encrypted-file credential boundary.
  const root = await mkdtemp(path.join(tmpdir(), "cleodoc-m5-settings-"));
  roots.push(root);
  const defaults = parse(
    await readFile(path.resolve("resources/config/software-default.yaml"), "utf8"),
  );
  defaults.llm.providers["openai-compatible"].models.revised = {
    ...structuredClone(defaults.llm.providers["openai-compatible"].models["deepseek-v4-flash"]),
    displayName: "Revised writer",
  };
  const defaultConfigPath = path.join(root, "defaults.yaml");
  await writeFile(defaultConfigPath, stringify(defaults));
  await initializeSoftwareConfig({
    defaultConfigPath,
    environment: { CLEODOC_HOME: path.join(root, "home") },
  });
  const credentials = new DesktopCredentialStore(path.join(root, "test-key.bin"), {
    isAvailable: async () => true,
    encrypt: async (plain) => Buffer.from(`test-cipher:${plain}`),
    decrypt: async (bytes) => ({
      result: bytes.toString().slice("test-cipher:".length),
      shouldReEncrypt: false,
    }),
  });
  return { settings: new DesktopLlmSettingsService(credentials), credentials };
}

describe("M5 native model settings", () => {
  // Verify explicit selection changes and secret handling without the old ProviderService.
  // 1. Save a declared model and expose only non-secret credential metadata.
  // 2. Reject unknown models before changing settings or credentials.
  // 3. Refuse to supply one provider's key to another provider.
  it("publishes the selected catalog model and endpoint for the next native operation", async () => {
    // Save only an explicitly configured choice and return status without returning its key.
    const fixture = await setup();
    const result = await fixture.settings.save({
      baseUrl: "https://example.test/v1",
      modelName: "revised",
      apiKey: "m5-test-secret",
    });
    expect(getSoftwareConfig().llm.selectedModel).toBe("revised");
    expect(getSoftwareConfig().llm.providers["openai-compatible"]!.baseUrl).toBe(
      "https://example.test/v1",
    );
    expect(result).toMatchObject({ modelName: "revised", apiKeyConfigured: true });
    expect(result.models.map((model) => model.id)).toContain("revised");
    expect(JSON.stringify(result)).not.toContain("m5-test-secret");
  });
  it("rejects an undeclared model before changing either the key or model choice", async () => {
    // Refuse an unknown model before altering the current key or selection.
    const fixture = await setup();
    await expect(
      fixture.settings.save({
        baseUrl: "https://example.test/v1",
        modelName: "missing",
        apiKey: "must-not-save",
      }),
    ).rejects.toMatchObject({ code: "CONFIG_ERROR" });
    expect(getSoftwareConfig().llm.selectedModel).toBe("deepseek-v4-flash");
    expect(await fixture.credentials.hasApiKey()).toBe(false);
  });
  it("never supplies the OpenAI-compatible secret to another provider", async () => {
    // Keep a provider-specific stored key unavailable to unrelated providers.
    const fixture = await setup();
    await fixture.credentials.saveApiKey("openai-compatible", "test-provider-key");
    await expect(fixture.credentials.readApiKey("other-provider")).rejects.toMatchObject({
      code: "CONFIG_ERROR",
    });
    expect(await fixture.credentials.readApiKey("openai-compatible")).toBe("test-provider-key");
  });
});
