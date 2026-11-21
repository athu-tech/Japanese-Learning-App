# Grammar curriculum and OpenJLPT import

The grammar curriculum uses OpenJLPT's 81 N5-level grammar points and the app's separately authored lesson plan and practice items. This is a community approximation, not an official JLPT grammar checklist. N4/N3 remain empty. JMdict dictionary rows remain in their own dictionary tables; this importer only writes to `grammar` and the grammar curriculum tables.

The upstream JSON is kept at `data/openjlpt/n5-grammar.json`, pinned in `data/openjlpt/source.json`. Its matching `NOTICE.md` and `LICENSE` are bundled beside it. OpenJLPT's notice requires credit to OpenJLPT and its listed upstream sources, a CC BY-SA 4.0 link, and distribution of derivative datasets under CC BY-SA 4.0. See that notice for full attribution details. The grammar page displays the OpenJLPT and licence attribution. If you distribute a database containing this dataset, treat the included OpenJLPT-derived grammar data as CC BY-SA 4.0.

## Apply the migration and import

Run these steps from `backend/` against the PostgreSQL database configured for the backend:

1. Ensure migrations 004 and 005 are applied, then apply `migrations/006_grammar_workbook.sql` using pgAdmin's Query Tool or `psql -d <database> -f migrations/006_grammar_workbook.sql`.
2. Run `npm run grammar:import`.

Migration 005 adds provenance and source-content columns; migration 006 extends the question schema and adds the point-link table. The importer validates the pinned file checksum, lesson plan, question types, answer keys, point-to-lesson mapping, and batch 2 coverage, then transactionally upserts all entries, lesson links, and app-authored practice. It maps the ten prior placeholder grammar rows to equivalent stable OpenJLPT IDs, retaining their `grammar.id` values and all `grammar_progress` records. It preserves existing question attempts. The app-authored files contain 139 items (4 legacy-format, 36 typed in batch 1, and 99 typed in batch 2); with the existing migration-seeded questions, the workbook has 149 questions. The 33 previously uncovered points each receive three new questions. Re-running the importer updates the existing rows without duplicating grammar points or questions. Other vocabulary, kanji, JMdict, review, and SRS tables are not touched.

## Updating the source

OpenJLPT rebuilds its dataset monthly. When updating, download the N5 grammar JSON, `NOTICE.md`, and `LICENSE` from one full Git commit; update `source.json` with that commit, file URL, and SHA-256; then review and update `data/grammar/n5-lesson-plan.json` so every new source ID is assigned exactly once. App-authored exercises live in `data/grammar/n5-practice.json` (legacy choice items), the typed question batches `data/grammar/n5-workbook-batch-1.json` and `data/grammar/n5-workbook-batch-2.json`, and curated text-answer variants in `data/grammar/n5-answer-alternatives.json`. New workbook items need a unique question key, a valid OpenJLPT grammar ID, a lesson number matching the lesson plan, original prompt and explanation, and a non-empty accepted-answer list. Multiple-choice items also need unique choices containing every accepted answer. Run the migration if the schema changes, then run `npm run grammar:import`. Do not edit imported OpenJLPT entries in the database by hand; put app-specific sequencing and exercises in their separate files/tables.

## Data flow

1. `grammar_sources` records source revision, checksum, licence, attribution, and notice path. `grammar.source_key` + `grammar.external_id` identifies imported entries; `examples` retains Japanese, optional OpenJLPT furigana markup, and English for every example; `tags`, `romaji`, `formation_pattern`, and `source_notes` preserve the other source fields.
2. `grammar_lessons` and `grammar_lesson_points` contain our separate sequencing. `grammar_practice_questions` contains original app exercises and private answer keys; `grammar_practice_question_points` links each exercise to the point(s) it tests.
3. Grammar lesson navigation reads `/api/grammar/lessons` and `/api/grammar/lessons/:id`. The Workbook page reads `/api/grammar/practice` with optional `lessonId` or `grammarId` filters; it does not check learner status. `/api/grammar/practice/:questionId/answer` validates the submitted answer server-side and records attempts in `grammar_question_progress`. Existing point statuses stay in `grammar_progress`; the first ten point IDs and all associated progress are retained by the import mapping.
4. A point is marked practice-mastered after every attached exercise has a two-answer correct streak. A lesson is mastered when its exercises are mastered; opening content does not change progress.

There is no account system in this MVP, so grammar progress is shared by the single local learner, like the existing status tables.
