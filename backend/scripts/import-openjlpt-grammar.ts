import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import "dotenv/config";

type Example = { ja: string; furigana?: string; en: string };
type GrammarEntry = {
  id: string;
  pattern: string;
  romaji: string;
  level: string;
  meaning: string;
  formation: string;
  examples: Example[];
  tags: string[];
  notes: string;
};
type SourceManifest = {
  sourceKey: string;
  name: string;
  sourceUrl: string;
  revision: string;
  sha256: string;
  license: string;
  licenseUrl: string;
  noticeFile: string;
  attribution: string;
  scope: string;
};
type LessonPlan = {
  lessonNumber: number;
  title: string;
  description: string;
  grammarIds: string[];
};
type PracticeItem = {
  questionKey: string;
  grammarId: string;
  lessonNumber: number;
  prompt: string;
  type?: string;
  choices?: string[];
  correctChoice?: string;
  acceptedAnswers?: string[];
  explanation: string;
};

const { Pool } = pg;
const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

const legacyPointIds: Record<string, string> = {
  "～は～です": "wa",
  "～は～じゃないです": "de-wa-arimasen-ja-nai",
  "～ですか": "ka-question",
  "～の～": "no",
  "～も～です": "mo",
  "～を～ます": "o",
  "～に行きます": "ni-destination",
  "～で～ます": "de-place",
  "～と～ます": "to-with",
  "～があります / ～がいます": "ga-aru-ga-iru",
};

function assertDataset(
  entries: GrammarEntry[],
  lessonPlan: LessonPlan[],
  practice: PracticeItem[],
) {
  const entryIds = entries.map((entry) => entry.id);
  const uniqueEntries = new Set(entryIds);
  if (!entries.length || uniqueEntries.size !== entries.length) {
    throw new Error("The source dataset is empty or contains duplicate grammar IDs.");
  }
  for (const entry of entries) {
    if (
      !entry.id || !entry.pattern || !entry.meaning || !entry.formation ||
      entry.level !== "N5" || !Array.isArray(entry.examples) || !entry.examples.length ||
      !Array.isArray(entry.tags) || entry.examples.some((example) => !example.ja || !example.en)
    ) {
      throw new Error(`Invalid OpenJLPT N5 grammar entry: ${entry.id || "(missing id)"}`);
    }
  }

  const plannedIds = lessonPlan.flatMap((lesson) => lesson.grammarIds);
  if (
    new Set(plannedIds).size !== plannedIds.length ||
    plannedIds.length !== entryIds.length ||
    entryIds.some((id) => !plannedIds.includes(id))
  ) {
    throw new Error("The lesson plan must assign every source grammar ID exactly once.");
  }
  const lessonNumbers = new Set(lessonPlan.map((lesson) => lesson.lessonNumber));
  const lessonByGrammarId = new Map(lessonPlan.flatMap((lesson) => lesson.grammarIds.map((id) => [id, lesson.lessonNumber] as const)));
  const questionKeys = new Set<string>();
  const newBatchCountByGrammarId = new Map<string, number>();
  for (const question of practice) {
    const acceptedAnswers = question.acceptedAnswers ?? (question.correctChoice ? [question.correctChoice] : []);
    const questionType = question.type ?? "multiple_choice";
    if (
      !question.questionKey || questionKeys.has(question.questionKey) || !uniqueEntries.has(question.grammarId) ||
      !lessonNumbers.has(question.lessonNumber) || lessonByGrammarId.get(question.grammarId) !== question.lessonNumber ||
      !question.prompt?.trim() || !question.explanation?.trim() ||
      !["multiple_choice", "fill_blank", "translation", "reorder", "correction", "reading"].includes(questionType) ||
      !acceptedAnswers.length || acceptedAnswers.some((answer) => typeof answer !== "string" || !answer.trim()) ||
      questionType === "multiple_choice" &&
        (!question.choices?.length || new Set(question.choices).size !== question.choices.length ||
          question.choices.some((choice) => typeof choice !== "string" || !choice.trim()) ||
          acceptedAnswers.some((answer) => !question.choices?.includes(answer)))
    ) {
      throw new Error(`Invalid or duplicate original practice item: ${question.questionKey}`);
    }
    questionKeys.add(question.questionKey);
    if (question.questionKey.startsWith("workbook-n5-b2-")) {
      newBatchCountByGrammarId.set(question.grammarId, (newBatchCountByGrammarId.get(question.grammarId) ?? 0) + 1);
    }
  }
  if (newBatchCountByGrammarId.size !== 33 || [...newBatchCountByGrammarId.values()].some((count) => count < 3)) {
    throw new Error("Workbook batch 2 must provide at least three questions for each of the 33 uncovered grammar points.");
  }
}

