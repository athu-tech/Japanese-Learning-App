# JMdict integration

JMdict is stored as a reference dictionary, separate from the curated `vocabulary` table and its `reviews` FSRS state. Search never inserts dictionary entries into the study queue. The vocabulary screen displays a JMdict lookup panel without changing the existing daily queue.

## Source, format, licence, and attribution

- Source and live download: [EDRDG JMdict project](https://www.edrdg.org/jmdict/j_jmdict.html); the linked English-gloss file is `JMdict_e.gz` (UTF-8 XML compressed with gzip). JMdict XML entries include a sequence ID, zero or more kanji spellings, one or more readings, and one or more senses; each sense may have multiple glosses and restrictions.
- Licence: [EDRDG general dictionary licence](https://www.edrdg.org/edrdg/licence.html), Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0). JMdict remains EDRDG/Jim Breen copyrighted material. The JMdict-derived database content must not be represented as original app content; adaptations of JMdict data remain subject to the share-alike terms. This integration uses the English-gloss edition to avoid bundling separately copyrighted non-English gloss contributions.
- Attribution shown in the lookup panel: “JMdict (Japanese-Multilingual Dictionary), compiled by the Electronic Dictionary Research and Development Group (EDRDG).” The panel links to the source and licence. The app does not imply EDRDG endorsement.
- EDRDG says its source database is updated almost daily and software using the data must provide a regular update procedure; its licence describes monthly updates as an example minimum for web services. Refresh this database at least monthly.
- EDRDG announced parallel “Next Generation” (`_NG`) distributions in 2026. The importer documented here targets the legacy `JMdict_e.gz` XML linked from the project page; do not substitute an `_NG` file without checking its updated DTD and importer coverage. The schema already preserves entry-level information, inflections, loan sources, pitch-accent tags, cross-references, and extensible labels/collections where present.

## Import or refresh

Requirements: backend dependencies installed, Python 3.10+ (standard library only), and the configured PostgreSQL database reachable through the existing `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` environment variables.

PowerShell example (downloads to the system temporary directory, not the repository):

```powershell
$jmdictFile = Join-Path $env:TEMP 'JMdict_e.gz'
Invoke-WebRequest 'https://www.edrdg.org/pub/Nihongo/JMdict_e.gz' -OutFile $jmdictFile
Set-Location 'backend'
npm run jmdict:import -- "$jmdictFile"
```

The importer applies the idempotent `migrations/003_jmdict_dictionary.sql` migration, streams and normalizes entries, and upserts by `(source_id, external_id)` where `external_id` is JMdict's `ent_seq`. Existing rows are updated rather than duplicated. After a complete import, entries absent from the downloaded snapshot are removed. Each run records a source version/checksum and import timestamp. A failed/partial import does not run stale-entry cleanup; rerun after resolving the error.

Do not use the fixture-only `--allow-small` flag with production files. It lowers the guard that refuses to replace a populated dictionary from a truncated or wrong download. For integration tests, a separate source key such as `--source-key=jmdict_test` isolates fixture data from the real JMdict source.

## Data tables

`dictionary_sources` records provenance/licensing; `dictionary_entries` stores one external sequence per source; `dictionary_spellings`, `dictionary_readings`, `dictionary_senses`, and `dictionary_glosses` preserve the one-to-many JMdict structure. `dictionary_entry_labels` and dictionary collections allow future sourced JLPT labels and curated sets. These tables do not reference `reviews`; learner study progress stays in the existing vocabulary/FSRS schema.

## Search API

- `GET /api/dictionary/search?q=<prefix>&limit=20&offset=0` searches Japanese spellings/readings and English gloss prefixes, prioritizing exact forms and common JMdict priority codes. Limit is 1–50; offset is 0–10000. The response includes all forms and senses for up to that many matching entries, source acknowledgement metadata, and `hasMore`.
- `GET /api/dictionary/entry/:ent_seq` retrieves one JMdict entry by its external sequence ID.

Search uses escaped prefix matching and indexed text columns; arbitrary infix/typo-tolerant search is not included. The browser lookup is reference-only and does not create vocabulary records or reviews.
