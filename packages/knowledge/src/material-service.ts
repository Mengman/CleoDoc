import { randomUUID } from "node:crypto";
import { lstat, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";

import type {
  KnowledgeSource,
  MaterialImportResult,
  MaterialWithContent,
  KnowledgeSourceLanguage,
  RetrievedChunk,
  VectorSearchHit,
} from "../../contracts/src/index.js";
import { AppError, KNOWLEDGE_SOURCE_SCHEMA_VERSION } from "../../contracts/src/index.js";
import {
  KnowledgeContextRepository,
  MaterialRepository,
  type KnowledgeChunkContext,
} from "../../database/src/index.js";
import type { ProjectDatabase } from "../../database/src/index.js";
import { detectDocumentLanguages, parseDocument } from "@cleodoc/document-ingestion";
import {
  ProjectService,
  resolveInsideProject,
  writeFileAtomic,
  writeJsonAtomic,
} from "../../project/src/index.js";
import type { MaterialInputEncoding } from "./text-decoding.js";
import {
  ensureMaterialDirectories,
  readMaterialFile,
  readOptionalFile,
  readStoredUtf8Text,
} from "./material-files.js";
import { MaterialIndexer, type MaterialIndexRebuildResult } from "./material-indexer.js";
import {
  assertMaterialContent,
  defaultPastedTitle,
  hashContent,
  materialFormatFromPath,
  materialNotFound,
  normalizeTitle,
  parseKnowledgeSource,
} from "./material-validation.js";
import type {
  AddFileMaterialOptions,
  AddTextMaterialOptions,
  MaterialImportStage,
  MaterialEmbeddingIndexOptions,
  MaterialEmbeddingIndexResult,
  MaterialIndexDiagnostic,
  MaterialHybridSearchOptions,
  MaterialHybridSearchResult,
  MaterialSemanticSearchResult,
  MaterialServiceOptions,
} from "./material-types.js";

export class MaterialService {
  private readonly repository: MaterialRepository;
  private readonly contextRepository: KnowledgeContextRepository;
  private readonly indexer: MaterialIndexer;

  private constructor(
    private readonly projectRoot: string,
    readonly projectId: string,
    private readonly database: ProjectDatabase,
    private readonly maxImportBytes: number,
    private readonly languageDetection: MaterialServiceOptions["languageDetection"],
    chunking: MaterialServiceOptions["chunking"],
    embeddingModels: MaterialServiceOptions["embeddingModels"],
    embeddingChunkBatchSize: number,
    retrieval: MaterialServiceOptions["retrieval"],
    private readonly projectServiceToClose: ProjectService | undefined,
  ) {
    this.repository = new MaterialRepository(database);
    this.contextRepository = new KnowledgeContextRepository(database);
    this.indexer = new MaterialIndexer(
      projectRoot,
      projectId,
      database,
      chunking,
      embeddingModels,
      embeddingChunkBatchSize,
      retrieval,
    );
  }

  static async open(
    projectServiceOrRoot: ProjectService | string,
    options: MaterialServiceOptions,
  ): Promise<MaterialService> {
    // Open material behavior against an existing project session or a compatibility project scope.
    // 1. Reuse the supplied ProjectService, or create and open one for the legacy path input.
    // 2. Prepare material directories and initialize projections through the project database.
    // 3. Close only a compatibility ProjectService if initialization cannot complete.
    const ownsProjectService = typeof projectServiceOrRoot === "string";
    const projectService = ownsProjectService
      ? new ProjectService(options.database)
      : projectServiceOrRoot;
    if (ownsProjectService) await projectService.open(projectServiceOrRoot);
    const project = projectService.project;
    try {
      await ensureMaterialDirectories(project.root);
      return await MaterialService.create(
        project.root,
        project.manifest.id,
        projectService.database,
        options,
        ownsProjectService ? projectService : undefined,
      );
    } catch (error) {
      if (ownsProjectService) await projectService.close();
      throw error;
    }
  }

  private static async create(
    projectRoot: string,
    projectId: string,
    database: ProjectDatabase,
    options: MaterialServiceOptions,
    projectServiceToClose: ProjectService | undefined,
  ): Promise<MaterialService> {
    // Initialize one material service without taking ownership of the project database.
    const service = new MaterialService(
      projectRoot,
      projectId,
      database,
      options.maxImportBytes,
      options.languageDetection,
      options.chunking,
      options.embeddingModels,
      options.embeddingChunkBatchSize,
      options.retrieval,
      projectServiceToClose,
    );
    try {
      await service.synchronizeProjection();
      await service.indexer.markOutdated(service.repository.list());
      return service;
    } catch (error) {
      await service.indexer.close().catch(() => undefined);
      throw error;
    }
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

  async list(): Promise<KnowledgeSource[]> {
    await this.synchronizeProjection();
    return this.repository.list();
  }

  async readByTitle(title: string): Promise<MaterialWithContent> {
    const source = (await this.list()).find((item) => item.title === title);
    if (source === undefined) throw materialNotFound(title);
    return { source, content: await this.readSourceContent(source) };
  }

  async get(id: string): Promise<MaterialWithContent> {
    await this.synchronizeProjection();
    const source = this.repository.get(id);
    if (source === null) {
      throw materialNotFound(id);
    }
    return { source, content: await this.readSourceContent(source) };
  }

  async rename(id: string, title: string): Promise<KnowledgeSource> {
    const current = await this.get(id);
    const normalizedTitle = normalizeTitle(title);
    if (normalizedTitle === current.source.title) {
      return current.source;
    }
    const duplicate = this.repository.findByTitle(normalizedTitle);
    if (duplicate !== null) {
      throw new AppError("MATERIAL_ALREADY_EXISTS", `已存在同名资料：${normalizedTitle}`);
    }
    const updated = parseKnowledgeSource({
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

  async search(query: string, limit = 10): Promise<RetrievedChunk[]> {
    await this.synchronizeProjection();
    await this.indexer.markOutdated(this.repository.list());
    return this.indexer.search(query, limit);
  }

  async searchVector(
    language: KnowledgeSourceLanguage,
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
  ): KnowledgeChunkContext {
    return this.contextRepository.read(this.projectId, sourceId, chunkId, before, after);
  }

  async getIndexStatus(): Promise<MaterialIndexDiagnostic[]> {
    await this.synchronizeProjection();
    const sources = this.repository.list();
    await this.indexer.markOutdated(sources);
    return this.indexer.listStatus(sources);
  }

  async rebuildIndex(): Promise<MaterialIndexRebuildResult> {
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

  async remove(id: string): Promise<KnowledgeSource> {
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
      await this.indexer.close();
    } finally {
      await this.projectServiceToClose?.close();
    }
  }

  private async addContent(
    content: string,
    input: {
      origin: KnowledgeSource["origin"];
      format: KnowledgeSource["format"];
      inputEncoding: MaterialInputEncoding;
      title: string;
      originalFileName: string | null;
    },
    options: { projectionSynchronized: boolean; onStage?: (stage: MaterialImportStage) => void },
  ): Promise<MaterialImportResult> {
    // Persist one new material and refresh its rebuildable projections from the decoded text.
    // 1. Synchronize the projection unless the caller has just done it for this import.
    // 2. Reject duplicate titles and return the existing material for duplicate content.
    // 3. Parse, detect languages, and split the text into chunks.
    // 4. Write fact sources and derived projections, rolling every written file back on failure.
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
    const source = parseKnowledgeSource({
      schemaVersion: KNOWLEDGE_SOURCE_SCHEMA_VERSION,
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
    const derivedChunksPath = await this.resolveDerivedChunksPath(id);

    await writeFileAtomic(sourcePath.absolutePath, content);
    try {
      await writeJsonAtomic(metadataPath.absolutePath, source);
      await writeFileAtomic(derivedDocumentPath.absolutePath, `${parsedDocument.cdmXml}\n`);
      await this.repository.upsert(source);
      await this.indexer.replace(source, parsedDocument, chunkedDocument);
      return { source, created: true, inputEncoding: input.inputEncoding };
    } catch (error) {
      await rm(sourcePath.absolutePath, { force: true }).catch(() => undefined);
      await rm(metadataPath.absolutePath, { force: true }).catch(() => undefined);
      await rm(derivedDocumentPath.absolutePath, { force: true }).catch(() => undefined);
      await rm(derivedChunksPath.absolutePath, { force: true }).catch(() => undefined);
      await this.repository.remove(id).catch(() => undefined);
      throw error;
    }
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

  private readSourceContent(source: KnowledgeSource): Promise<string> {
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
): Promise<KnowledgeSource[]> {
  // Read and validate every portable material manifest in the current project.
  // 1. Parse only JSON files from the project metadata directory.
  // 2. Verify project ownership, source content hashes, and stored byte sizes.
  // 3. Reject duplicate content or titles before returning the valid sources.
  const metadataDirectory = await resolveInsideProject(projectRoot, "sources/metadata");
  const entries = await readdir(metadataDirectory.absolutePath, { withFileTypes: true });
  const sources: KnowledgeSource[] = [];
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
    const source = parseKnowledgeSource(parsed, `资料元数据文件无效：${entry.name}`);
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
  source: KnowledgeSource,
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
