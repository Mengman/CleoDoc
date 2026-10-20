import { spawn } from "node:child_process";
import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import console from "node:console";

import electron from "electron";

const parent = path.resolve(".npm-cache", "pi-sdk-m0");
await mkdir(parent, { recursive: true });
const root = await mkdtemp(path.join(parent, "electron-"));
const entry = path.resolve("scripts/pi-validation-electron-main.mjs");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [entry, root], {
  env,
  stdio: "inherit",
  windowsHide: true,
  timeout: 60_000,
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  if (code !== 0) console.error(`Electron validation exited with ${code}; inspect ${root}.`);
  process.exitCode = code ?? 1;
});
