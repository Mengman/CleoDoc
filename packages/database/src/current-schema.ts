export const CURRENT_SCHEMA_VERSION = 1 as const;

export const MATERIAL_INDEX_SCHEMA_SQL = `
  CREATE TABLE material_chunks (
    chunk_rowid INTEGER PRIMARY KEY,
    chunk_id TEXT NOT NULL UNIQUE,
    source_id TEXT NOT NULL REFERENCES material_sources(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    content TEXT NOT NULL CHECK (length(content) > 0),
    content_hash TEXT NOT NULL,
    start_offset INTEGER NOT NULL CHECK (start_offset >= 0),
    end_offset INTEGER NOT NULL CHECK (end_offset > start_offset),
    chunker_version TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (source_id, ordinal)
  );

  CREATE INDEX material_chunks_source_rowid
    ON material_chunks(source_id, chunk_rowid);

  CREATE VIRTUAL TABLE material_chunk_fts USING fts5(
    content,
    content='material_chunks',
    content_rowid='chunk_rowid',
    tokenize='trigram'
  );

  CREATE TRIGGER material_chunk_fts_insert AFTER INSERT ON material_chunks
  BEGIN
    INSERT INTO material_chunk_fts(rowid, content)
    VALUES (new.chunk_rowid, new.content);
  END;

  CREATE TRIGGER material_chunk_fts_delete AFTER DELETE ON material_chunks
  BEGIN
    INSERT INTO material_chunk_fts(material_chunk_fts, rowid, content)
    VALUES ('delete', old.chunk_rowid, old.content);
  END;

  CREATE TRIGGER material_chunk_fts_update AFTER UPDATE OF content ON material_chunks
  BEGIN
    INSERT INTO material_chunk_fts(material_chunk_fts, rowid, content)
    VALUES ('delete', old.chunk_rowid, old.content);
    INSERT INTO material_chunk_fts(rowid, content)
    VALUES (new.chunk_rowid, new.content);
  END;

  CREATE TABLE embedding_models (
    embedding_model_rowid INTEGER PRIMARY KEY,
    model_name TEXT NOT NULL,
    revision TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (model_name, revision)
  );

  CREATE TABLE chunk_embeddings (
    embedding_model_rowid INTEGER NOT NULL
      REFERENCES embedding_models(embedding_model_rowid) ON DELETE CASCADE,
    chunk_rowid INTEGER NOT NULL
      REFERENCES material_chunks(chunk_rowid) ON DELETE CASCADE,
    content_hash TEXT NOT NULL,
    embedding BLOB NOT NULL
      CHECK (length(embedding) > 0 AND length(embedding) % 4 = 0),
    created_at TEXT NOT NULL,
    PRIMARY KEY (embedding_model_rowid, chunk_rowid)
  );

  CREATE INDEX chunk_embeddings_chunk_rowid
    ON chunk_embeddings(chunk_rowid);
`;

export const CURRENT_SCHEMA_SQL = `
  CREATE TABLE database_meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    format TEXT NOT NULL CHECK (format = 'cleodoc-project-db'),
    schema_version INTEGER NOT NULL,
    project_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE material_sources (
    id TEXT PRIMARY KEY,
    origin TEXT NOT NULL CHECK (origin IN ('file', 'paste')),
    format TEXT NOT NULL CHECK (format IN ('text', 'markdown')),
    title TEXT NOT NULL UNIQUE CHECK (length(trim(title)) > 0),
    original_file_name TEXT,
    languages_json TEXT NOT NULL CHECK (json_valid(languages_json)),
    relative_path TEXT NOT NULL UNIQUE,
    content_hash TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL CHECK (size >= 0),
    parser_version TEXT,
    chunker_version TEXT,
    chunking_config_json TEXT CHECK (chunking_config_json IS NULL OR
      (json_valid(chunking_config_json) AND json_type(chunking_config_json) = 'object')),
    index_status TEXT NOT NULL DEFAULT 'pending'
      CHECK (index_status IN ('pending', 'ready', 'stale', 'failed')),
    index_error_code TEXT,
    indexed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX material_sources_updated ON material_sources(updated_at DESC);
  ${MATERIAL_INDEX_SCHEMA_SQL}
`;
