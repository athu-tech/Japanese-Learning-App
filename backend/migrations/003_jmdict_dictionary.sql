BEGIN;

CREATE TABLE IF NOT EXISTS dictionary_sources (
  id BIGSERIAL PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  licence TEXT NOT NULL,
  licence_url TEXT NOT NULL,
  attribution TEXT NOT NULL,
  last_imported_at TIMESTAMPTZ,
  last_source_version TEXT,
  last_source_sha256 TEXT
);

CREATE TABLE IF NOT EXISTS dictionary_entries (
  id BIGSERIAL PRIMARY KEY,
  source_id BIGINT NOT NULL REFERENCES dictionary_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  source_version TEXT NOT NULL,
  import_run_id UUID NOT NULL,
  entry_information JSONB NOT NULL DEFAULT '[]'::jsonb,
  loan_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  inflections JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id)
);

CREATE TABLE IF NOT EXISTS dictionary_spellings (
  id BIGSERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  text TEXT NOT NULL,
  information TEXT[] NOT NULL DEFAULT '{}',
  priorities TEXT[] NOT NULL DEFAULT '{}',
  UNIQUE (entry_id, ordinal)
);

CREATE TABLE IF NOT EXISTS dictionary_readings (
  id BIGSERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  text TEXT NOT NULL,
  no_kanji BOOLEAN NOT NULL DEFAULT FALSE,
  restrictions TEXT[] NOT NULL DEFAULT '{}',
  information TEXT[] NOT NULL DEFAULT '{}',
  priorities TEXT[] NOT NULL DEFAULT '{}',
  pitch_accents JSONB NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (entry_id, ordinal)
);

CREATE TABLE IF NOT EXISTS dictionary_senses (
  id BIGSERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  spelling_restrictions TEXT[] NOT NULL DEFAULT '{}',
  reading_restrictions TEXT[] NOT NULL DEFAULT '{}',
  parts_of_speech TEXT[] NOT NULL DEFAULT '{}',
  fields TEXT[] NOT NULL DEFAULT '{}',
  miscellaneous TEXT[] NOT NULL DEFAULT '{}',
  information TEXT[] NOT NULL DEFAULT '{}',
  dialects TEXT[] NOT NULL DEFAULT '{}',
  loan_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  cross_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  antonyms JSONB NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (entry_id, ordinal)
);

CREATE TABLE IF NOT EXISTS dictionary_glosses (
  id BIGSERIAL PRIMARY KEY,
  sense_id BIGINT NOT NULL REFERENCES dictionary_senses(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  language TEXT NOT NULL DEFAULT 'eng',
  text TEXT NOT NULL,
  gender TEXT,
  gloss_type TEXT,
  UNIQUE (sense_id, ordinal)
);

-- Extensible source-backed metadata for later JLPT labels or other annotations.
CREATE TABLE IF NOT EXISTS dictionary_entry_labels (
  entry_id BIGINT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  namespace TEXT NOT NULL,
  value TEXT NOT NULL,
  source_id BIGINT REFERENCES dictionary_sources(id) ON DELETE SET NULL,
  PRIMARY KEY (entry_id, namespace, value)
);

-- Optional curated/JLPT collections can refer to dictionary entries without
-- making the dictionary itself part of any learner's FSRS queue.
CREATE TABLE IF NOT EXISTS dictionary_collections (
  id BIGSERIAL PRIMARY KEY,
  collection_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  source_id BIGINT REFERENCES dictionary_sources(id) ON DELETE SET NULL,
  attribution TEXT
);

CREATE TABLE IF NOT EXISTS dictionary_collection_entries (
  collection_id BIGINT NOT NULL REFERENCES dictionary_collections(id) ON DELETE CASCADE,
  entry_id BIGINT NOT NULL REFERENCES dictionary_entries(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (collection_id, entry_id)
);

CREATE INDEX IF NOT EXISTS dictionary_spellings_prefix_idx
  ON dictionary_spellings (lower(text) text_pattern_ops);
CREATE INDEX IF NOT EXISTS dictionary_readings_prefix_idx
  ON dictionary_readings (lower(text) text_pattern_ops);
CREATE INDEX IF NOT EXISTS dictionary_glosses_prefix_idx
  ON dictionary_glosses (lower(text) text_pattern_ops);
CREATE INDEX IF NOT EXISTS dictionary_entries_external_id_idx
  ON dictionary_entries (source_id, external_id);
CREATE INDEX IF NOT EXISTS dictionary_entry_labels_lookup_idx
  ON dictionary_entry_labels (namespace, value);

COMMIT;
