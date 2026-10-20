import { z } from "zod";

export const operationErrorSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

/** Stage name shown by the import history row; carries no counters because the panel shows state only. */
export const materialImportTaskStageSchema = z.enum(["sync", "extract", "chunk", "embed"]);
export const materialImportTaskStatusSchema = z.enum(["running", "succeeded", "failed", "cleaned"]);

export const materialImportTaskSchema = z
  .object({
    taskId: z.uuid(),
    fileName: z.string().trim().min(1).max(260),
    sourceId: z.string().trim().min(1).max(200).nullable(),
    stage: materialImportTaskStageSchema.nullable(),
    status: materialImportTaskStatusSchema,
    requiresCleanup: z.boolean(),
    error: operationErrorSchema.nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
  })
  .strict();

/** Whole-history snapshot so a late-mounted panel or a window reload cannot miss a stage. */
export const materialImportProgressEventSchema = z
  .object({
    kind: z.literal("material-import"),
    projectId: z.string().trim().min(1).max(200),
    tasks: z.array(materialImportTaskSchema).max(50),
  })
  .strict();

export type MaterialImportTaskStage = z.infer<typeof materialImportTaskStageSchema>;
export type MaterialImportTaskStatus = z.infer<typeof materialImportTaskStatusSchema>;
export type MaterialImportTask = z.infer<typeof materialImportTaskSchema>;
export type MaterialImportProgressEvent = z.infer<typeof materialImportProgressEventSchema>;