async function main() {
  const [manifestText, datasetText, lessonText, practiceText, workbookText, workbookBatch2Text, alternativesText] = await Promise.all([
    readFile(new URL("../data/openjlpt/source.json", import.meta.url), "utf8"),
    readFile(new URL("../data/openjlpt/n5-grammar.json", import.meta.url), "utf8"),
    readFile(new URL("../data/grammar/n5-lesson-plan.json", import.meta.url), "utf8"),
    readFile(new URL("../data/grammar/n5-practice.json", import.meta.url), "utf8"),
    readFile(new URL("../data/grammar/n5-workbook-batch-1.json", import.meta.url), "utf8"),
    readFile(new URL("../data/grammar/n5-workbook-batch-2.json", import.meta.url), "utf8"),
    readFile(new URL("../data/grammar/n5-answer-alternatives.json", import.meta.url), "utf8"),
  ]);
  const manifest = JSON.parse(manifestText) as SourceManifest;
  const entries = JSON.parse(datasetText) as GrammarEntry[];
  const lessonPlan = JSON.parse(lessonText) as LessonPlan[];
  const sourcePractice = [...JSON.parse(practiceText) as PracticeItem[], ...JSON.parse(workbookText) as PracticeItem[], ...JSON.parse(workbookBatch2Text) as PracticeItem[]];
  const answerAlternatives = JSON.parse(alternativesText) as Record<string, string[]>;
  for (const [questionKey, alternatives] of Object.entries(answerAlternatives)) {
    if (!Array.isArray(alternatives) || alternatives.some((answer) => typeof answer !== "string" || !answer.trim())) {
      throw new Error(`Invalid question-specific answer alternatives for ${questionKey}.`);
    }
  }
  const sourceQuestionKeys = new Set(sourcePractice.map((question) => question.questionKey));
  const unknownAlternativeKeys = Object.keys(answerAlternatives).filter((key) => !sourceQuestionKeys.has(key));
  if (unknownAlternativeKeys.length) throw new Error(`Answer alternatives refer to unknown questions: ${unknownAlternativeKeys.join(", ")}`);
  const practice = sourcePractice.map((question) => {
    const alternatives = answerAlternatives[question.questionKey] ?? [];
    if (alternatives.length && (question.type ?? "multiple_choice") === "multiple_choice") {
      throw new Error(`Question-specific text alternatives cannot be added to multiple-choice item ${question.questionKey}.`);
    }
    return {
      ...question,
      acceptedAnswers: [...new Set([...(question.acceptedAnswers ?? (question.correctChoice ? [question.correctChoice] : [])), ...alternatives])],
    };
  });
  const actualHash = createHash("sha256").update(datasetText, "utf8").digest("hex");
  if (actualHash !== manifest.sha256.toLowerCase()) {
    throw new Error(`Source file checksum does not match source.json (expected ${manifest.sha256}, got ${actualHash}).`);
  }
  if (!/^[0-9a-f]{40}$/i.test(manifest.revision) || manifest.sourceKey !== "openjlpt") {
    throw new Error("The source manifest needs a pinned Git revision and the openjlpt source key.");
  }
  assertDataset(entries, lessonPlan, practice);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO grammar_sources
         (source_key, name, source_url, source_revision, data_sha256, license, license_url, attribution, notice_path, scope)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (source_key) DO UPDATE SET
         name=EXCLUDED.name, source_url=EXCLUDED.source_url, source_revision=EXCLUDED.source_revision,
         data_sha256=EXCLUDED.data_sha256, license=EXCLUDED.license, license_url=EXCLUDED.license_url,
         attribution=EXCLUDED.attribution, notice_path=EXCLUDED.notice_path, scope=EXCLUDED.scope`,
      [manifest.sourceKey, manifest.name, manifest.sourceUrl, manifest.revision, actualHash,
        manifest.license, manifest.licenseUrl, manifest.attribution, manifest.noticeFile, manifest.scope],
    );

    const existingProgress = await client.query(
      `SELECT g.title, gp.status
       FROM grammar_progress gp JOIN grammar g ON g.id=gp.grammar_id
       WHERE g.level='N5' ORDER BY g.id`,
    );
    const existingQuestionProgress = await client.query(
      `SELECT COUNT(*)::int AS rows, COALESCE(SUM(attempts),0)::int AS attempts,
              COALESCE(SUM(correct_attempts),0)::int AS correct_attempts
       FROM grammar_question_progress`,
    );

    await client.query("UPDATE grammar SET source_active=FALSE WHERE source_key=$1 AND level='N5'", [manifest.sourceKey]);

    for (const [legacyTitle, externalId] of Object.entries(legacyPointIds)) {
      const legacy = await client.query(
        `SELECT id, source_key, external_id FROM grammar
         WHERE level='N5' AND title=$1 FOR UPDATE`, [legacyTitle],
      );
      for (const row of legacy.rows) {
        if (row.source_key && (row.source_key !== manifest.sourceKey || row.external_id !== externalId)) {
          continue;
        }
        const collision = await client.query(
          `SELECT id FROM grammar WHERE source_key=$1 AND external_id=$2 AND id<>$3`,
          [manifest.sourceKey, externalId, row.id],
        );
        if (collision.rowCount) {
          throw new Error(`Cannot preserve progress for “${legacyTitle}”: source ID ${externalId} already belongs to another row.`);
        }
        await client.query(
          `UPDATE grammar SET source_key=$1, external_id=$2, source_active=TRUE WHERE id=$3`,
          [manifest.sourceKey, externalId, row.id],
        );
      }
    }

    const grammarRowIds = new Map<string, number>();
    for (const entry of entries) {
      const firstExample = entry.examples[0];
      if (!firstExample) throw new Error(`Grammar entry ${entry.id} has no example.`);
      const result = await client.query<{ id: number }>(
        `INSERT INTO grammar
           (source_key, external_id, source_active, title, explanation, example, meaning, level,
            formation_pattern, example_reading, romaji, examples, tags, source_notes)
         VALUES ($1,$2,TRUE,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13)
         ON CONFLICT (source_key, external_id) DO UPDATE SET
           source_active=TRUE, title=EXCLUDED.title, explanation=EXCLUDED.explanation,
           example=EXCLUDED.example, meaning=EXCLUDED.meaning, level=EXCLUDED.level,
           formation_pattern=EXCLUDED.formation_pattern, example_reading=EXCLUDED.example_reading,
           romaji=EXCLUDED.romaji, examples=EXCLUDED.examples, tags=EXCLUDED.tags,
           source_notes=EXCLUDED.source_notes
         RETURNING id`,
        [manifest.sourceKey, entry.id, entry.pattern, entry.meaning, firstExample.ja, entry.meaning,
          entry.level, entry.formation, firstExample.furigana ?? null, entry.romaji,
          JSON.stringify(entry.examples), JSON.stringify(entry.tags), entry.notes],
      );
      const importedRow = result.rows[0];
      if (!importedRow) throw new Error(`Database did not return a row for ${entry.id}.`);
      grammarRowIds.set(entry.id, importedRow.id);
    }

    const existingLessons = await client.query<{ id: string }>(
      "SELECT id FROM grammar_lessons WHERE level='N5' FOR UPDATE",
    );
    const lessonIds = new Map<number, string>();
    for (const lesson of lessonPlan) {
      const result = await client.query<{ id: string }>(
        `INSERT INTO grammar_lessons (level, lesson_number, title, description)
         VALUES ('N5',$1,$2,$3)
         ON CONFLICT (level, lesson_number) DO UPDATE SET
           title=EXCLUDED.title, description=EXCLUDED.description
         RETURNING id`, [lesson.lessonNumber, lesson.title, lesson.description],
      );
      const importedLesson = result.rows[0];
      if (!importedLesson) throw new Error(`Database did not return lesson ${lesson.lessonNumber}.`);
      lessonIds.set(lesson.lessonNumber, importedLesson.id);
    }

    const n5LessonIds = [...new Set([...existingLessons.rows.map((row) => row.id), ...lessonIds.values()])];
    // Move current question positions out of the unique range before points are
    // reassigned; the final sequence is normalized again below.
    await client.query(
      "UPDATE grammar_practice_questions SET position=100000+id WHERE lesson_id=ANY($1::bigint[])",
      [n5LessonIds],
    );
    await client.query("DELETE FROM grammar_lesson_points WHERE lesson_id=ANY($1::bigint[])", [n5LessonIds]);
    for (const lesson of lessonPlan) {
      const lessonId = lessonIds.get(lesson.lessonNumber);
      if (!lessonId) throw new Error(`Missing database lesson ${lesson.lessonNumber}.`);
      for (const [index, externalId] of lesson.grammarIds.entries()) {
        const grammarId = grammarRowIds.get(externalId);
        if (!grammarId) throw new Error(`No imported grammar row for ${externalId}.`);
        await client.query(
          `INSERT INTO grammar_lesson_points (lesson_id, grammar_id, position)
           VALUES ($1,$2,$3)`, [lessonId, grammarId, index + 1],
        );
      }
    }

    // Keep the app-authored questions and their attempt history, while moving each
    // question with its matched grammar point into the new lesson sequence.
    await client.query(
      `UPDATE grammar_practice_questions q SET lesson_id=lp.lesson_id
       FROM grammar_lesson_points lp
       WHERE q.grammar_id=lp.grammar_id AND lp.lesson_id=ANY($1::bigint[])`, [n5LessonIds],
    );
    await client.query(
      `WITH ranked AS (
         SELECT id, ROW_NUMBER() OVER (PARTITION BY lesson_id ORDER BY id)::int AS position
         FROM grammar_practice_questions WHERE lesson_id=ANY($1::bigint[])
       )
       UPDATE grammar_practice_questions q SET position=ranked.position
       FROM ranked WHERE ranked.id=q.id`, [n5LessonIds],
    );
    for (const question of practice) {
      const lessonId = lessonIds.get(question.lessonNumber);
      const grammarId = grammarRowIds.get(question.grammarId);
      if (!lessonId || !grammarId) throw new Error(`Missing lesson/grammar mapping for ${question.questionKey}.`);
      await client.query(
        `INSERT INTO grammar_practice_questions
           (question_key, lesson_id, grammar_id, prompt, choices, correct_choice, explanation, position,
            question_type, accepted_answers)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,
           (SELECT COALESCE(MAX(position),0)+1 FROM grammar_practice_questions WHERE lesson_id=$2), $8, $9::jsonb)
         ON CONFLICT (question_key) DO UPDATE SET
           lesson_id=EXCLUDED.lesson_id, grammar_id=EXCLUDED.grammar_id, prompt=EXCLUDED.prompt,
           choices=EXCLUDED.choices, correct_choice=EXCLUDED.correct_choice, explanation=EXCLUDED.explanation,
           question_type=EXCLUDED.question_type, accepted_answers=EXCLUDED.accepted_answers`,
        [question.questionKey, lessonId, grammarId, question.prompt,
          JSON.stringify(question.choices ?? []), question.correctChoice ?? null, question.explanation,
          question.type ?? "multiple_choice", JSON.stringify(question.acceptedAnswers ?? [question.correctChoice])],
      );
      const questionRow = await client.query<{ id: string }>(
        "SELECT id FROM grammar_practice_questions WHERE question_key=$1", [question.questionKey],
      );
      const questionId = questionRow.rows[0]?.id;
      if (!questionId) throw new Error(`No imported question row for ${question.questionKey}.`);
      await client.query(
        `INSERT INTO grammar_practice_question_points (question_id, grammar_id) VALUES ($1,$2)
         ON CONFLICT DO NOTHING`, [questionId, grammarId],
      );
    }

    await client.query(
      `UPDATE grammar_sources SET last_imported_at=NOW(), data_sha256=$2, source_revision=$3 WHERE source_key=$1`,
      [manifest.sourceKey, actualHash, manifest.revision],
    );

    const importedCount = await client.query(
      `SELECT COUNT(*)::int AS count FROM grammar WHERE source_key=$1 AND level='N5' AND source_active=TRUE`,
      [manifest.sourceKey],
    );
    if (importedCount.rows[0].count !== entries.length) {
      throw new Error(`Expected ${entries.length} active OpenJLPT rows, found ${importedCount.rows[0].count}.`);
    }
    const questionCounts = await client.query(
      `SELECT l.lesson_number, COUNT(q.id)::int AS questions
       FROM grammar_lessons l LEFT JOIN grammar_practice_questions q ON q.lesson_id=l.id
       WHERE l.level='N5' AND l.lesson_number=ANY($1::int[])
       GROUP BY l.lesson_number ORDER BY l.lesson_number`, [[...lessonIds.keys()]],
    );
    if (questionCounts.rows.some((row) => row.questions < 1)) {
      throw new Error("Every N5 lesson must have at least one practice question.");
    }
    const finalQuestionProgress = await client.query(
      `SELECT COUNT(*)::int AS rows, COALESCE(SUM(attempts),0)::int AS attempts,
              COALESCE(SUM(correct_attempts),0)::int AS correct_attempts
       FROM grammar_question_progress`,
    );
    const progressUnchanged = JSON.stringify(existingQuestionProgress.rows[0]) === JSON.stringify(finalQuestionProgress.rows[0]);
    if (!progressUnchanged) throw new Error("The import unexpectedly changed recorded practice attempts.");

    await client.query("COMMIT");
    console.log(JSON.stringify({
      source: manifest.sourceKey,
      revision: manifest.revision,
      importedEntries: importedCount.rows[0].count,
      lessons: lessonPlan.length,
      appAuthoredPracticeQuestions: practice.length,
      practiceCountsByLesson: questionCounts.rows,
      preservedGrammarProgress: existingProgress.rows,
      preservedQuestionProgress: finalQuestionProgress.rows[0],
      checksum: actualHash,
    }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("OpenJLPT grammar import failed:", error);
  process.exitCode = 1;
});
