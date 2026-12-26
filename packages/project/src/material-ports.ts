import type {
  ChunkDocumentOptions,
  ChunkTokenizer,
  ChunkedDocument,
  LanguageDetectionOptions,
  ParsedDocument,
} from "@cleodoc/document-ingestion";
import type {
  HybridRetrievalResult,
  MaterialChunkContext,
  MaterialSource,
  MaterialSourceIndexStatus,
  MaterialSourceLanguage,
  RetrievalFilter,
  RetrievedChunk,
  VectorSearchHit,
} from "@cleodoc/contracts";
import type { MaterialInputEncoding } from "./text-decoding.js";

interface MaterialMetadataOptions {
  title?: string;
}

/** Reported import stage; carries no counts because importers only show the current stage name. */
export type MaterialImportStage = "sync" | "extract" | "chunk";

export interface AddFileMaterialOptions extends MaterialMetadataOptions {
  encoding?: MaterialInputEncoding;
  readonly onStage?: (stage: MaterialImportStage) => void;
}

export interface AddTextMaterialOptions extends MaterialMetadataOptions {
  format?: "text" | "markdown";
  readonly onStage?: (stage: MaterialImportStage) => void;
}

export interface DisposableChunkTokenizer extends ChunkTokenizer {
  dispose(): Promise<void>;
}

export interface MaterialTokenizerModel {
  readonly modelId: string;
  readonly modelName: string;
  readonly modelRevision: string;
  readonly maxInputTokens: number;
  openTokenizer(): Promise<DisposableChunkTokenizer>;
}

export interface MaterialEmbeddingChunk {
  readonly chunkId: string;
  readonly content: string;
}

export interface MaterialEmbeddingChunkResult {
  readonly chunkId: string;
  readonly tokenCount: number;
  readonly vector: Float32Array;
}

export interface MaterialEmbeddingTaskProgress {
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly chunkId: string;
}

export interface MaterialEmbeddingTaskOptions {
  readonly chunks: readonly MaterialEmbeddingChunk[];
  readonly chunkBatchSize: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: MaterialEmbeddingTaskProgress) => void;
  readonly onBatch?: (results: readonly MaterialEmbeddingChunkResult[]) => void | Promise<void>;
}

export interface MaterialEmbeddingModel extends MaterialTokenizerModel {
  runEmbeddingTask(options: MaterialEmbeddingTaskOptions): Promise<void>;
  embedQuery(
    query: string,
  ): Promise<{ readonly vector: Float32Array; readonly tokenCount: number }>;
}

export interface MaterialEmbeddingIndexProgress extends MaterialEmbeddingTaskProgress {
  readonly language: "zh" | "en";
  readonly modelId: string;
}

export interface MaterialEmbeddingModelResult {
  readonly language: "zh" | "en";
  readonly modelId: string;
  readonly totalChunks: number;
  readonly processedChunks: number;
  readonly skippedChunks: number;
  readonly writtenChunks: number;
  readonly discardedChunks: number;
  readonly failedChunks: number;
  readonly tokenCount: number;
  readonly dimensions: number | null;
  readonly durationMs: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface MaterialEmbeddingIndexResult {
  readonly totalChunks: number;
  readonly processedChunks: number;
  readonly skippedChunks: number;
  readonly writtenChunks: number;
  readonly discardedChunks: number;
  readonly failedChunks: number;
  readonly models: readonly MaterialEmbeddingModelResult[];
}

export interface MaterialEmbeddingIndexOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: MaterialEmbeddingIndexProgress) => void;
  readonly continueOnError?: boolean;
}

export interface MaterialIndexDiagnostic extends MaterialSourceIndexStatus {
  readonly language: MaterialSourceLanguage;
  readonly embeddingModelId: string;
  readonly embeddedChunkCount: number;
  readonly pendingEmbeddingCount: number;
}

export interface MaterialSemanticSearchResult {
  readonly language: MaterialSourceLanguage;
  readonly modelId: string;
  readonly tokenCount: number;
  readonly dimensions: number;
  readonly embeddingDurationMs: number;
  readonly searchDurationMs: number;
  readonly results: readonly VectorSearchHit[];
}

export interface MaterialHybridSearchOptions {
  readonly limit?: number;
  readonly filter?: Omit<RetrievalFilter, "sourceType">;
}

export interface MaterialRetrievalOptions {
  readonly candidateLimit: number;
  readonly rrfK: number;
  readonly contextMaxCharacters: number;
  readonly maxSourceRatio: number;
}

export type MaterialHybridSearchResult = HybridRetrievalResult;

export interface MaterialIndexRebuildFailure {
  readonly sourceId: string;
  readonly title: string;
  readonly errorCode: string;
  readonly message: string;
}

export interface MaterialIndexRebuildResult {
  readonly indexedCount: number;
  readonly failed: readonly MaterialIndexRebuildFailure[];
}

export interface MaterialServiceOptions {
  readonly maxImportBytes: number;
  readonly chunking: ChunkDocumentOptions;
  readonly languageDetection: LanguageDetectionOptions;
  readonly embeddingChunkBatchSize: number;
  readonly retrieval: MaterialRetrievalOptions;
  readonly embeddingModels: Readonly<Record<"zh" | "en", MaterialEmbeddingModel>>;
  readonly close?: () => Promise<void>;
}

export interface MaterialSourceStore {
  list(): MaterialSource[];
  get(id: string): MaterialSource | null;
  findByTitle(title: string): MaterialSource | null;
  findByContentHash(hash: string): MaterialSource | null;
  upsert(source: MaterialSource): Promise<void>;
  remove(id: string): Promise<void>;
  synchronize(sources: readonly MaterialSource[]): Promise<void>;
}

export interface MaterialIndexerPort {
  markOutdated(sources: readonly MaterialSource[]): Promise<void>;
  chunk(
    language: MaterialSourceLanguage,
    parsedDocument: ParsedDocument,
    sourceContent: string,
  ): Promise<ChunkedDocument>;
  replace(
    source: MaterialSource,
    parsedDocument: ParsedDocument,
    chunkedDocument: ChunkedDocument,
  ): Promise<void>;
  search(query: string, limit?: number): RetrievedChunk[];
  searchVector(
    language: MaterialSourceLanguage,
    query: Float32Array,
    limit?: number,
    filter?: RetrievalFilter,
  ): Promise<readonly VectorSearchHit[]>;
  searchSemantic(query: string, limit?: number): Promise<MaterialSemanticSearchResult>;
  searchHybrid(
    query: string,
    options?: MaterialHybridSearchOptions,
  ): Promise<MaterialHybridSearchResult>;
  listStatus(sources: readonly MaterialSource[]): MaterialIndexDiagnostic[];
  rebuild(
    sources: readonly MaterialSource[],
    readContent: (source: MaterialSource) => Promise<string>,
  ): Promise<MaterialIndexRebuildResult>;
  rebuildFts(): Promise<void>;
  embed(options?: MaterialEmbeddingIndexOptions): Promise<MaterialEmbeddingIndexResult>;
}

export interface MaterialCapabilities {
  readonly repository: MaterialSourceStore;
  readonly contextRepository: {
    read(
      projectId: string,
      sourceId: string,
      chunkId: string,
      before: number,
      after: number,
    ): MaterialChunkContext;
  };
  readonly indexer: MaterialIndexerPort;
  close(): Promise<void>;
}
