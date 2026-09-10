import type { MaterialImportTaskStage } from "../../../shared/desktop-api.js";

export const importStageLabels: Record<MaterialImportTaskStage, string> = {
  sync: "同步资料索引",
  extract: "提取内容",
  chunk: "切片",
  embed: "生成索引",
};

export const materialImportStatusLabel = {
  succeeded: "已完成",
  cleaned: "已清理",
  failed: "失败",
} as const;

export const runningImportStatusLabel = "正在导入";

/** Build the short status-bar text for the import that is currently running, if any. */
export function materialImportStatusText(stage: MaterialImportTaskStage | null): string | null {
  if (stage === null) return null;
  return runningImportStatusLabel + " · " + importStageLabels[stage];
}
