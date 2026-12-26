import { parentPort } from "node:worker_threads";

import { asAppError } from "@cleodoc/contracts";
import { processEmbeddingBatch } from "./embedding-batch-processor.js";
import type {
  EmbeddingWorkerRequest,
  EmbeddingWorkerResponse,
  SerializedEmbeddingWorkerError,
} from "./embedding-worker-protocol.js";
import { NodeLlamaCppEmbeddingRuntime } from "./node-llama-cpp-embedding.js";

if (parentPort === null) throw new Error("Embedding Worker 必须在 Worker Thread 中运行。");

let runtime: NodeLlamaCppEmbeddingRuntime | null = null;
let operationTail: Promise<void> = Promise.resolve();

parentPort.on("message", (message: EmbeddingWorkerRequest) => {
  operationTail = operationTail.then(() =>
    handleMessage(message).catch((error: unknown) => {
      postMessage({ type: "error", error: serializeError(error) });
    }),
  );
});

async function handleMessage(message: EmbeddingWorkerRequest): Promise<void> {
  // Execute worker commands sequentially while keeping the active GGUF runtime warm.
  // 1. Dispose any previously loaded runtime before opening a new model definition.
  // 2. Process batch document embeddings or single query embeddings using the warm runtime.
  // 3. Release native resources cleanly when disposed.
  switch (message.type) {
    case "initialize":
      await runtime?.dispose();
      runtime = null;
      runtime = await NodeLlamaCppEmbeddingRuntime.open(message.definition, {
        gpuAcceleration: message.gpuAcceleration,
      });
      postMessage({ type: "ready", info: runtime.info });
      return;
    case "embed_batch": {
      if (runtime === null) throw new Error("Embedding Worker 尚未初始化。");
      const results = await processEmbeddingBatch({
        runtime,
        chunks: message.chunks,
        completedBeforeBatch: message.completedBeforeBatch,
        totalChunks: message.totalChunks,
        onProgress: (progress) => postMessage({ type: "progress", ...progress }),
      });
      const response: EmbeddingWorkerResponse = {
        type: "batch_complete",
        batchId: message.batchId,
        results,
      };
      parentPort!.postMessage(
        response,
        results.map((result) => result.vector.buffer as ArrayBuffer),
      );
      return;
    }
    case "embed_query": {
      if (runtime === null) throw new Error("Embedding Worker 尚未初始化。");
      const result = await runtime.embedQuery(message.query);
      const response: EmbeddingWorkerResponse = {
        type: "query_complete",
        queryId: message.queryId,
        result,
      };
      parentPort!.postMessage(response, [result.vector.buffer as ArrayBuffer]);
      return;
    }
    case "dispose":
      await runtime?.dispose();
      runtime = null;
      postMessage({ type: "disposed" });
  }
}

function postMessage(message: EmbeddingWorkerResponse): void {
  parentPort!.postMessage(message);
}

function serializeError(error: unknown): SerializedEmbeddingWorkerError {
  const appError = asAppError(error);
  return { code: appError.code, message: appError.message, details: appError.details };
}
