import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";

import { detectDocumentLanguages, parseDocument } from "@cleodoc/document-ingestion";
import type {
  MaterialChunkContext,
  MaterialIndexStatus,
  MaterialSource,
  MaterialSourceLanguage,
  MaterialImportResult,
  MaterialWithContent,
  RetrievedChunk,
  VectorSearchHit,
} from "../../contracts/src/index.js";
import { AppError, asAppError, MATERIAL_SOURCE_SCHEMA_VERSION } from "../../contracts/src/index.js";
import {
  resolveInsideProject,
  writeFileAtomic,
  writeJsonAtomic,
} from "../../filesystem/src/index.js";
import type { MaterialCapabilities } from "../../material/src/material-capabilities.js";
import {
  ensureMaterialDirectories,
  readMaterialFile,
  readOptionalFile,
  readStoredUtf8Text,
} from "../../material/src/material-files.js";
import type { MaterialIndexRebuildResult } from "../../material/src/material-indexer.js";
import type {
  AddFileMaterialOptions,
  AddTextMaterialOptions,
  MaterialEmbeddingIndexOptions,
  MaterialEmbeddingIndexResult,
  MaterialHybridSearchOptions,
  MaterialHybridSearchResult,
  MaterialImportStage,
  MaterialIndexDiagnostic,
  MaterialSemanticSearchResult,
  MaterialServiceOptions,
} from "../../material/src/material-types.js";
import {
  assertMaterialContent,
  defaultPastedTitle,
  hashContent,
  materialFormatFromPath,
  materialNotFound,
  normalizeTitle,
  parseMaterialSource,
} from "../../material/src/material-validation.js";
import type { MaterialInputEncoding } from "../../material/src/text-decoding.js";
import { MaterialImportTracker } from "./material-import-tracker.js";
import type { OpenProject } from "./project-service.js";

export interface SearchMaterialsRequest {
  readonly projectId: string;
  readonly query: string;
  readonly limit?: number;
  readonly title?: string;
}

export interface SearchMaterialsResult {
  readonly queryLanguage: MaterialSourceLanguage;
  readonly sourceLanguages: MaterialSourceLanguage[];
  readonly languageWarning: string | null;
  readonly results: {
    chunkId: string;
    title: string;
    content: string;
  }[];
}

export interface ListMaterialsRequest {
  readonly projectId: string;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ListMaterialsResult {
  readonly materials: {
    title: string;
    format: MaterialSource["format"];
    languages: MaterialSourceLanguage[];
    indexStatus: MaterialIndexStatus;
  }[];
  readonly page: number;
  readonly totalPages: number;
}

export interface ReadMaterialContextRequest {
  readonly projectId: string;
  readonly title: string;
  readonly chunkId: string;
  readonly before?: number;
  readonly after?: number;
}

export interface ReadMaterialContextResult {
  readonly title: string;
  readonly targetChunkId: string;
  readonly chunks: { chunkId: string; content: string }[];
}

export interface MaterialImportWithIndexResult {
  readonly imported: MaterialImportResult;
  readonly embeddingFailure: { readonly code: string; readonly message: string } | null;
}

export class MaterialService {
  readonly importHistory = new MaterialImportTracker();
  private readonly repository: MaterialCapabilities["repository"];
  private readonly contextRepository: MaterialCapabilities["contextRepository"];
  private readonly indexer: MaterialCapabilities["indexer"];

  private constructor(
    private readonly projectRoot: string,
    readonly projectId: string,
    private readonly maxImportBytes: number,
    private readonly languageDetection: MaterialServiceOptions["languageDetection"],
    private readonly capabilities: MaterialCapabilities,
  ) {
    this.repository = capabilities.repository;
    this.contextRepository = capabilities.contextRepository;
    this.indexer = capabilities.indexer;
  }

