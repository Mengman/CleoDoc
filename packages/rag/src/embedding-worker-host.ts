import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

import { AppError } from "@cleodoc/contracts";
import type {
  EmbeddingChunkInput,
  EmbeddingChunkResult,
  EmbeddingResult,
  EmbeddingTaskProgress,
  EmbeddingWorkerTaskResult,
  ResolvedEmbeddingModelDefinition,
} from "./embedding-types.js";
import {
  isEmbeddingWorkerResponse,
  type EmbeddingWorkerRequest,
  type EmbeddingWorkerResponse,
} from "./embedding-worker-protocol.js";

const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

export interface EmbeddingWorkerHostOptions {
  readonly idleTimeoutMs?: number;
}

export interface EmbeddingWorkerBatchOptions {
  readonly definition: ResolvedEmbeddingModelDefinition;
  readonly gpuAcceleration: boolean;
  readonly chunks: readonly EmbeddingChunkInput[];
  readonly chunkBatchSize: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: EmbeddingTaskProgress) => void;
  readonly onBatch?: (results: readonly EmbeddingChunkResult[]) => void | Promise<void>;
}

export interface EmbeddingWorkerQueryOptions {
  readonly definition: ResolvedEmbeddingModelDefinition;
  readonly gpuAcceleration: boolean;
  readonly query: string;
  readonly signal?: AbortSignal;
}

export class EmbeddingWorkerHost {
  private readonly idleTimeoutMs: number;
  private worker: Worker | null = null;
  private activeModelKey: string | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private tail: Promise<void> = Promise.resolve();
  private activeCount = 0;
  private closed = false;
  private nextSequence = 0;

