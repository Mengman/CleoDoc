import { readFile } from "node:fs/promises";
import path from "node:path";

import { AppError } from "../../contracts/src/index.js";

export async function readSystemInstructions(options: {
  readonly bundledFile: string;
  readonly homeDirectory: string;
  readonly systemInstructionFile: string | null;
}): Promise<string> {
  // Use exactly one explicitly selected instruction, without falling back on read failure.
  const selected = options.systemInstructionFile;
  if (selected !== null && (typeof selected !== "string" || selected.trim() === ""))
    throw new AppError("CONFIG_ERROR", "系统指令文件设置无效。");
  const file =
    selected === null ? options.bundledFile : path.resolve(options.homeDirectory, selected);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file));
  } catch (error) {
    throw new AppError("CONFIG_ERROR", "无法读取所选系统指令文件，请重新选择或清除自定义设置。", {
      cause: error,
    });
  }
}
