import { z } from "zod";

const positiveInteger = z.number().int().positive();
const positiveRatio = z.number().positive().max(1);

export const modelCapabilitiesSchema = z
  .object({
    displayName: z.string().trim().min(1),
    contextWindowTokens: z.number().int().min(2_048),
    maxOutputTokens: positiveInteger,
    reasoningSupported: z.boolean(),
    reasoningEfforts: z.array(z.enum(["low", "medium", "high"])),
  })
  .strict()
  .refine((value) => value.maxOutputTokens <= value.contextWindowTokens, {
    message: "maxOutputTokens 不能超过 contextWindowTokens。",
    path: ["maxOutputTokens"],
  })
  .refine((value) => value.reasoningSupported || value.reasoningEfforts.length === 0, {
    message: "Reasoning is unsupported, so no reasoning efforts may be declared.",
    path: ["reasoningEfforts"],
  });

export const providerApiSchema = z.enum([
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
]);
export type ProviderApi = z.infer<typeof providerApiSchema>;

const providerSchema = z
  .object({
    displayName: z.string().trim().min(1),
    api: providerApiSchema.default("openai-completions"),
    baseUrl: z.url(),
    models: z.record(z.string().min(1), modelCapabilitiesSchema),
  })
  .strict();

const embeddingModelSchema = z
  .object({
    modelId: z.string().trim().min(1),
    modelName: z.string().trim().min(1),
    revision: z.string().trim().min(1),
    modelFile: z.string().trim().min(1),
    maxInputTokens: positiveInteger,
    queryPrefix: z.string(),
  })
  .strict();

export const softwareConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    gpuAcceleration: z.boolean(),
    llm: z
      .object({
        selectedProvider: z.string().min(1).nullable(),
        selectedModel: z.string().min(1).nullable(),
        modelParameters: z
          .object({
            reasoningEnabled: z.boolean(),
            reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
          })
          .strict(),
        providers: z.record(z.string().min(1), providerSchema),
        timeouts: z
          .object({
            connectionMs: positiveInteger,
            overallMs: positiveInteger,
          })
          .strict(),
      })
      .strict(),
    agent: z
      .object({
        systemInstructionFile: z.string().trim().min(1).nullable(),
        maxToolRounds: positiveInteger,
        compaction: z
          .object({
            enabled: z.boolean(),
            reserveTokens: positiveInteger,
            keepRecentTokens: z.number().int().nonnegative(),
          })
          .strict(),
      })
      .strict(),
    web: z
      .object({
        enabled: z.boolean(),
        fetchTimeoutMs: positiveInteger.max(120_000),
        maxInlineChars: positiveInteger.max(100_000),
      })
      .strict(),
    rag: z
      .object({
        retrieval: z
          .object({
            candidateLimit: positiveInteger.max(100),
            rrfK: positiveInteger,
            contextMaxCharacters: positiveInteger,
            maxSourceRatio: positiveRatio,
          })
          .strict(),
        languageDetection: z.object({ minBlockUnits: positiveInteger }).strict(),
        embedding: z
          .object({
            worker: z.object({ chunkBatchSize: positiveInteger }).strict(),
            models: z
              .object({
                zh: embeddingModelSchema,
                en: embeddingModelSchema,
              })
              .strict(),
          })
          .strict(),
        chunking: z
          .object({
            splitSearchWindowRatio: positiveRatio,
          })
          .strict(),
      })
      .strict(),
    materials: z.object({ maxImportBytes: positiveInteger }).strict(),
    database: z.object({ busyTimeoutMs: positiveInteger }).strict(),
  })
  .strict();

export type SoftwareConfig = z.infer<typeof softwareConfigSchema>;
export type ProviderModelCapabilities = z.infer<typeof modelCapabilitiesSchema>;

export interface SoftwareConfigWarning {
  path: string;
  message: string;
}

export interface SoftwareConfigLoadResult {
  config: SoftwareConfig;
  warnings: SoftwareConfigWarning[];
}
