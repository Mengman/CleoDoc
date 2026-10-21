import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import electron from "electron";
import { build } from "esbuild";

const webMode = process.argv.includes("--web");
const parent = path.resolve(".npm-cache", webMode ? "desktop-m6" : "desktop-m5");
await mkdir(parent, { recursive: true });
const root = await mkdtemp(path.join(parent, "electron-"));
const dependencies = Object.keys(
  JSON.parse(await readFile(path.resolve("package.json"), "utf8")).dependencies,
);
await build({
  stdin: {
    contents: `
    export { createDesktopChatFixture } from "./test/desktop-chat-fixture.ts";
    export { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
    export { initializeSoftwareConfig } from "./packages/config/src/index.ts";
    export { DesktopCredentialStore } from "./apps/desktop/src/main/desktop-credential-store.ts";
    export { DesktopLlmSettingsService } from "./apps/desktop/src/main/desktop-llm-settings.ts";
    export { registerDesktopIpc } from "./apps/desktop/src/main/desktop-ipc.ts";
  `,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["electron", ...dependencies],
  outfile: path.join(root, "adapters.mjs"),
});
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(
  electron,
  [path.resolve("scripts/desktop-m5-electron-main.mjs"), root, ...(webMode ? ["--web"] : [])],
  {
    env,
    stdio: "inherit",
    windowsHide: true,
    timeout: 90000,
  },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  console.log(`${webMode ? "M6" : "M5"} Electron evidence: ${root}`);
  process.exitCode = code ?? 1;
});