  constructor(options: EmbeddingWorkerHostOptions = {}) {
    const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
    if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs <= 0) {
      throw new AppError("CONFIG_ERROR", "Embedding Worker 闲置回收时间必须为正整数。");
    }
    this.idleTimeoutMs = idleTimeoutMs;
  }

  runBatch(options: EmbeddingWorkerBatchOptions): Promise<EmbeddingWorkerTaskResult> {
    // Validate and queue a batched embedding job on the persistent worker.
    validateBatchOptions(options);
    if (options.signal?.aborted === true) return Promise.reject(embeddingTaskCancelled());
    if (options.chunks.length === 0) {
      return Promise.resolve({ modelId: options.definition.modelId, processedChunks: 0 });
    }
    return this.enqueue(options.signal, async () => {
      // Keep the active model warm in the worker across batches and consecutive requests.
      // 1. Ensure the worker is running with the requested model definition.
      // 2. Submit chunk batches sequentially and pass each result to onBatch.
      // 3. Terminate the worker on cancellation so CPU inference stops immediately.
      const worker = await this.ensureModel(
        options.definition,
        options.gpuAcceleration,
        options.signal,
        options.onProgress,
      );
      let completedBeforeBatch = 0;
      for (let offset = 0; offset < options.chunks.length; offset += options.chunkBatchSize) {
        if (options.signal?.aborted === true) throw embeddingTaskCancelled();
        const chunks = options.chunks.slice(offset, offset + options.chunkBatchSize);
        const batchId = ++this.nextSequence;
        worker.postMessage({
          type: "embed_batch",
          batchId,
          totalChunks: options.chunks.length,
          completedBeforeBatch,
          chunks,
        } satisfies EmbeddingWorkerRequest);
        const results = await this.waitForResponse(
          worker,
          options.signal,
          options.onProgress,
          (message) =>
            message.type === "batch_complete" && message.batchId === batchId
              ? message.results
              : undefined,
        );
        await options.onBatch?.(results);
        completedBeforeBatch += results.length;
      }
      return { modelId: options.definition.modelId, processedChunks: options.chunks.length };
    });
  }

  embedQuery(options: EmbeddingWorkerQueryOptions): Promise<EmbeddingResult> {
    // Queue a single query embedding on the persistent worker without blocking the main thread.
    // 1. Reject an already-aborted signal before entering the worker queue.
    // 2. Ensure the requested language model is warm in the persistent worker.
    // 3. Send the query and wait for the transferred Float32Array vector.
    if (options.signal?.aborted === true) return Promise.reject(embeddingTaskCancelled());
    return this.enqueue(options.signal, async () => {
      const worker = await this.ensureModel(
        options.definition,
        options.gpuAcceleration,
        options.signal,
      );
      const queryId = ++this.nextSequence;
      worker.postMessage({
        type: "embed_query",
        queryId,
        query: options.query,
      } satisfies EmbeddingWorkerRequest);
      return await this.waitForResponse(worker, options.signal, undefined, (message) =>
        message.type === "query_complete" && message.queryId === queryId
          ? message.result
          : undefined,
      );
    });
  }

  async close(): Promise<void> {
    // Reject new work, wait for settled queue tail, and release the worker cleanly.
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    await this.tail.catch(() => undefined);
    await this.terminateWorker(true);
  }

  private enqueue<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    // Serialize worker access so model initialization and batch streams never interleave.
    if (this.closed) return Promise.reject(embeddingTaskCancelled());
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const pending = this.tail.then(async () => {
      if (this.closed || signal?.aborted === true) throw embeddingTaskCancelled();
      this.activeCount += 1;
      try {
        return await operation();
      } finally {
        this.activeCount -= 1;
        this.scheduleIdleUnload();
      }
    });
    this.tail = pending.then(
      () => undefined,
      () => undefined,
    );
    return pending;
  }

  private async ensureModel(
    definition: ResolvedEmbeddingModelDefinition,
    gpuAcceleration: boolean,
    signal: AbortSignal | undefined,
    onProgress?: (progress: EmbeddingTaskProgress) => void,
  ): Promise<Worker> {
    // Reuse a warm worker for the same model or initialize the requested model once.
    // 1. Return the existing worker immediately when the active model key matches.
    // 2. Spawn the worker once when absent and attach a single exit cleanup handler.
    // 3. Initialize the requested GGUF model and record its active key on readiness.
    const modelKey = `${definition.modelName}\0${definition.revision}\0${definition.modelPath}\0${gpuAcceleration}`;
    if (this.worker !== null && this.activeModelKey === modelKey) return this.worker;
    let worker = this.worker;
    if (worker === null) {
      worker = new Worker(resolveWorkerUrl(), { name: `embedding-${definition.modelId}` });
      this.worker = worker;
      const spawned = worker;
      spawned.once("exit", () => {
        if (this.worker === spawned) {
          this.worker = null;
          this.activeModelKey = null;
        }
      });
    }
    this.activeModelKey = null;
    worker.postMessage({
      type: "initialize",
      definition,
      gpuAcceleration,
    } satisfies EmbeddingWorkerRequest);
    await this.waitForResponse(worker, signal, onProgress, (message) =>
      message.type === "ready" ? true : undefined,
    );
    this.activeModelKey = modelKey;
    return worker;
  }

  private waitForResponse<T>(
    worker: Worker,
    signal: AbortSignal | undefined,
    onProgress: ((progress: EmbeddingTaskProgress) => void) | undefined,
    select: (message: EmbeddingWorkerResponse) => T | undefined,
  ): Promise<T> {
    // Wait for one matching worker response, terminating the worker immediately on abort.
    // 1. Forward progress updates while waiting for completion or serialized errors.
    // 2. Clean up all listeners before settling so repeated calls on the same worker never leak.
    // 3. Terminate the worker on abort or unexpected exit so state is never left half-initialized.
    return new Promise<T>((resolve, reject) => {
      const cleanup = (): void => {
        worker.off("message", handleMessage);
        worker.off("error", handleError);
        worker.off("exit", handleExit);
        signal?.removeEventListener("abort", handleAbort);
      };
      const finish = (action: () => void): void => {
        cleanup();
        action();
      };
      const handleMessage = (value: unknown): void => {
        if (!isEmbeddingWorkerResponse(value)) {
          finish(() => {
            void this.terminateWorker(false);
            reject(new AppError("INTERNAL_ERROR", "Embedding Worker 返回了无效消息。"));
          });
          return;
        }
        if (value.type === "progress") {
          onProgress?.(value);
          return;
        }
        if (value.type === "error") {
          finish(() =>
            reject(
              new AppError(value.error.code, value.error.message, { details: value.error.details }),
            ),
          );
          return;
        }
        const selected = select(value);
        if (selected !== undefined) finish(() => resolve(selected));
      };
      const handleError = (error: Error): void => {
        finish(() => {
          void this.terminateWorker(false);
          reject(
            new AppError("EMBEDDING_GENERATION_FAILED", "Embedding Worker 执行失败。", {
              cause: error,
            }),
          );
        });
      };
      const handleExit = (code: number): void => {
        finish(() => {
          if (this.worker === worker) {
            this.worker = null;
            this.activeModelKey = null;
          }
          reject(
            new AppError(
              "EMBEDDING_GENERATION_FAILED",
              `Embedding Worker 意外退出（code ${code}）。`,
            ),
          );
        });
      };
      const handleAbort = (): void => {
        finish(() => {
          void this.terminateWorker(false);
          reject(embeddingTaskCancelled());
        });
      };

      worker.on("message", handleMessage);
      worker.once("error", handleError);
      worker.once("exit", handleExit);
      signal?.addEventListener("abort", handleAbort, { once: true });
      if (signal?.aborted === true) handleAbort();
    });
  }

  private scheduleIdleUnload(): void {
    // Unload the warm GGUF worker after an inactivity window without keeping the event loop alive.
    if (this.closed || this.activeCount > 0 || this.worker === null) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (this.activeCount > 0 || this.closed) return;
      void this.terminateWorker(true);
    }, this.idleTimeoutMs);
    this.idleTimer.unref();
  }

  private async terminateWorker(graceful: boolean): Promise<void> {
    // Dispose the loaded GGUF runtime when graceful, then terminate the worker thread.
    const worker = this.worker;
    this.worker = null;
    this.activeModelKey = null;
    if (worker === null) return;
    if (graceful) {
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        worker.postMessage({ type: "dispose" } satisfies EmbeddingWorkerRequest);
        const disposed = this.waitForResponse(worker, undefined, undefined, (message) =>
          message.type === "disposed" ? true : undefined,
        ).catch(() => undefined);
        const timeout = new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(resolve, 1_500);
        });
        await Promise.race([disposed, timeout]);
      } catch {
        /* Proceed directly to worker termination. */
      } finally {
        clearTimeout(timeoutHandle);
      }
    }
    await worker.terminate().catch(() => undefined);
  }
}

