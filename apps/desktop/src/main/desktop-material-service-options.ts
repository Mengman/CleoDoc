import type { SoftwareConfig } from "@cleodoc/config";
import type { MaterialEmbeddingModel, MaterialServiceOptions } from "@cleodoc/project";
import {
  EmbeddingWorkerHost,
  resolveEmbeddingModelDefinition,
  type ResolvedEmbeddingModelDefinition,
} from "@cleodoc/rag";

export function createDesktopMaterialServiceOptions(
  config: SoftwareConfig,
  resourceRoot: string,
): MaterialServiceOptions {
  // Create the desktop material configuration backed by a persistent idle-evicting embedding worker.
  const workerHost = new EmbeddingWorkerHost();
  return {
    maxImportBytes: config.materials.maxImportBytes,
    chunking: config.rag.chunking,
    languageDetection: config.rag.languageDetection,
    retrieval: config.rag.retrieval,
    embeddingChunkBatchSize: config.rag.embedding.worker.chunkBatchSize,
    embeddingModels: {
      zh: createEmbeddingModel(
        resolveEmbeddingModelDefinition("zh", config.rag.embedding.models.zh, resourceRoot),
        config.gpuAcceleration,
        workerHost,
      ),
      en: createEmbeddingModel(
        resolveEmbeddingModelDefinition("en", config.rag.embedding.models.en, resourceRoot),
        config.gpuAcceleration,
        workerHost,
      ),
    },
    close: () => workerHost.close(),
  };
}

function createEmbeddingModel(
  definition: ResolvedEmbeddingModelDefinition,
  gpuAcceleration: boolean,
  workerHost: EmbeddingWorkerHost,
): MaterialEmbeddingModel {
  // Adapt the persistent worker embedding runtime to the MaterialService model contract.
  return {
    modelId: definition.modelId,
    modelName: definition.modelName,
    modelRevision: definition.revision,
    maxInputTokens: definition.maxInputTokens,
    async openTokenizer() {
      const { NodeLlamaCppEmbeddingTokenizer } = await import("@cleodoc/rag");
      return await NodeLlamaCppEmbeddingTokenizer.open(definition, { gpuAcceleration });
    },
    async runEmbeddingTask(options) {
      await workerHost.runBatch({ definition, gpuAcceleration, ...options });
    },
    async embedQuery(query) {
      return await workerHost.embedQuery({ definition, gpuAcceleration, query });
    },
  };
}