  static async open(
    project: OpenProject,
    options: MaterialServiceOptions,
    capabilities: MaterialCapabilities,
  ): Promise<MaterialService> {
    // Initialize project material use cases with injected storage and indexing capabilities.
    // 1. Bind project identity and material policy to the supplied capabilities.
    // 2. Validate portable sources and synchronize their rebuildable projections.
    // 3. Release capabilities if initialization fails.
    const service = new MaterialService(
      project.root,
      project.manifest.id,
      options.maxImportBytes,
      options.languageDetection,
      capabilities,
    );
    try {
      await ensureMaterialDirectories(project.root);
      await service.synchronizeProjection();
      await service.indexer.markOutdated(service.repository.list());
      return service;
    } catch (error) {
      await capabilities.close().catch(() => undefined);
      throw error;
    }
  }

  static async validateFacts(project: OpenProject, options: MaterialServiceOptions): Promise<void> {
    // Validate portable metadata and report orphaned files before creating derived storage.
    const sources = await readMaterialMetadataSources(
      project.root,
      project.manifest.id,
      options.maxImportBytes,
    );
    await validateMaterialFiles(
      project.root,
      new Set(sources.map((source) => source.relativePath)),
    );
  }

  async importMaterial(
    filePath: string,
    signal?: AbortSignal,
  ): Promise<MaterialImportWithIndexResult> {
    // Import and index a selected material while retaining project-owned progress and cleanup.
    // 1. Create a history row and import the fact source through the material use case.
    // 2. Generate pending embeddings only after a newly imported source is committed.
    // 3. Retain saved sources on embedding failure and expose cleanup only for new imports.
    signal?.throwIfAborted();
    const taskId = this.importHistory.begin(this.projectId, path.basename(filePath));
    let persistedSourceId: string | null = null;
    let createdMaterial = false;
    try {
      const imported = await this.addFile(filePath, {
        onStage: (stage) => this.importHistory.markStage(taskId, stage),
      });
      persistedSourceId = imported.source.id;
      createdMaterial = imported.created;
      this.importHistory.markSource(taskId, imported.source.id);
      if (!imported.created) {
        this.importHistory.succeed(taskId);
        return { imported, embeddingFailure: null };
      }
      this.importHistory.markStage(taskId, "embed");
      const embedding = await this.embedIndex({ signal, continueOnError: true });
      const failedModel = embedding.models.find((model) => model.errorCode !== null);
      const embeddingFailure =
        failedModel === undefined
          ? null
          : {
              code: failedModel.errorCode ?? "EMBEDDING_GENERATION_FAILED",
              message: failedModel.errorMessage ?? "无法生成资料 Embedding。",
            };
      if (embeddingFailure === null) this.importHistory.succeed(taskId);
      else
        this.importHistory.fail(taskId, {
          ...embeddingFailure,
          sourceId: imported.source.id,
          requiresCleanup: imported.created,
        });
      return { imported, embeddingFailure };
    } catch (error) {
      const failure = asAppError(error);
      if (
        failure.code === "MATERIAL_NOT_INDEXED" &&
        typeof failure.details?.sourceId === "string"
      ) {
        persistedSourceId = failure.details.sourceId;
        createdMaterial = true;
      }
      this.importHistory.fail(taskId, {
        code: failure.code,
        message: failure.message,
        sourceId: persistedSourceId,
        requiresCleanup: createdMaterial,
      });
      throw error;
    }
  }

  async cleanupMaterialImport(taskId: string): Promise<void> {
    // Remove a failed import's new source and tolerate repeated cleanup.
    const record = this.importHistory.find(taskId);
    if (record === null || record.sourceId === null || !record.requiresCleanup) return;
    try {
      await this.remove(record.sourceId);
    } catch (error) {
      if (asAppError(error).code !== "MATERIAL_NOT_FOUND") throw error;
    }
    this.importHistory.markCleaned(taskId);
  }

