BEGIN;

-- OpenJLPT grammar has its own provenance registry. It is intentionally separate
-- from dictionary_sources/JMdict and does not replace existing learner progress.
CREATE TABLE IF NOT EXISTS grammar_sources (
  source_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  data_sha256 CHAR(64) NOT NULL,
  license TEXT NOT NULL,
  license_url TEXT NOT NULL,
  attribution TEXT NOT NULL,
  notice_path TEXT NOT NULL,
  scope TEXT NOT NULL,
  last_imported_at TIMESTAMPTZ
);

ALTER TABLE grammar ADD COLUMN IF NOT EXISTS source_key TEXT;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS external_id TEXT;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS romaji TEXT;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS examples JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS source_notes TEXT;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS source_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grammar_source_key_fkey') THEN
    ALTER TABLE grammar
      ADD CONSTRAINT grammar_source_key_fkey
      FOREIGN KEY (source_key) REFERENCES grammar_sources(source_key);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grammar_source_external_pair_check') THEN
    ALTER TABLE grammar
      ADD CONSTRAINT grammar_source_external_pair_check
      CHECK ((source_key IS NULL) = (external_id IS NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grammar_examples_array_check') THEN
    ALTER TABLE grammar ADD CONSTRAINT grammar_examples_array_check
      CHECK (jsonb_typeof(examples) = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grammar_tags_array_check') THEN
    ALTER TABLE grammar ADD CONSTRAINT grammar_tags_array_check
      CHECK (jsonb_typeof(tags) = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'grammar_source_external_id_key') THEN
    ALTER TABLE grammar ADD CONSTRAINT grammar_source_external_id_key
      UNIQUE (source_key, external_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS grammar_source_level_idx
  ON grammar (source_key, level);

INSERT INTO grammar_sources
  (source_key, name, source_url, source_revision, data_sha256, license, license_url, attribution, notice_path, scope)
VALUES
  ('openjlpt', 'OpenJLPT N5 grammar',
   'https://github.com/evanclan/OpenJLPT/blob/0d1d3410bec90bd4098a7c72de820543cb4f707c/data/json/grammar/n5.json',
   '0d1d3410bec90bd4098a7c72de820543cb4f707c',
   'fb8151594263f5e98372adc51d4498578bc198e22259b161fba524eea2faa0bd',
   'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/',
   'Contains grammar data from OpenJLPT contributors, licensed CC BY-SA 4.0. OpenJLPT is a derived dataset; see the bundled NOTICE.md for its upstream sources and attribution requirements.',
   'backend/data/openjlpt/NOTICE.md', 'N5 grammar dataset only')
ON CONFLICT (source_key) DO UPDATE SET
  name = EXCLUDED.name,
  source_url = EXCLUDED.source_url,
  source_revision = EXCLUDED.source_revision,
  data_sha256 = EXCLUDED.data_sha256,
  license = EXCLUDED.license,
  license_url = EXCLUDED.license_url,
  attribution = EXCLUDED.attribution,
  notice_path = EXCLUDED.notice_path,
  scope = EXCLUDED.scope;

COMMIT;
