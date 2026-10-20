import type { MaterialChunkContext, MaterialSource } from "../../contracts/src/index.js";
import {
  MaterialContextRepository,
  MaterialRepository,
  type ProjectDatabase,
} from "../../database/src/index.js";
import { MaterialIndexer } from "./material-indexer.js";
import type { MaterialServiceOptions } from "./material-types.js";

export interface MaterialSourceStore {
  list(): MaterialSource[];
  get(id: string): MaterialSource | null;
  findByTitle(title: string): MaterialSource | null;
  findByContentHash(hash: string): MaterialSource | null;
  upsert(source: MaterialSource): Promise<void>;
  remove(id: string): Promise<void>;
  synchronize(sources: readonly MaterialSource[]): Promise<void>;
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
  readonly indexer: Pick<
    MaterialIndexer,
    | "markOutdated"
    | "chunk"
    | "replace"
    | "search"
    | "searchVector"
    | "searchSemantic"
    | "searchHybrid"
    | "listStatus"
    | "rebuild"
    | "rebuildFts"
    | "embed"
  >;
  close(): Promise<void>;
}

export function createMaterialCapabilities(
  project: { readonly root: string; readonly manifest: { readonly id: string } },
  database: ProjectDatabase,
  options: MaterialServiceOptions,
): MaterialCapabilities {
  // Assemble storage and index adapters without owning the injected project database.
  const indexer = new MaterialIndexer(
    project.root,
    project.manifest.id,
    database,
    options.chunking,
    options.embeddingModels,
    options.embeddingChunkBatchSize,
    options.retrieval,
  );
  return {
    repository: new MaterialRepository(database),
    contextRepository: new MaterialContextRepository(database),
    indexer,
    close: () => indexer.close(),
  };
}