  async addFile(
    filePath: string,
    options: AddFileMaterialOptions = {},
  ): Promise<MaterialImportResult> {
    // Import one chosen file and report the coarse stages an interactive importer can display.
    // 1. Synchronize the portable material projection before duplicate title and hash checks.
    // 2. Read and decode the file while the content extraction stage is current.
    // 3. Hand the decoded text to shared content intake, which reports the chunking stage.
    const absoluteInputPath = path.resolve(filePath);
    options.onStage?.("sync");
    await this.synchronizeProjection();
    options.onStage?.("extract");
    const fileInfo = await lstat(absoluteInputPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") {
        throw new AppError("VALIDATION_ERROR", "要导入的资料文件不存在。");
      }
      throw error;
    });
    if (!fileInfo.isFile()) {
      throw new AppError("VALIDATION_ERROR", "只能导入 TXT 或 Markdown 文件。");
    }
    const format = materialFormatFromPath(absoluteInputPath);
    const decoded = await readMaterialFile(
      absoluteInputPath,
      options.encoding,
      this.maxImportBytes,
    );
    const originalFileName = path.basename(absoluteInputPath).trim();
    return await this.addContent(
      decoded.content,
      {
        origin: "file",
        format,
        inputEncoding: decoded.inputEncoding,
        title: options.title ?? path.basename(originalFileName, path.extname(originalFileName)),
        originalFileName,
      },
      { projectionSynchronized: true, onStage: options.onStage },
    );
  }

  async addText(
    content: string,
    options: AddTextMaterialOptions = {},
  ): Promise<MaterialImportResult> {
    // Import pasted text through the same validation and persistence rules as selected files.
    return await this.addContent(
      content,
      {
        origin: "paste",
        format: options.format ?? "text",
        inputEncoding: "utf-8",
        title: options.title ?? defaultPastedTitle(),
        originalFileName: null,
      },
      { projectionSynchronized: false, onStage: options.onStage },
    );
  }

  async list(): Promise<MaterialSource[]> {
    await this.synchronizeProjection();
    return this.repository.list();
  }

  async readByTitle(title: string): Promise<MaterialWithContent> {
    const source = (await this.list()).find((item) => item.title === title);
    if (source === undefined) throw materialNotFound(title);
    return { source, content: await this.readSourceContent(source) };
  }

  async get(id: string): Promise<MaterialWithContent> {
    // Resolve one source after synchronizing the current project's metadata projection.
    await this.synchronizeProjection();
    const source = this.repository.get(id);
    if (source === null) {
      throw materialNotFound(id);
    }
    return { source, content: await this.readSourceContent(source) };
  }

  async renameByTitle(title: string, newTitle: string): Promise<MaterialSource> {
    const current = await this.readByTitle(title);
    return await this.rename(current.source.id, newTitle);
  }

  async removeByTitle(title: string): Promise<MaterialSource> {
    const current = await this.readByTitle(title);
    return await this.remove(current.source.id);
  }

  async rename(id: string, title: string): Promise<MaterialSource> {
    // Rename a portable source while keeping its stored content and identity unchanged.
    // 1. Validate the new title and reject conflicts in the current project.
    // 2. Commit the portable metadata before updating its database projection.
    // 3. Restore the previous metadata if the projection update fails.
    const current = await this.get(id);
    const normalizedTitle = normalizeTitle(title);
    if (normalizedTitle === current.source.title) {
      return current.source;
    }
    const duplicate = this.repository.findByTitle(normalizedTitle);
    if (duplicate !== null) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `已存在同名资料：${normalizedTitle}`);
    }
    const updated = parseMaterialSource({
      ...current.source,
      title: normalizedTitle,
      updatedAt: new Date().toISOString(),
    });
    const metadata = await this.resolveMetadataPath(id);
    await writeJsonAtomic(metadata.absolutePath, updated);
    try {
      await this.repository.upsert(updated);
      return updated;
    } catch (error) {
      await writeJsonAtomic(metadata.absolutePath, current.source).catch(() => undefined);
      throw error;
    }
  }

  async searchMaterials(input: SearchMaterialsRequest): Promise<SearchMaterialsResult> {
    // Return bounded evidence from the selected project's ready material indexes.
    // 1. Validate project ownership and select the requested ready sources.
    // 2. Run hybrid retrieval with the selected source restriction.
    // 3. Project evidence and language guidance without exposing storage identities.
    this.assertProject(input.projectId);
    const { sources, statusBySource } = await this.readSourceSnapshot();
    const selected = selectSources(sources, statusBySource, input.title);
    const sourceLanguages = orderedLanguages(selected);
    const sourceId =
      selected.length === 1 && input.title !== undefined ? selected[0]!.id : undefined;
    const result = await this.searchHybrid(input.query, {
      limit: input.limit ?? 5,
      ...(sourceId === undefined ? {} : { filter: { sourceId } }),
    });
    return {
      queryLanguage: result.language,
      sourceLanguages,
      languageWarning: languageWarning(result.language, sourceLanguages),
      results: result.retrievalContext.items.map(({ chunk }) => ({
        chunkId: chunk.chunkId,
        title: chunk.sourceTitle,
        content: chunk.content,
      })),
    };
  }

  async listMaterials(input: ListMaterialsRequest): Promise<ListMaterialsResult> {
    // Page the current project's material titles and index states for callers.
    this.assertProject(input.projectId);
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 10;
    const { sources, statusBySource } = await this.readSourceSnapshot();
    const totalPages = sources.length === 0 ? 0 : Math.ceil(sources.length / pageSize);
    const start = (page - 1) * pageSize;
    return {
      materials: sources.slice(start, start + pageSize).map((source) => ({
        title: source.title,
        format: source.format,
        languages: source.languages,
        indexStatus: statusBySource.get(source.id) ?? "pending",
      })),
      page,
      totalPages,
    };
  }

  async readMaterialContext(input: ReadMaterialContextRequest): Promise<ReadMaterialContextResult> {
    // Read bounded neighboring chunks after validating project, title, and index ownership.
    this.assertProject(input.projectId);
    const { sources, statusBySource } = await this.readSourceSnapshot();
    const [source] = selectSources(sources, statusBySource, input.title);
    const result = this.readChunkContext(
      source!.id,
      input.chunkId,
      input.before ?? 1,
      input.after ?? 1,
    );
    return {
      title: result.sourceTitle,
      targetChunkId: result.targetChunkId,
      chunks: result.chunks.map((chunk) => ({ ...chunk })),
    };
  }

  async search(query: string, limit = 10): Promise<RetrievedChunk[]> {
    await this.synchronizeProjection();
    await this.indexer.markOutdated(this.repository.list());
    return this.indexer.search(query, limit);
  }

  async searchVector(
    language: MaterialSourceLanguage,
    query: Float32Array,
    limit = 10,
  ): Promise<readonly VectorSearchHit[]> {
    await this.synchronizeProjection();
    await this.indexer.markOutdated(this.repository.list());
    return await this.indexer.searchVector(language, query, limit);
  }

  async searchSemantic(query: string, limit = 10): Promise<MaterialSemanticSearchResult> {
    await this.synchronizeProjection();
    await this.indexer.markOutdated(this.repository.list());
    return await this.indexer.searchSemantic(query, limit);
  }

  async searchHybrid(
    query: string,
    options: MaterialHybridSearchOptions = {},
  ): Promise<MaterialHybridSearchResult> {
    await this.synchronizeProjection();
    return await this.indexer.searchHybrid(query, options);
  }

  readChunkContext(
    sourceId: string,
    chunkId: string,
    before: number,
    after: number,
  ): MaterialChunkContext {
    return this.contextRepository.read(this.projectId, sourceId, chunkId, before, after);
  }

  async getIndexStatus(): Promise<MaterialIndexDiagnostic[]> {
    await this.synchronizeProjection();
    const sources = this.repository.list();
    await this.indexer.markOutdated(sources);
    return this.indexer.listStatus(sources);
  }

  async rebuildIndex(): Promise<MaterialIndexRebuildResult> {
    // Rebuild material indexes from validated project fact sources.
    await this.synchronizeProjection();
    const sources = this.repository.list();
    return await this.indexer.rebuild(
      sources,
      async (source) => await this.readSourceContent(source),
    );
  }

  async rebuildFts(): Promise<void> {
    await this.indexer.rebuildFts();
  }

  async embedIndex(
    options: MaterialEmbeddingIndexOptions = {},
  ): Promise<MaterialEmbeddingIndexResult> {
    await this.synchronizeProjection();
    const sources = this.repository.list();
    await this.indexer.markOutdated(sources);
    return await this.indexer.embed(options);
  }

  async remove(id: string): Promise<MaterialSource> {
    // Remove one material together with its derived files and searchable projections.
    // 1. Validate and retain the existing source and metadata before deletion.
    // 2. Remove fact and derived files, then delete the cascading database projection.
    // 3. Restore retained files when removal cannot complete.
    const current = await this.get(id);
    const content = await this.readSourceContent(current.source);
    const sourcePath = await resolveInsideProject(this.projectRoot, current.source.relativePath);
    const metadataPath = await this.resolveMetadataPath(id);
    const derivedDocumentPath = await this.resolveDerivedDocumentPath(id);
    const derivedChunksPath = await this.resolveDerivedChunksPath(id);
    const metadataContent = await readFile(metadataPath.absolutePath, "utf8");
    const derivedDocumentContent = await readOptionalFile(derivedDocumentPath.absolutePath);
    const derivedChunksContent = await readOptionalFile(derivedChunksPath.absolutePath);

    await rm(metadataPath.absolutePath);
    try {
      await rm(sourcePath.absolutePath);
      await rm(derivedDocumentPath.absolutePath, { force: true });
      await rm(derivedChunksPath.absolutePath, { force: true });
      await this.repository.remove(id);
      return current.source;
    } catch (error) {
      await writeFileAtomic(sourcePath.absolutePath, content).catch(() => undefined);
      await writeFileAtomic(metadataPath.absolutePath, metadataContent).catch(() => undefined);
      if (derivedDocumentContent !== null) {
        await writeFileAtomic(derivedDocumentPath.absolutePath, derivedDocumentContent).catch(
          () => undefined,
        );
      }
      if (derivedChunksContent !== null) {
        await writeFileAtomic(derivedChunksPath.absolutePath, derivedChunksContent).catch(
          () => undefined,
        );
      }
      throw error;
    }
  }

  async close(): Promise<void> {
    try {
      await this.capabilities.close();
    } finally {
      this.importHistory.clear();
    }
  }

  private assertProject(projectId: string): void {
    if (projectId !== this.projectId) {
      throw new AppError("MATERIAL_NOT_FOUND", "当前项目中找不到指定资料。");
    }
  }

  private async readSourceSnapshot(): Promise<{
    sources: MaterialSource[];
    statusBySource: Map<string, MaterialIndexStatus>;
  }> {
    // Read material identities and their current index states as one query input snapshot.
    const sources = await this.list();
    const statuses = await this.getIndexStatus();
    return {
      sources,
      statusBySource: new Map(statuses.map((status) => [status.sourceId, status.status])),
    };
  }

  private async addContent(
    content: string,
    input: {
      origin: MaterialSource["origin"];
      format: MaterialSource["format"];
      inputEncoding: MaterialInputEncoding;
      title: string;
      originalFileName: string | null;
    },
    options: { projectionSynchronized: boolean; onStage?: (stage: MaterialImportStage) => void },
  ): Promise<MaterialImportResult> {
    // Persist one new material and refresh its rebuildable projections from the decoded text.
    // 4. Commit portable metadata before updating rebuildable projections.
    // 1. Synchronize the projection unless the caller has just done it for this import.
    // 2. Reject duplicate titles and return the existing material for duplicate content.
    // 3. Parse, detect languages, and split the text into chunks.
    assertMaterialContent(content, this.maxImportBytes);
    if (!options.projectionSynchronized) {
      options.onStage?.("sync");
      await this.synchronizeProjection();
    }
    const title = normalizeTitle(input.title);
    const duplicateTitle = this.repository.findByTitle(title);
    if (duplicateTitle !== null) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `已存在同名资料：${title}`);
    }

    const id = randomUUID();
    const extension = input.format === "markdown" ? "md" : "txt";
    const storedFileName = input.originalFileName ?? `${id}.${extension}`;
    const relativePath = `materials/${storedFileName}`;
    const sourcePath = await resolveInsideProject(this.projectRoot, relativePath);
    const existingTarget = await lstat(sourcePath.absolutePath).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (existingTarget !== null) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `资料文件已经存在：${storedFileName}`);
    }

    const contentHash = hashContent(content);
    const duplicate = this.repository.findByContentHash(contentHash);
    if (duplicate !== null) {
      return { source: duplicate, created: false, inputEncoding: input.inputEncoding };
    }

    const parsedDocument = parseDocument({ format: input.format, content });
    const languages = detectDocumentLanguages(parsedDocument.cdm, this.languageDetection);
    options.onStage?.("chunk");
    const chunkedDocument = await this.indexer.chunk(languages[0]!, parsedDocument, content);
    const now = new Date().toISOString();
    const source = parseMaterialSource({
      schemaVersion: MATERIAL_SOURCE_SCHEMA_VERSION,
      id,
      projectId: this.projectId,
      type: "material",
      origin: input.origin,
      format: input.format,
      title,
      originalFileName: input.originalFileName,
      languages,
      relativePath,
      contentHash,
      size: Buffer.byteLength(content, "utf8"),
      createdAt: now,
      updatedAt: now,
    });
    const metadataPath = await this.resolveMetadataPath(id);
    const derivedDocumentPath = await this.resolveDerivedDocumentPath(id);

    await writeFileAtomic(sourcePath.absolutePath, content);
    try {
      await writeJsonAtomic(metadataPath.absolutePath, source);
    } catch (error) {
      await rm(sourcePath.absolutePath, { force: true }).catch(() => undefined);
      throw error;
    }
    try {
      await writeFileAtomic(derivedDocumentPath.absolutePath, `${parsedDocument.cdmXml}\n`);
      await this.repository.upsert(source);
      await this.indexer.replace(source, parsedDocument, chunkedDocument);
    } catch (error) {
      throw new AppError("MATERIAL_NOT_INDEXED", "资料已保存，但索引失败。可重建索引后继续使用。", {
        cause: error,
        details: { sourceId: source.id },
      });
    }
    return { source, created: true, inputEncoding: input.inputEncoding };
  }

  private async synchronizeProjection(): Promise<void> {
    // Refresh the database projection from validated portable material sources.
    const sources = await readMaterialMetadataSources(
      this.projectRoot,
      this.projectId,
      this.maxImportBytes,
    );
    await this.repository.synchronize(sources);
  }

  private readSourceContent(source: MaterialSource): Promise<string> {
    return readMaterialSourceContent(this.projectRoot, source, this.maxImportBytes);
  }

  private async resolveMetadataPath(id: string) {
    return await resolveInsideProject(this.projectRoot, `sources/metadata/${id}.json`);
  }

  private async resolveDerivedDocumentPath(id: string) {
    return await resolveInsideProject(this.projectRoot, `.cleo/derived/documents/${id}.cdm.xml`);
  }

  private async resolveDerivedChunksPath(id: string) {
    return await resolveInsideProject(this.projectRoot, `.cleo/derived/chunks/${id}.chunks.json`);
  }
}

