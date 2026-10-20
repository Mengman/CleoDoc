import { mkdir, mkdtemp } from "node:fs/promises";
import path from "node:path";

import { runPiValidation } from "./validation.js";

const parent = path.resolve(".npm-cache", "pi-sdk-m0");
await mkdir(parent, { recursive: true });
const root = await mkdtemp(path.join(parent, "node-"));
await runPiValidation(root);
