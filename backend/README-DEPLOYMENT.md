# Deployment and fresh-database notes

## Recommended topology

Use one managed PostgreSQL instance, a private-beta access gateway in front of a Next.js frontend and Express API, and proxy `/api/*` through the same protected hostname when the chosen platform supports it. This keeps browser CORS configuration simple. Shared progress is one global learner state: beta users will see and change the same vocabulary/kanji reviews, grammar status, daily limits, and workbook history. Do not invite multiple independent learners until per-user accounts and data partitioning exist.

No hosting account, domain, disposable PostgreSQL database, or authorization to incur hosting charges is available in this workspace. Provisioning and deployment therefore remain pending; do not point bootstrap steps at the configured learner database.

## Fresh database bootstrap (not yet verified)

1. Create a separate empty PostgreSQL database.
2. Apply `migrations/000_core_schema.sql`.
3. Apply migrations `001_daily_vocabulary_limit.sql` through `006_grammar_workbook.sql` in numeric order. Do not use `001` to reconcile an existing database; it backfills dates and changes nullability.
4. Import OpenJLPT grammar with `npm run grammar:import` from `backend/`.
5. Import vocabulary/kanji and JMdict only after their separately sourced, licensed data and reproducible importers have been reviewed. JMdict stays in its dictionary tables and is not a vocabulary seed.
6. Verify the six core tables, migrations, imported row counts, constraints, and API endpoints against the disposable database before any production bootstrap.

`000_core_schema.sql` is reconstructed from a schema-only export of the current database, subtracting the known additions in migrations 001, 004, and 005. No historical pre-migration DDL was found. The configured database differs from migration history: `reviews.first_studied_date` is nullable there, while migration 001 sets it NOT NULL. The baseline must therefore be treated as a candidate, not a verified reconstruction, until the complete sequence succeeds on a separate database. The existing database has not been changed.

## Content sources and licensing

The repository currently bundles only the pinned OpenJLPT N5 grammar dataset. OpenJLPT is a community JLPT approximation and its data is CC BY-SA 4.0 with the upstream attribution/share-alike obligations documented in `data/openjlpt/NOTICE.md`. Do not run the grammar importer twice into an already populated target unless the importer’s idempotent upsert behavior and target are understood.

Curated N5 vocabulary and kanji need separately pinned OpenJLPT source snapshots, matching notices/licenses, checksums, import validation, and attribution in the product. Keep those rows in `vocabulary` and `kanji`; do not merge them with JMdict dictionary tables. The current repository has no such reproducible seed files or importers. JMdict is a separate CC BY-SA dictionary source documented in `README-JMDICT.md`, and its importer has separate tables and update semantics.

## Build and runtime

Frontend: `npm ci`, `npm run build`, `npm start` from the repository root. Set `NEXT_PUBLIC_API_URL` at build time unless the frontend is changed to proxy API calls.

Backend: `npm ci`, `npm run build`, `npm start` from `backend/`. Configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `PORT`, and `CORS_ORIGINS` using the backend environment template. Never copy local credentials into a hosted environment. Confirm `/health` against the deployed database before exposing the site.

## Release checklist

- First validate the full migration/import sequence on a disposable database and save the resulting schema-only export.
- Build both services and start the compiled backend; confirm `/health`.
- Configure the access gateway for frontend and API and verify unauthenticated requests are denied, including direct API write requests.
- Verify vocabulary, kanji, grammar, workbook, dictionary, FSRS review persistence, daily limits, and answer-key privacy through the protected URL.
- Configure managed database backups and test restoration before inviting beta users.
