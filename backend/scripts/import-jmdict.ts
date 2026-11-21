import "dotenv/config";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import pg from "pg";

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

const here = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(here, "..");
const batchSize = 400;
const SOURCE_KEY = "jmdict_en";
const ATTRIBUTION = "JMdict (Japanese-Multilingual Dictionary), compiled by the Electronic Dictionary Research and Development Group (EDRDG). English-gloss edition.";

type Spelling = { text: string; information: string[]; priorities: string[] };
type Reading = { text: string; noKanji: boolean; restrictions: string[]; information: string[]; priorities: string[]; pitchAccents: Record<string, string>[] };
type Gloss = { ordinal: number; language: string; text: string; gender: string | null; type: string | null };
type Sense = {
  spellingRestrictions: string[];
  readingRestrictions: string[];
  partsOfSpeech: string[];
  fields: string[];
  miscellaneous: string[];
  information: string[];
  dialects: string[];
  loanSources: Record<string, string>[];
  crossReferences: Record<string, string>[];
  antonyms: Record<string, string>[];
  glosses: Gloss[];
};
type Entry = { externalId: string; entryInformation: Record<string, string>[]; loanSources: Record<string, string>[]; inflections: Record<string, string>[]; spellings: Spelling[]; readings: Reading[]; senses: Sense[] };
type ParserMessage = { type: "meta"; sourceDate: string | null; formatVersion: string | null } | { type: "entry"; entry: Entry } | { type: "done"; count: number };

