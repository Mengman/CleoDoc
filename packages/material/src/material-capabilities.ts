import type { MaterialCapabilities } from "@cleodoc/project";
import type { MaterialServiceOptions } from "@cleodoc/project";
import {
  MaterialContextRepository,
  MaterialRepository,
  type ProjectDatabase,
} from "@cleodoc/database";
import { MaterialIndexer } from "./material-indexer.js";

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
    async close() {
      try {
        await indexer.close();
      } finally {
        await options.close?.();
      }
    },
  };
}
