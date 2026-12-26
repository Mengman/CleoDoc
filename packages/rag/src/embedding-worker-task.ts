import { EmbeddingWorkerHost, type EmbeddingWorkerBatchOptions } from "./embedding-worker-host.js";
import type { EmbeddingWorkerTaskResult } from "./embedding-types.js";

export type EmbeddingWorkerTaskOptions = EmbeddingWorkerBatchOptions;

export async function runEmbeddingWorkerTask(
  options: EmbeddingWorkerTaskOptions,
): Promise<EmbeddingWorkerTaskResult> {
  const host = new EmbeddingWorkerHost();
  try {
    return await host.runBatch(options);
  } finally {
    await host.close();
  }
}