function validateBatchOptions(options: EmbeddingWorkerBatchOptions): void {
  // Validate batch size and chunk completeness before queuing worker work.
  if (!Number.isSafeInteger(options.chunkBatchSize) || options.chunkBatchSize < 1) {
    throw new AppError("CONFIG_ERROR", "Embedding Worker 的 Chunk 批次大小必须是正整数。");
  }
  for (const chunk of options.chunks) {
    if (chunk.chunkId.trim() === "" || chunk.content.trim() === "") {
      throw new AppError("VALIDATION_ERROR", "Embedding Worker 输入的 Chunk 信息不完整。");
    }
  }
}

function resolveWorkerUrl(): URL {
  // Resolve the worker entry across tsx/vitest, tsc dist builds, and electron-vite main bundles.
  const candidates = import.meta.url.endsWith(".ts")
    ? [new URL("./embedding-worker.ts", import.meta.url)]
    : [
        new URL("./chunks/embedding-worker.js", import.meta.url),
        new URL("./embedding-worker.js", import.meta.url),
      ];
  for (const candidate of candidates) {
    if (existsSync(fileURLToPath(candidate))) return candidate;
  }
  return candidates[0]!;
}

function embeddingTaskCancelled(): AppError {
  return new AppError("EMBEDDING_TASK_CANCELLED", "Embedding 任务已取消。");
}
