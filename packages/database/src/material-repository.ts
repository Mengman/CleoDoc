import type { MaterialSource } from "../../contracts/src/index.js";
import { AppError } from "../../contracts/src/index.js";
import type { ProjectDatabase } from "./project-database.js";

interface SourceRow {
  id: string;
  origin: MaterialSource["origin"];
  format: MaterialSource["format"];
  title: string;
  original_file_name: string | null;
  languages_json: string;
  relative_path: string;
  content_hash: string;
  size: number;
  created_at: string;
  updated_at: string;
}

export class MaterialRepository {
  constructor(private readonly projectDatabase: ProjectDatabase) {}

  list(): MaterialSource[] {
    // Read material metadata from the connection-bound project.
    const rows = this.projectDatabase.read(
      (database) =>
        database
          .prepare("SELECT * FROM material_sources ORDER BY updated_at DESC")
          .all() as unknown as SourceRow[],
    );
    return rows.map((row) => mapSource(row, this.projectDatabase.projectId));
  }

  get(id: string): MaterialSource | null {
    // Read one material from the connection-bound project.
    const row = this.projectDatabase.read(
      (database) =>
        database.prepare("SELECT * FROM material_sources WHERE id = ?").get(id) as
          SourceRow | undefined,
    );
    return row === undefined ? null : mapSource(row, this.projectDatabase.projectId);
  }

  findByContentHash(contentHash: string): MaterialSource | null {
    // Find material metadata by its unique content hash.
    const row = this.projectDatabase.read(
      (database) =>
        database
          .prepare("SELECT * FROM material_sources WHERE content_hash = ?")
          .get(contentHash) as SourceRow | undefined,
    );
    return row === undefined ? null : mapSource(row, this.projectDatabase.projectId);
  }

  findByTitle(title: string): MaterialSource | null {
    // Find material metadata by its unique normalized title.
    const row = this.projectDatabase.read(
      (database) =>
        database.prepare("SELECT * FROM material_sources WHERE title = ?").get(title) as
          SourceRow | undefined,
    );
    return row === undefined ? null : mapSource(row, this.projectDatabase.projectId);
  }

  async upsert(source: MaterialSource): Promise<void> {
    // Update the derived material projection from a validated fact.
    // 1. Reject foreign project data before any write.
    // 2. Insert or update metadata while preserving unchanged index state.
    // 3. Invalidate derived index metadata when the source hash changes.
    this.projectDatabase.assertProject(source.projectId);
    await this.projectDatabase.write((database) => {
      // Update the derived material projection from a validated fact.
      // 1. Reject foreign project data before any write.
      // 2. Insert or update metadata while preserving unchanged index state.
      // 3. Invalidate derived index metadata when the source hash changes.
      database
        .prepare(
          `INSERT INTO material_sources
           (id, origin, format, title, original_file_name,
            languages_json, relative_path, content_hash, size,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             origin = excluded.origin,
             format = excluded.format,
             title = excluded.title,
             original_file_name = excluded.original_file_name,
             languages_json = excluded.languages_json,
             relative_path = excluded.relative_path,
             content_hash = excluded.content_hash,
             size = excluded.size,
             parser_version = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.parser_version ELSE NULL END,
             chunker_version = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.chunker_version ELSE NULL END,
             chunking_config_json = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.chunking_config_json ELSE NULL END,
             index_status = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.index_status ELSE 'stale' END,
             index_error_code = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.index_error_code ELSE NULL END,
             indexed_at = CASE WHEN material_sources.content_hash = excluded.content_hash
               THEN material_sources.indexed_at ELSE NULL END,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at`,
        )
        .run(
          source.id,
          source.origin,
          source.format,
          source.title,
          source.originalFileName,
          JSON.stringify(source.languages),
          source.relativePath,
          source.contentHash,
          source.size,
          source.createdAt,
          source.updatedAt,
        );
    });
  }

