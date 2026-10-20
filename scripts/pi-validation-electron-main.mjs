import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import console from "node:console";

import { app } from "electron";

const root = process.argv[2];
if (root === undefined) throw new Error("The Electron validation directory is required.");
const userData = path.join(root, "electron-user-data");
mkdirSync(userData, { recursive: true });
app.setPath("userData", userData);
app.commandLine.appendSwitch("disable-gpu");

app.whenReady().then(async () => {
  // Load the SDK after Electron readiness and record import failures without opening a dialog.
  try {
    const { runPiValidation } =
      await import("../dist/packages/agent/src/pi-validation/validation.js");
    await runPiValidation(root);
    app.exit(0);
  } catch (error) {
    const message = error instanceof Error ? error.stack : String(error);
    writeFileSync(path.join(root, "electron-error.log"), `${message}\n`, "utf8");
    console.error(message);
    app.exit(1);
  }
});