async function readMaterialMetadataSources(
  projectRoot: string,
  projectId: string,
  maxImportBytes: number,
): Promise<MaterialSource[]> {
  // Read and validate every portable material manifest in the current project.
  // 1. Parse only JSON files from the project metadata directory.
  // 2. Verify project ownership, source content hashes, and stored byte sizes.
  // 3. Reject duplicate content or titles before returning the valid sources.
  const metadataDirectory = await resolveInsideProject(projectRoot, "sources/metadata");
  const entries = await readdir(metadataDirectory.absolutePath, { withFileTypes: true });
  const sources: MaterialSource[] = [];
  const hashes = new Set<string>();
  const titles = new Set<string>();

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) continue;
    const metadataPath = await resolveInsideProject(projectRoot, `sources/metadata/${entry.name}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(metadataPath.absolutePath, "utf8")) as unknown;
    } catch (error) {
      throw new AppError("VALIDATION_ERROR", `资料元数据文件无效：${entry.name}`, {
        cause: error,
      });
    }
    const source = parseMaterialSource(parsed, `资料元数据文件无效：${entry.name}`);
    if (source.projectId !== projectId || `${source.id}.json` !== entry.name) {
      throw new AppError("VALIDATION_ERROR", `资料元数据与当前项目不匹配：${entry.name}`);
    }
    const content = await readMaterialSourceContent(projectRoot, source, maxImportBytes);
    if (
      hashContent(content) !== source.contentHash ||
      Buffer.byteLength(content, "utf8") !== source.size
    ) {
      throw new AppError("VALIDATION_ERROR", `资料内容与元数据哈希不一致：${source.title}`);
    }
    if (hashes.has(source.contentHash)) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `存在重复的资料元数据：${source.title}`);
    }
    if (titles.has(source.title)) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `存在同名的资料元数据：${source.title}`);
    }
    hashes.add(source.contentHash);
    titles.add(source.title);
    sources.push(source);
  }
  return sources;
}
async function readMaterialSourceContent(
  projectRoot: string,
  source: MaterialSource,
  maxImportBytes: number,
): Promise<string> {
  // Read one material fact source and normalize file failures into application errors.
  const resolved = await resolveInsideProject(projectRoot, source.relativePath);
  try {
    return await readStoredUtf8Text(resolved.absolutePath, maxImportBytes);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("VALIDATION_ERROR", `资料原始文件不存在：${source.title}`, {
      cause: error,
    });
  }
}

function selectSources(
  sources: readonly MaterialSource[],
  statusBySource: ReadonlyMap<string, MaterialIndexStatus>,
  title: string | undefined,
): MaterialSource[] {
  // Resolve a requested ready source or select every currently searchable source.
  if (title !== undefined) {
    const normalizedTitle = title.trim();
    const source = sources.find((candidate) => candidate.title === normalizedTitle);
    if (source === undefined) {
      throw new AppError("MATERIAL_NOT_FOUND", "当前项目中找不到指定资料。");
    }
    if (statusBySource.get(source.id) !== "ready") {
      throw new AppError("MATERIAL_NOT_INDEXED", "指定资料尚未完成有效索引。");
    }
    return [source];
  }
  return sources.filter((source) => statusBySource.get(source.id) === "ready");
}

function orderedLanguages(sources: readonly MaterialSource[]): MaterialSourceLanguage[] {
  const found = new Set(sources.flatMap((source) => source.languages));
  return (["zh", "en"] as const).filter((language) => found.has(language));
}

function languageWarning(
  queryLanguage: MaterialSourceLanguage,
  sourceLanguages: readonly MaterialSourceLanguage[],
): string | null {
  if (sourceLanguages.length === 0 || sourceLanguages.includes(queryLanguage)) return null;
  const target = sourceLanguages[0] === "en" ? "英文" : "中文";
  const query = sourceLanguages[0] === "en" ? "英文 query" : "中文 query";
  return `资料是${target}的，请使用${query} 重新搜索。`;
}

async function validateMaterialFiles(
  root: string,
  knownPaths: Set<string>,
  directory = "materials",
): Promise<void> {
  // Report orphaned material files without deleting or importing them automatically.
  const resolved = await resolveInsideProject(root, directory);
  for (const entry of await readdir(resolved.absolutePath, { withFileTypes: true })) {
    const relative = `${directory}/${entry.name}`;
    await resolveInsideProject(root, relative);
    if (entry.isDirectory()) await validateMaterialFiles(root, knownPaths, relative);
    else if (!knownPaths.has(relative))
      throw new AppError(
        "VALIDATION_ERROR",
        "资料目录存在缺少元数据的文件，请检查中断的导入并手动处理。",
      );
  }
}