  async remove(id: string): Promise<void> {
    await this.projectDatabase.write((database) => {
      database.prepare("DELETE FROM material_sources WHERE id = ?").run(id);
    });
  }

  async synchronize(sources: readonly MaterialSource[]): Promise<void> {
    // Synchronize the material projection with validated portable facts.
    // 1. Reject foreign sources and identify removed projection rows.
    // 2. Temporarily release titles so valid title swaps do not conflict.
    // 3. Upsert all facts while preserving unchanged chunk indexes.
    for (const source of sources) this.projectDatabase.assertProject(source.projectId);
    await this.projectDatabase.transaction((database) => {
      // Synchronize the material projection with validated portable facts.
      // 1. Reject foreign sources and identify removed projection rows.
      // 2. Temporarily release titles so valid title swaps do not conflict.
      // 3. Upsert all facts while preserving unchanged chunk indexes.
      const ids = new Set(sources.map((source) => source.id));
      const existing = database.prepare("SELECT id FROM material_sources").all() as Array<{
        id: string;
      }>;
      const releaseTitle = database.prepare("UPDATE material_sources SET title = ? WHERE id = ?");
      const remove = database.prepare("DELETE FROM material_sources WHERE id = ?");
      for (const row of existing) {
        if (!ids.has(row.id)) {
          remove.run(row.id);
        } else {
          releaseTitle.run(`cleodoc-projection-sync:\u0000${row.id}`, row.id);
        }
      }

      const upsert = database.prepare(
        `INSERT INTO material_sources
         (id, origin, format, title, original_file_name,
          languages_json, relative_path, content_hash, size,
          created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           origin = excluded.origin,
           format = excluded.format,
           title = excluded.title,
           original_file_name = excluded.original_file_name,
           languages_json = excluded.languages_json,
           relative_path = excluded.relative_path,
           content_hash = excluded.content_hash,
           size = excluded.size,
           parser_version = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.parser_version ELSE NULL END,
           chunker_version = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.chunker_version ELSE NULL END,
           chunking_config_json = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.chunking_config_json ELSE NULL END,
           index_status = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.index_status ELSE 'stale' END,
           index_error_code = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.index_error_code ELSE NULL END,
           indexed_at = CASE WHEN material_sources.content_hash = excluded.content_hash
             THEN material_sources.indexed_at ELSE NULL END,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at`,
      );
      for (const source of sources) {
        upsert.run(
          source.id,
          source.origin,
          source.format,
          source.title,
          source.originalFileName,
          JSON.stringify(source.languages),
          source.relativePath,
          source.contentHash,
          source.size,
          source.createdAt,
          source.updatedAt,
        );
      }
    });
  }
}

function mapSource(row: SourceRow, projectId: string): MaterialSource {
  // Restore a public material source using the connection project ID.
  // 1. Validate the ordered language array.
  // 2. Restore the material identity and portable source metadata.
  // 3. Return the current public schema without duplicated SQL ownership fields.
  const languages = parseStringArray(row.languages_json, "资料语言投影格式无效。");
  if (
    languages.length < 1 ||
    languages.length > 2 ||
    !languages.every((language) => language === "zh" || language === "en") ||
    new Set(languages).size !== languages.length
  ) {
    throw new AppError("DATABASE_ERROR", "资料语言投影格式无效。");
  }
  return {
    schemaVersion: 1,
    id: row.id,
    projectId,
    type: "material",
    origin: row.origin,
    format: row.format,
    title: row.title,
    originalFileName: row.original_file_name,
    languages: languages as MaterialSource["languages"],
    relativePath: row.relative_path,
    contentHash: row.content_hash,
    size: Number(row.size),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function parseStringArray(value: string, message: string): string[] {
  // Validate a serialized string-array projection.
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch (error) {
    throw new AppError("DATABASE_ERROR", message, { cause: error });
  }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
    throw new AppError("DATABASE_ERROR", message);
  }
  return parsed;
}
