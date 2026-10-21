import {
  acquireProjectWriteLock,
  recoverProjectDatabase,
  ProjectDatabase,
} from "../packages/database/src/index.js";
import { createMaterialCapabilities } from "../packages/material/src/material-capabilities.js";
import type {
  MaterialEmbeddingModel,
  MaterialEmbeddingTaskOptions,
  MaterialServiceOptions,
} from "../packages/material/src/material-types.js";
import { MaterialService, ProjectService } from "../packages/project/src/index.js";

export const TEST_PROJECT_ID = "00000000-0000-4000-8000-000000000001";
export const TEST_DATABASE_OPTIONS = { busyTimeoutMs: 5_000, projectId: TEST_PROJECT_ID } as const;
export const TEST_OPEN_DATABASE = (root: string, projectId: string = TEST_PROJECT_ID) =>
  ProjectDatabase.open(root, { ...TEST_DATABASE_OPTIONS, projectId });

export async function openTestMaterialService(
  root: string,
  options: MaterialServiceOptions,
): Promise<MaterialService> {
  // Assemble existing integration fixtures with explicit database ownership.
  const project = await ProjectService.readProject(root);
  const database = await TEST_OPEN_DATABASE(project.root, project.manifest.id);
  const capabilities = createMaterialCapabilities(project, database, options);
  return MaterialService.open(project, options, {
    ...capabilities,
    async close() {
      try {
        await capabilities.close();
      } finally {
        await database.close();
      }
    },
  });
}

export const TEST_CONTEXT_POLICY = {
  contextWindowTokens: 1_000_000,
  reservedOutputTokens: 384_000,
  nextUserInputReserveTokens: 32_768,
  safetyMarginRatio: 0.05,
  softCompactionRatio: 0.75,
  hardCompactionRatio: 0.9,
} as const;

export const TEST_CHAT_OPTIONS = {
  database: TEST_DATABASE_OPTIONS,
  maxToolRounds: 8,
  context: {
    nextUserInputReserveTokens: TEST_CONTEXT_POLICY.nextUserInputReserveTokens,
    nextUserInputReserveRatio:
      TEST_CONTEXT_POLICY.nextUserInputReserveTokens / TEST_CONTEXT_POLICY.contextWindowTokens,
    safetyMarginRatio: TEST_CONTEXT_POLICY.safetyMarginRatio,
    softCompactionRatio: TEST_CONTEXT_POLICY.softCompactionRatio,
    hardCompactionRatio: TEST_CONTEXT_POLICY.hardCompactionRatio,
  },
  compaction: {
    summaryTargetRatio: 0.01,
    summaryTargetMinTokens: 512,
    summaryTargetMaxTokens: 8_000,
    segmentSummaryMaxTokens: 2_000,
    segmentPayloadTargetRatio: 0.8,
    splitSearchWindowRatio: 0.6,
    resultMinLimitTokens: 2_048,
    resultMaxLimitTokens: 32_000,
    resultTargetMultiplier: 4,
  },
} as const;

export function createTestMaterialOptions(
  options: { maxInputTokens?: number; modelRevision?: string } = {},
) {
  // Build deterministic local embedding fixtures.
  // 1. Apply the requested model revision and input budget.
  // 2. Provide character-based tokenization and fixed vectors with progress callbacks.
  // 3. Return the material policy used by integration tests.
  const maxInputTokens = options.maxInputTokens ?? 800;
  const modelRevision = options.modelRevision ?? "test-v1";
  const embeddingModel = (language: "zh" | "en"): MaterialEmbeddingModel => ({
    modelId: `test-${language}-tokenizer`,
    modelName: `test/${language}-embedding`,
    modelRevision,
    maxInputTokens,
    async openTokenizer() {
      // Count characters without loading an external model.
      return {
        modelId: `test-${language}-tokenizer`,
        modelRevision,
        maxInputTokens,
        countDocumentTokens: (content: string) => Array.from(content).length,
        async dispose() {},
      };
    },
    async runEmbeddingTask({ chunks, onProgress, onBatch }: MaterialEmbeddingTaskOptions) {
      // Produce fixed vectors and report each completed chunk.
      const results = chunks.map((chunk, index) => {
        // Report completion and derive a deterministic vector from the chunk.
        onProgress?.({
          completedChunks: index + 1,
          totalChunks: chunks.length,
          chunkId: chunk.chunkId,
        });
        return {
          chunkId: chunk.chunkId,
          tokenCount: Array.from(chunk.content).length,
          vector: Float32Array.from([chunk.content.length, language === "zh" ? 1 : 2]),
        };
      });
      await onBatch?.(results);
    },
    async embedQuery(query: string) {
      return {
        tokenCount: Array.from(query).length,
        vector: Float32Array.from([query.length, language === "zh" ? 1 : 2]),
      };
    },
  });
  return {
    maxImportBytes: 10 * 1024 * 1024,
    chunking: { splitSearchWindowRatio: 0.75 },
    languageDetection: { minBlockUnits: 50 },
    retrieval: {
      candidateLimit: 20,
      rrfK: 60,
      contextMaxCharacters: 12_000,
      maxSourceRatio: 0.6,
    },
    embeddingChunkBatchSize: 16,
    embeddingModels: { zh: embeddingModel("zh"), en: embeddingModel("en") },
  };
}

export const TEST_MATERIAL_OPTIONS = createTestMaterialOptions();

export const TEST_PROJECT_OPTIONS = {
  openDatabase: TEST_OPEN_DATABASE,
  acquireWriteLock: acquireProjectWriteLock,
  recoverDatabase: (root: string, projectId: string) =>
    recoverProjectDatabase(root, projectId, TEST_DATABASE_OPTIONS.busyTimeoutMs),
  materials: TEST_MATERIAL_OPTIONS,
  createMaterialCapabilities: (
    project: { root: string; manifest: { id: string } },
    database: ProjectDatabase,
  ) => createMaterialCapabilities(project, database, TEST_MATERIAL_OPTIONS),
};