async function sha256(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function arrayJson(value: unknown[]) {
  return JSON.stringify(value);
}

async function flushBatch(
  entries: Entry[],
  client: pg.PoolClient,
  sourceId: string,
  sourceVersion: string,
  runId: string,
) {
  if (!entries.length) return;
  await client.query("BEGIN");
  try {
    const upserted = await client.query<{ id: string; external_id: string }>(
      `INSERT INTO dictionary_entries (source_id, external_id, source_version, import_run_id, entry_information, loan_sources, inflections)
       SELECT $2, item.external_id, $3, $4, item.entry_information, item.loan_sources, item.inflections
       FROM jsonb_to_recordset($1::jsonb) AS item(external_id text, entry_information jsonb, loan_sources jsonb, inflections jsonb)
       ON CONFLICT (source_id, external_id) DO UPDATE
         SET source_version = EXCLUDED.source_version,
             import_run_id = EXCLUDED.import_run_id,
             entry_information = EXCLUDED.entry_information,
             loan_sources = EXCLUDED.loan_sources,
             inflections = EXCLUDED.inflections,
             updated_at = NOW()
       RETURNING id, external_id`,
      [arrayJson(entries.map((entry) => ({
        external_id: entry.externalId,
        entry_information: entry.entryInformation,
        loan_sources: entry.loanSources,
        inflections: entry.inflections,
      }))), sourceId, sourceVersion, runId],
    );
    const entryIdBySequence = new Map(upserted.rows.map((row) => [row.external_id, row.id]));
    const entryIds = upserted.rows.map((row) => row.id);

    await client.query("DELETE FROM dictionary_spellings WHERE entry_id = ANY($1::bigint[])", [entryIds]);
    await client.query("DELETE FROM dictionary_readings WHERE entry_id = ANY($1::bigint[])", [entryIds]);
    await client.query("DELETE FROM dictionary_senses WHERE entry_id = ANY($1::bigint[])", [entryIds]);

    const spellings = entries.flatMap((entry) => entry.spellings.map((item, index) => ({
      entry_id: entryIdBySequence.get(entry.externalId), ordinal: index + 1, text: item.text,
      information: item.information, priorities: item.priorities,
    })));
    const readings = entries.flatMap((entry) => entry.readings.map((item, index) => ({
      entry_id: entryIdBySequence.get(entry.externalId), ordinal: index + 1, text: item.text,
      no_kanji: item.noKanji, restrictions: item.restrictions, information: item.information, priorities: item.priorities, pitch_accents: item.pitchAccents,
    })));
    const senses = entries.flatMap((entry) => entry.senses.map((item, index) => ({
      entry_id: entryIdBySequence.get(entry.externalId), ordinal: index + 1, ...item,
    })));

    await client.query(
      `INSERT INTO dictionary_spellings (entry_id, ordinal, text, information, priorities)
       SELECT entry_id, ordinal, text, information, priorities
       FROM jsonb_to_recordset($1::jsonb) AS item(entry_id bigint, ordinal integer, text text, information text[], priorities text[])`,
      [arrayJson(spellings)],
    );
    await client.query(
      `INSERT INTO dictionary_readings (entry_id, ordinal, text, no_kanji, restrictions, information, priorities, pitch_accents)
       SELECT entry_id, ordinal, text, no_kanji, restrictions, information, priorities, pitch_accents
       FROM jsonb_to_recordset($1::jsonb) AS item(entry_id bigint, ordinal integer, text text, no_kanji boolean, restrictions text[], information text[], priorities text[], pitch_accents jsonb)`,
      [arrayJson(readings)],
    );
    const insertedSenses = await client.query<{ id: string; entry_id: string; ordinal: number }>(
      `INSERT INTO dictionary_senses
         (entry_id, ordinal, spelling_restrictions, reading_restrictions, parts_of_speech, fields, miscellaneous, information, dialects, loan_sources, cross_references, antonyms)
       SELECT entry_id, ordinal, spelling_restrictions, reading_restrictions, parts_of_speech, fields, miscellaneous, information, dialects, loan_sources, cross_references, antonyms
       FROM jsonb_to_recordset($1::jsonb) AS item(
         entry_id bigint, ordinal integer, spelling_restrictions text[], reading_restrictions text[], parts_of_speech text[],
         fields text[], miscellaneous text[], information text[], dialects text[], loan_sources jsonb, cross_references jsonb, antonyms jsonb
       ) RETURNING id, entry_id, ordinal`,
      [arrayJson(senses.map((item) => ({
        entry_id: item.entry_id,
        ordinal: item.ordinal,
        spelling_restrictions: item.spellingRestrictions,
        reading_restrictions: item.readingRestrictions,
        parts_of_speech: item.partsOfSpeech,
        fields: item.fields,
        miscellaneous: item.miscellaneous,
        information: item.information,
        dialects: item.dialects,
        loan_sources: item.loanSources,
        cross_references: item.crossReferences,
        antonyms: item.antonyms,
      })))],
    );
    const senseIdByKey = new Map(insertedSenses.rows.map((row) => [`${row.entry_id}:${row.ordinal}`, row.id]));
    const glosses = senses.flatMap((sense) => sense.glosses.map((gloss) => ({
      sense_id: senseIdByKey.get(`${sense.entry_id}:${sense.ordinal}`),
      ordinal: gloss.ordinal,
      language: gloss.language || "eng",
      text: gloss.text,
      gender: gloss.gender,
      gloss_type: gloss.type,
    })));
    await client.query(
      `INSERT INTO dictionary_glosses (sense_id, ordinal, language, text, gender, gloss_type)
       SELECT sense_id, ordinal, language, text, gender, gloss_type
       FROM jsonb_to_recordset($1::jsonb) AS item(sense_id bigint, ordinal integer, language text, text text, gender text, gloss_type text)`,
      [arrayJson(glosses)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const [inputFile, ...flags] = process.argv.slice(2);
  if (!inputFile || inputFile.startsWith("--")) {
    throw new Error("Usage: npm run jmdict:import -- <JMdict_e.xml.gz|JMdict_e.xml> [--allow-small]");
  }
  const allowSmall = flags.includes("--allow-small");
  const sourceKeyFlag = flags.find((flag) => flag.startsWith("--source-key="));
  const sourceKey = sourceKeyFlag?.slice("--source-key=".length) ?? SOURCE_KEY;
  if (!/^jmdict_[a-z0-9_-]+$/.test(sourceKey)) throw new Error("Source keys must start with jmdict_ and use lowercase letters, numbers, hyphens, or underscores.");
  const path = resolve(inputFile);
  const fileHash = await sha256(path);
  const sourceVersion = `sha256:${fileHash}`;
  const runId = randomUUID();
  const migration = await readFile(resolve(backendRoot, "migrations/003_jmdict_dictionary.sql"), "utf8");
  await pool.query(migration);
  const source = await pool.query<{ id: string }>(
    `INSERT INTO dictionary_sources (source_key, name, source_url, licence, licence_url, attribution)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (source_key) DO UPDATE SET
       name = EXCLUDED.name, source_url = EXCLUDED.source_url, licence = EXCLUDED.licence,
       licence_url = EXCLUDED.licence_url, attribution = EXCLUDED.attribution
     RETURNING id`,
    [sourceKey, "JMdict (English glosses)", "https://www.edrdg.org/jmdict/j_jmdict.html", "CC BY-SA 4.0", "https://www.edrdg.org/edrdg/licence.html", ATTRIBUTION],
  );
  const sourceId = source.rows[0]?.id;
  if (!sourceId) throw new Error("Could not register the JMdict source.");
  const child = spawn(process.env.PYTHON ?? "python", [resolve(here, "parse-jmdict.py"), path], { stdio: ["ignore", "pipe", "inherit"] });
  const childExit = new Promise<number>((resolveExit, reject) => {
    child.once("error", reject);
    child.once("close", (code) => resolveExit(code ?? 1));
  });
  const lines = createInterface({ input: child.stdout });
  const client = await pool.connect();
  let batch: Entry[] = [];
  let importedCount = 0;
  let parsedCount: number | null = null;
  let sourceDate: string | null = null;
  let formatVersion: string | null = null;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as ParserMessage;
      if (message.type === "meta") {
        sourceDate = message.sourceDate;
        formatVersion = message.formatVersion;
      }
      if (message.type === "entry") {
        batch.push(message.entry);
        if (batch.length >= batchSize) {
          await flushBatch(batch, client, sourceId, sourceVersion, runId);
          importedCount += batch.length;
          batch = [];
          if (importedCount % 20000 === 0) console.log(`Imported ${importedCount} JMdict entries…`);
        }
      }
      if (message.type === "done") parsedCount = message.count;
    }
    const exitCode = await childExit;
    if (exitCode !== 0) throw new Error(`JMdict XML parser exited with status ${exitCode}`);
    if (batch.length) {
      await flushBatch(batch, client, sourceId, sourceVersion, runId);
      importedCount += batch.length;
    }
    if (parsedCount !== importedCount) throw new Error(`Parser/import count mismatch (${parsedCount} parsed, ${importedCount} imported)`);
    if (importedCount === 0 || (importedCount < 1000 && !allowSmall)) {
      throw new Error(`Only ${importedCount} entries were read; refusing to replace the source with an unexpectedly small file. Use --allow-small only for a deliberate fixture.`);
    }
    await client.query("BEGIN");
    try {
      await client.query("DELETE FROM dictionary_entries WHERE source_id = $1 AND import_run_id <> $2", [sourceId, runId]);
      await client.query(
        `UPDATE dictionary_sources SET last_imported_at = NOW(), last_source_version = $2, last_source_sha256 = $3 WHERE id = $1`,
        [sourceId, `${sourceDate ?? "date-unavailable"}${formatVersion ? ` / DTD ${formatVersion}` : ""}`, fileHash],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    console.log(`JMdict import complete: ${importedCount} entries, source date ${sourceDate ?? "not present in XML header"}.`);
    console.log(`Source checksum: ${fileHash}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "JMdict import failed");
  process.exitCode = 1;
});
