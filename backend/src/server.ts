import express from "express";
import cors from "cors";
import pg from "pg";
import { createEmptyCard, fsrs, Rating, type Card } from "ts-fsrs";
import "dotenv/config";

const scheduler = fsrs();

const ratingMap = {
  Again: Rating.Again,
  Hard: Rating.Hard,
  Good: Rating.Good,
  "Very good": Rating.Easy,
} as const;

type ReviewRating = keyof typeof ratingMap;
function restoreCard(saved: Card): Card {
  return {
    ...saved,
    due: new Date(saved.due),
    ...(saved.last_review ? { last_review: new Date(saved.last_review) } : {}),
  };
}

const { Pool } = pg;

const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT ?? 5432),
  database: process.env.DB_NAME,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

async function startServer() {
  try {
    await pool.query("SELECT 1");
    console.log("Database connected successfully.");

    app.listen(PORT, () => {
      console.log(`Server listening on port ${PORT}`);
    });
  } catch (error) {
    console.error("Database connection failed. Server not started.", error);
    process.exitCode = 1;
    await pool.end();
  }
}

startServer();

const app = express();

const allowedOrigins = (
  process.env.CORS_ORIGINS ?? "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow requests without an Origin header, such as server-to-server calls.
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error("Origin not allowed by CORS"));
      }
    },
  }),
);

app.use(express.json());
const DEFAULT_DAILY_NEW_WORD_LIMIT = 10;

const PORT = Number(process.env.PORT) || 5000;

// GET /api/vocabulary
app.get("/", (req, res) => {
  res.send("Backend is running!");
});

app.get("/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    return res.status(200).json({
      status: "ok",
      database: "connected",
    });
  } catch (error) {
    console.error("Health check failed:", error);
    return res.status(503).json({
      status: "error",
      database: "unavailable",
    });
  }
});


app.get("/api/vocabulary", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";

    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({
        error: "Invalid level. Use N5, N4, or N3.",
      });
    }

    const result = await pool.query(
      "SELECT * FROM vocabulary WHERE level = $1",
      [level],
    );

    return res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch vocabulary:", error);
    return res.status(500).json({
      error: "Failed to fetch vocabulary",
    });
  }
});

const dictionaryProjection = `
  SELECT e.id, e.external_id AS "externalId", e.source_version AS "sourceVersion",
         e.entry_information AS "entryInformation", e.loan_sources AS "loanSources", e.inflections,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object('text', k.text, 'information', k.information, 'priorities', k.priorities) ORDER BY k.ordinal)
           FROM dictionary_spellings k WHERE k.entry_id = e.id
         ), '[]'::jsonb) AS spellings,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object('text', r.text, 'noKanji', r.no_kanji, 'restrictions', r.restrictions, 'information', r.information, 'priorities', r.priorities, 'pitchAccents', r.pitch_accents) ORDER BY r.ordinal)
           FROM dictionary_readings r WHERE r.entry_id = e.id
         ), '[]'::jsonb) AS readings,
         COALESCE((
           SELECT jsonb_agg(
             jsonb_build_object(
               'ordinal', s.ordinal,
               'spellingRestrictions', s.spelling_restrictions,
               'readingRestrictions', s.reading_restrictions,
               'partsOfSpeech', s.parts_of_speech,
               'fields', s.fields,
               'miscellaneous', s.miscellaneous,
               'information', s.information,
               'dialects', s.dialects,
               'loanSources', s.loan_sources,
               'crossReferences', s.cross_references,
               'antonyms', s.antonyms,
               'glosses', COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('language', g.language, 'text', g.text, 'gender', g.gender, 'type', g.gloss_type) ORDER BY g.ordinal)
                 FROM dictionary_glosses g WHERE g.sense_id = s.id
               ), '[]'::jsonb)
             ) ORDER BY s.ordinal
           ) FROM dictionary_senses s WHERE s.entry_id = e.id
         ), '[]'::jsonb) AS senses
  FROM dictionary_entries e`;

function dictionarySearchPattern(query: string) {
  return `${query.replace(/[!%_]/g, "!$&")}%`;
}

function dictionaryUnavailable(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code: string }).code === "42P01");
}

app.get("/api/dictionary/search", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const sourceKey = typeof req.query.source === "string" ? req.query.source : "jmdict_en";
  const rawLimit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const rawOffset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!/^[a-z0-9][a-z0-9_-]{1,80}$/.test(sourceKey)) return res.status(400).json({ error: "Invalid dictionary source key." });
  if (!query || query.length > 100) {
    return res.status(400).json({ error: "Search query must contain 1 to 100 characters." });
  }
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50 || !Number.isInteger(rawOffset) || rawOffset < 0 || rawOffset > 10000) {
    return res.status(400).json({ error: "Use a limit from 1 to 50 and an offset from 0 to 10000." });
  }

  try {
    const sourceResult = await pool.query(
      `SELECT id, name, source_url AS "sourceUrl", licence, licence_url AS "licenceUrl", attribution, last_imported_at AS "lastImportedAt", last_source_version AS "lastSourceVersion"
       FROM dictionary_sources WHERE source_key = $1`,
      [sourceKey],
    );
    if (!sourceResult.rows.length) {
      return res.json({ items: [], source: null, limit: rawLimit, offset: rawOffset, hasMore: false });
    }
    const source = sourceResult.rows[0];
    const pattern = dictionarySearchPattern(query);
    const matches = await pool.query<{ id: string }>(
      `SELECT e.id,
          CASE WHEN EXISTS (SELECT 1 FROM dictionary_spellings k WHERE k.entry_id=e.id AND lower(k.text)=lower($2))
                 OR EXISTS (SELECT 1 FROM dictionary_readings r WHERE r.entry_id=e.id AND lower(r.text)=lower($2)) THEN 0 ELSE 1 END AS match_rank,
          CASE WHEN EXISTS (SELECT 1 FROM dictionary_spellings k WHERE k.entry_id=e.id AND k.priorities && ARRAY['news1','ichi1','spec1','gai1'])
                 OR EXISTS (SELECT 1 FROM dictionary_readings r WHERE r.entry_id=e.id AND r.priorities && ARRAY['news1','ichi1','spec1','gai1']) THEN 0 ELSE 1 END AS frequency_rank
       FROM dictionary_entries e
       WHERE e.source_id = $1 AND (
         EXISTS (SELECT 1 FROM dictionary_spellings k WHERE k.entry_id=e.id AND lower(k.text) LIKE lower($3) ESCAPE '!')
         OR EXISTS (SELECT 1 FROM dictionary_readings r WHERE r.entry_id=e.id AND lower(r.text) LIKE lower($3) ESCAPE '!')
         OR EXISTS (SELECT 1 FROM dictionary_glosses g JOIN dictionary_senses s ON s.id=g.sense_id WHERE s.entry_id=e.id AND lower(g.text) LIKE lower($3) ESCAPE '!')
       )
       ORDER BY match_rank, frequency_rank, e.external_id
       LIMIT $4 OFFSET $5`,
      [source.id, query, pattern, rawLimit + 1, rawOffset],
    );
    const hasMore = matches.rows.length > rawLimit;
    const ids = matches.rows.slice(0, rawLimit).map((row) => row.id);
    if (!ids.length) return res.json({ items: [], source, limit: rawLimit, offset: rawOffset, hasMore });
    const entries = await pool.query(`${dictionaryProjection} WHERE e.id = ANY($1::bigint[])`, [ids]);
    const byId = new Map(entries.rows.map((entry) => [String(entry.id), entry]));
    return res.json({ items: ids.map((id) => byId.get(String(id))).filter(Boolean), source, limit: rawLimit, offset: rawOffset, hasMore });
  } catch (error) {
    if (dictionaryUnavailable(error)) {
      return res.status(503).json({ error: "JMdict is not imported yet. Follow the import instructions in backend/README-JMDICT.md." });
    }
    console.error("JMdict search failed:", error);
    return res.status(500).json({ error: "Dictionary search failed." });
  }
});

app.get("/api/dictionary/entry/:externalId", async (req, res) => {
  const { externalId } = req.params;
  const sourceKey = typeof req.query.source === "string" ? req.query.source : "jmdict_en";
  if (!/^[a-z0-9][a-z0-9_-]{1,80}$/.test(sourceKey)) return res.status(400).json({ error: "Invalid dictionary source key." });
  if (!/^\d{1,12}$/.test(externalId)) return res.status(400).json({ error: "JMdict entry sequence must be numeric." });
  try {
    const result = await pool.query(
      `${dictionaryProjection}
       JOIN dictionary_sources source ON source.id = e.source_id
       WHERE source.source_key = $1 AND e.external_id = $2
       LIMIT 1`,
      [sourceKey, externalId],
    );
    if (!result.rows.length) return res.status(404).json({ error: "JMdict entry not found." });
    return res.json(result.rows[0]);
  } catch (error) {
    if (dictionaryUnavailable(error)) return res.status(503).json({ error: "JMdict is not imported yet." });
    console.error("JMdict entry lookup failed:", error);
    return res.status(500).json({ error: "Dictionary lookup failed." });
  }
});

app.get("/api/vocabulary/study", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";

    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({
        error: "Invalid level. Use N5, N4, or N3.",
      });
    }

    const dailyLimit = Math.min(50, Math.max(0, Number(req.query.limit ?? DEFAULT_DAILY_NEW_WORD_LIMIT)));
    if (!Number.isInteger(dailyLimit)) return res.status(400).json({ error: "Invalid daily limit" });
    const [progressResult, dueResult] = await Promise.all([
      pool.query(
        `SELECT CURRENT_DATE AS "studyDate",
                COUNT(*) FILTER (
                  WHERE first_studied_date = CURRENT_DATE
                )::int AS "newWordsStudiedToday"
         FROM reviews`,
      ),
      pool.query(
        `SELECT vocabulary.*, reviews.fsrs_card,
                reviews.nextReviewDate
         FROM vocabulary
         JOIN reviews ON vocabulary.id = reviews.vocabularyId
         WHERE vocabulary.level = $1
           AND reviews.fsrs_card IS NOT NULL
           AND (reviews.fsrs_card->>'due')::timestamptz <= NOW()
         ORDER BY reviews.nextReviewDate ASC`,
        [level],
      ),
    ]);

    const { studyDate, newWordsStudiedToday } = progressResult.rows[0];

    const newWordsRemaining = Math.max(
      0,
      dailyLimit - newWordsStudiedToday,
    );

    const newResult = await pool.query(
      `SELECT vocabulary.*
       FROM vocabulary
       LEFT JOIN reviews ON vocabulary.id = reviews.vocabularyId
       WHERE vocabulary.level = $1
         AND reviews.vocabularyId IS NULL
       ORDER BY vocabulary.id
       LIMIT $2`,
      [level, newWordsRemaining],
    );

    return res.json({
      dueCards: dueResult.rows,
      newCards: newResult.rows,
      dailyProgress: {
        studyDate,
        dailyNewWordLimit: dailyLimit,
        newWordsStudiedToday,
        newWordsRemaining,
      },
    });
  } catch (error) {
    console.error("Failed to build vocabulary study session:", error);
    return res.status(500).json({
      error: "Failed to load vocabulary study session",
    });
  }
});

app.post("/api/reviews", async (req, res) => {
  const { vocabularyId, rating } = req.body;
  const dailyLimit = Math.min(50, Math.max(0, Number(req.body.dailyNewWordLimit ?? DEFAULT_DAILY_NEW_WORD_LIMIT)));

  if (
    !Number.isInteger(vocabularyId) ||
    vocabularyId <= 0 ||
    !Number.isInteger(dailyLimit) ||
    typeof rating !== "string" ||
    !Object.hasOwn(ratingMap, rating)
  ) {
    return res.status(400).json({
      error: "Invalid vocabularyId or rating",
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    // Serialize first-time ratings so concurrent sessions cannot exceed the limit.
    await client.query("SELECT pg_advisory_xact_lock($1)", [20351010]);

    const existing = await client.query(
      `SELECT fsrs_card
       FROM reviews
       WHERE vocabularyId = $1
       FOR UPDATE`,
      [vocabularyId],
    );

    if (existing.rows.length === 0) {
      const studiedToday = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM reviews
         WHERE first_studied_date = CURRENT_DATE`,
      );

      if (studiedToday.rows[0].count >= dailyLimit) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "Daily new-word limit reached",
          dailyNewWordLimit: dailyLimit,
        });
      }
    }

    const now = new Date();

    const card: Card =
      existing.rows.length > 0 && existing.rows[0].fsrs_card
        ? restoreCard(existing.rows[0].fsrs_card)
        : createEmptyCard(now);

    const result = scheduler.next(card, now, ratingMap[rating as ReviewRating]);

    const nextCard = result.card;

    const saved = await client.query(
      `INSERT INTO reviews
         (vocabularyId, fsrs_card, nextReviewDate, first_studied_date)
       VALUES ($1, $2, $3, CURRENT_DATE)
       ON CONFLICT (vocabularyId)
       DO UPDATE SET
         fsrs_card = EXCLUDED.fsrs_card,
         nextReviewDate = EXCLUDED.nextReviewDate
       RETURNING *`,
      [
        vocabularyId,
        JSON.stringify(nextCard),
        nextCard.due.toISOString().slice(0, 10),
      ],
    );

    const dailyProgress = await client.query(
      `SELECT CURRENT_DATE AS "studyDate",
              $1::int AS "dailyNewWordLimit",
              COUNT(*) FILTER (WHERE first_studied_date = CURRENT_DATE)::int
                AS "newWordsStudiedToday"
       FROM reviews`,
      [dailyLimit],
    );
    const progress = dailyProgress.rows[0];
    await client.query("COMMIT");

    return res.json({
      review: saved.rows[0],
      card: nextCard,
      log: result.log,
      dailyProgress: {
        ...progress,
        newWordsRemaining: Math.max(
          0,
          dailyLimit - progress.newWordsStudiedToday,
        ),
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Review scheduling failed:", error);

    return res.status(500).json({
      error: "Failed to schedule review",
    });
  } finally {
    client.release();
  }
});

app.get("/api/reviews", async (req, res) => {
  const result = await pool.query("SELECT * FROM reviews");
  res.json(result.rows);
});

app.get("/api/reviews/due", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";

    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({
        error: "Invalid level. Use N5, N4, or N3.",
      });
    }

    const result = await pool.query(
      `SELECT vocabulary.*, reviews.fsrs_card,
              reviews.nextReviewDate
       FROM vocabulary
       JOIN reviews
         ON vocabulary.id = reviews.vocabularyId
       WHERE vocabulary.level = $1
         AND reviews.fsrs_card IS NOT NULL
         AND (reviews.fsrs_card->>'due')::timestamptz <= NOW()
       ORDER BY reviews.nextReviewDate ASC`,
      [level],
    );

    return res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch due reviews:", error);
    return res.status(500).json({
      error: "Failed to fetch due reviews",
    });
  }
});

app.get("/api/grammar", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";

    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({
        error: "Invalid level. Use N5, N4, or N3.",
      });
    }

    const result = await pool.query(
      `SELECT
        g.id,
        g.title,
        g.explanation,
        g.example,
        g.meaning,
        g.level,
        g.formation_pattern AS "formationPattern",
        g.example_reading AS "exampleReading",
        g.romaji,
        g.examples,
        g.tags,
        g.source_notes AS notes,
        g.source_key AS "sourceKey",
        g.external_id AS "externalId",
        COALESCE(p.status, 'Not started') AS status
       FROM grammar g
       LEFT JOIN grammar_progress p
         ON g.id = p.grammar_id
       WHERE g.level = $1 AND g.source_active = TRUE
       ORDER BY g.id`,
      [level],
    );

    return res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch grammar:", error);
    return res.status(500).json({
      error: "Failed to fetch grammar",
    });
  }
});

// Lesson endpoints deliberately keep answer keys on the server until a learner submits an answer.
app.get("/api/grammar/lessons", async (req, res) => {
  const level = req.query.level ?? "N5";
  if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
    return res.status(400).json({ error: "Invalid level. Use N5, N4, or N3." });
  }

  try {
    const lessons = await pool.query(
      `SELECT l.id, l.level, l.lesson_number AS "lessonNumber", l.title, l.description,
              COUNT(DISTINCT q.id)::int AS "questionCount",
              COUNT(DISTINCT q.id) FILTER (WHERE qp.correct_streak >= 2)::int AS "masteredQuestionCount",
              COALESCE(bool_and(qp.correct_streak >= 2) FILTER (WHERE q.id IS NOT NULL), false) AS "isComplete"
       FROM grammar_lessons l
       LEFT JOIN grammar_practice_questions q ON q.lesson_id = l.id
         AND EXISTS (SELECT 1 FROM grammar g WHERE g.id=q.grammar_id AND g.source_active=TRUE)
       LEFT JOIN grammar_question_progress qp ON qp.question_id = q.id
       WHERE l.level = $1
       GROUP BY l.id
       ORDER BY l.lesson_number`,
      [level],
    );
    const points = await pool.query(
      `SELECT lp.lesson_id AS "lessonId", g.id, g.title, g.explanation, g.formation_pattern AS "formationPattern",
              g.example, g.example_reading AS "exampleReading", g.meaning, g.romaji, g.examples, g.tags,
              g.source_notes AS notes, g.source_key AS "sourceKey", g.external_id AS "externalId",
              COALESCE(gp.status, 'Not started') AS status,
              COUNT(DISTINCT q.id)::int AS "questionCount",
              COUNT(DISTINCT q.id) FILTER (WHERE qp.correct_streak >= 2)::int AS "masteredQuestionCount"
       FROM grammar_lesson_points lp
       JOIN grammar_lessons l ON l.id = lp.lesson_id
       JOIN grammar g ON g.id = lp.grammar_id
       LEFT JOIN grammar_progress gp ON gp.grammar_id = g.id
       LEFT JOIN grammar_practice_question_points qlink ON qlink.grammar_id = g.id
       LEFT JOIN grammar_practice_questions q ON q.id = qlink.question_id AND q.lesson_id = l.id
       LEFT JOIN grammar_question_progress qp ON qp.question_id = q.id
       WHERE l.level = $1 AND g.source_active = TRUE
       GROUP BY lp.lesson_id, lp.position, g.id, gp.status
       ORDER BY lp.lesson_id, lp.position`,
      [level],
    );
    return res.json(lessons.rows.map((lesson) => ({
      ...lesson,
      points: points.rows.filter((point) => point.lessonId === lesson.id),
    })));
  } catch (error) {
    console.error("Failed to fetch grammar lessons:", error);
    return res.status(500).json({ error: "Failed to fetch grammar lessons" });
  }
});

app.get("/api/grammar/lessons/:id", async (req, res) => {
  const lessonId = Number(req.params.id);
  if (!Number.isInteger(lessonId) || lessonId <= 0) {
    return res.status(400).json({ error: "Invalid lesson id" });
  }
  try {
    const lessonResult = await pool.query(
      `SELECT id, level, lesson_number AS "lessonNumber", title, description
       FROM grammar_lessons WHERE id = $1`,
      [lessonId],
    );
    if (!lessonResult.rowCount) return res.status(404).json({ error: "Lesson not found" });

    const [points, questions] = await Promise.all([
      pool.query(
        `SELECT g.id, g.title, g.explanation, g.formation_pattern AS "formationPattern",
                g.example, g.example_reading AS "exampleReading", g.meaning, g.romaji, g.examples, g.tags,
                g.source_notes AS notes, g.source_key AS "sourceKey", g.external_id AS "externalId",
                COALESCE(gp.status, 'Not started') AS status
         FROM grammar_lesson_points lp JOIN grammar g ON g.id = lp.grammar_id
         LEFT JOIN grammar_progress gp ON gp.grammar_id = g.id
         WHERE lp.lesson_id = $1 AND g.source_active=TRUE ORDER BY lp.position`, [lessonId]),
      pool.query(
        `SELECT q.id, q.grammar_id AS "grammarId", q.prompt, q.choices,
                q.question_type AS "questionType",
                q.explanation, q.position, COALESCE(qp.attempts, 0)::int AS attempts,
                COALESCE(qp.correct_streak, 0)::int AS "correctStreak"
         FROM grammar_practice_questions q
         JOIN grammar g ON g.id=q.grammar_id AND g.source_active=TRUE
         LEFT JOIN grammar_question_progress qp ON qp.question_id = q.id
         WHERE q.lesson_id = $1 ORDER BY q.position`, [lessonId]),
    ]);
    return res.json({ ...lessonResult.rows[0], points: points.rows, questions: questions.rows });
  } catch (error) {
    console.error("Failed to fetch grammar lesson:", error);
    return res.status(500).json({ error: "Failed to fetch grammar lesson" });
  }
});

app.get("/api/grammar/practice", async (req, res) => {
  const level = req.query.level ?? "N5";
  const lessonId = req.query.lessonId;
  const grammarId = req.query.grammarId;
  if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
    return res.status(400).json({ error: "Invalid level. Use N5, N4, or N3." });
  }
  const parsedLessonId = lessonId === undefined ? null : Number(lessonId);
  const parsedGrammarId = grammarId === undefined ? null : Number(grammarId);
  if (parsedLessonId !== null && (!Number.isInteger(parsedLessonId) || parsedLessonId <= 0) ||
      parsedGrammarId !== null && (!Number.isInteger(parsedGrammarId) || parsedGrammarId <= 0)) {
    return res.status(400).json({ error: "Invalid lesson or grammar point id." });
  }
  try {
    const result = await pool.query(
      `SELECT q.id, q.lesson_id AS "lessonId", q.grammar_id AS "grammarId", q.prompt,
              q.question_type AS "questionType", q.choices, l.level,
              COALESCE(qp.attempts,0)::int AS attempts,
              COALESCE(qp.correct_attempts,0)::int AS "correctAttempts",
              COALESCE(qp.correct_streak,0)::int AS "correctStreak"
       FROM grammar_practice_questions q
       JOIN grammar_lessons l ON l.id=q.lesson_id
       JOIN grammar g ON g.id=q.grammar_id AND g.source_active=TRUE
       LEFT JOIN grammar_question_progress qp ON qp.question_id=q.id
       WHERE l.level=$1
         AND ($2::bigint IS NULL OR q.lesson_id=$2)
         AND ($3::integer IS NULL OR EXISTS (
           SELECT 1 FROM grammar_practice_question_points qpnt
           WHERE qpnt.question_id=q.id AND qpnt.grammar_id=$3
         ))
       ORDER BY l.lesson_number, q.position`,
      [level, parsedLessonId, parsedGrammarId],
    );
    return res.json({ mode: parsedGrammarId ? "point" : parsedLessonId ? "lesson" : "mixed", questions: result.rows });
  } catch (error) {
    console.error("Failed to load grammar workbook:", error);
    return res.status(500).json({ error: "Failed to load grammar workbook" });
  }
});

app.post("/api/grammar/practice/:questionId/answer", async (req, res) => {
  const questionId = Number(req.params.questionId);
  const body = req.body as { choice?: unknown; answer?: unknown };
  const submitted = typeof body.choice === "string" ? body.choice : body.answer;
  if (!Number.isInteger(questionId) || questionId <= 0 ||
      !(typeof submitted === "string" || Array.isArray(submitted) && submitted.every((part) => typeof part === "string"))) {
    return res.status(400).json({ error: "Invalid question or answer" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const question = await client.query(
      `SELECT q.id, q.lesson_id, q.grammar_id, q.choices, q.correct_choice,
              q.question_type, q.accepted_answers, q.explanation
       FROM grammar_practice_questions q
       JOIN grammar g ON g.id=q.grammar_id AND g.source_active=TRUE
       WHERE q.id = $1 FOR UPDATE OF q`, [questionId]);
    if (!question.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Practice question not found" });
    }
    const item = question.rows[0];
    if (item.question_type === "multiple_choice" &&
        (typeof submitted !== "string" || !Array.isArray(item.choices) || !item.choices.includes(submitted))) {
      await client.query("ROLLBACK");
      return res.status(400).json({ error: "Choose one of the listed answers" });
    }
    const normalizeAnswer = (value: string) => value.normalize("NFC").trim();
    const submittedValue = Array.isArray(submitted) ? submitted.join(" ") : submitted;
    const accepted = Array.isArray(item.accepted_answers) ? item.accepted_answers as string[] : [item.correct_choice];
    const correct = accepted.some((candidate) => normalizeAnswer(candidate) === normalizeAnswer(submittedValue));
    const progress = await client.query(
      `INSERT INTO grammar_question_progress (question_id, attempts, correct_attempts, correct_streak, last_answered_at)
       VALUES ($1, 1, $2, $2, NOW())
       ON CONFLICT (question_id) DO UPDATE SET
         attempts = grammar_question_progress.attempts + 1,
         correct_attempts = grammar_question_progress.correct_attempts + $2,
         correct_streak = CASE WHEN $2 = 1 THEN grammar_question_progress.correct_streak + 1 ELSE 0 END,
         last_answered_at = NOW()
       RETURNING attempts::int, correct_attempts::int AS "correctAttempts", correct_streak::int AS "correctStreak"`,
      [questionId, correct ? 1 : 0],
    );

    // Point mastery requires two consecutive correct answers for each of its exercises.
    const pointMastery = await client.query(
      `SELECT link.grammar_id AS id, COUNT(*) > 0 AND bool_and(qp.correct_streak >= 2) AS mastered
       FROM grammar_practice_question_points link
       JOIN grammar_practice_questions q ON q.id=link.question_id
       JOIN grammar g ON g.id=link.grammar_id AND g.source_active=TRUE
       LEFT JOIN grammar_question_progress qp ON qp.question_id = q.id
       WHERE link.question_id=$1 GROUP BY link.grammar_id`, [questionId]);
    for (const point of pointMastery.rows) {
      await client.query(
        `INSERT INTO grammar_progress (grammar_id, status) VALUES ($1, $2)
         ON CONFLICT (grammar_id) DO UPDATE SET status = CASE
           WHEN $2 = 'Learned' THEN 'Learned'
           WHEN grammar_progress.status = 'Learned' THEN 'Learned'
           ELSE 'In progress' END`, [point.id, point.mastered ? "Learned" : "In progress"]);
    }
    const lessonProgress = await client.query(
      `SELECT COUNT(*)::int AS "questionCount",
              COUNT(*) FILTER (WHERE qp.correct_streak >= 2)::int AS "masteredQuestionCount",
              COUNT(*) > 0 AND bool_and(qp.correct_streak >= 2) AS "isComplete"
       FROM grammar_practice_questions q
       JOIN grammar g ON g.id=q.grammar_id AND g.source_active=TRUE
       LEFT JOIN grammar_question_progress qp ON qp.question_id = q.id
       WHERE q.lesson_id = $1`, [item.lesson_id]);
    await client.query("COMMIT");
    return res.json({
      correct,
      correctAnswer: accepted[0] ?? item.correct_choice,
      explanation: item.explanation,
      questionProgress: progress.rows[0],
      lessonProgress: lessonProgress.rows[0],
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Failed to record grammar answer:", error);
    return res.status(500).json({ error: "Failed to record answer" });
  } finally {
    client.release();
  }
});

const grammarStatuses = ["Not started", "In progress", "Learned"] as const;

app.post("/api/grammar/:id/status", async (req, res) => {
  const grammarId = Number(req.params.id);
  const { status } = req.body as { status?: unknown };

  if (
    !Number.isInteger(grammarId) ||
    grammarId <= 0 ||
    typeof status !== "string" ||
    !grammarStatuses.includes(status as (typeof grammarStatuses)[number])
  ) {
    return res.status(400).json({ error: "Invalid grammar id or status" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO grammar_progress (grammar_id, status)
       SELECT id, $2
       FROM grammar
       WHERE id = $1 AND source_active=TRUE
       ON CONFLICT (grammar_id)
       DO UPDATE SET status = EXCLUDED.status
       RETURNING grammar_id AS id, status`,
      [grammarId, status],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Grammar point not found" });
    }

    return res.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to update grammar progress:", error);
    return res.status(500).json({ error: "Failed to update grammar progress" });
  }
});

app.patch("/api/grammar/:id/progress", async (req, res) => {
  const grammarId = Number(req.params.id);
  const { status } = req.body;

  const validStatuses = ["Not started", "Learning", "Learned"];

  if (
    !Number.isInteger(grammarId) ||
    grammarId <= 0 ||
    !validStatuses.includes(status)
  ) {
    return res.status(400).json({ error: "Invalid grammar ID or status" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO grammar_progress (grammar_id, status)
       SELECT id, $2
       FROM grammar
       WHERE id = $1 AND source_active=TRUE
       ON CONFLICT (grammar_id)
       DO UPDATE SET status = EXCLUDED.status
       RETURNING grammar_id, status`,
      [grammarId, status],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Grammar point not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to update grammar progress:", error);
    res.status(500).json({ error: "Failed to update progress" });
  }
});

app.get("/api/kanji", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";

    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({
        error: "Invalid level. Use N5, N4, or N3.",
      });
    }

    const result = await pool.query(
      `SELECT
        k.id,
        k.character,
        k.meaning,
        k.onyomi,
        k.kunyomi,
        k.example,
        k.example_meaning,
        k.level,
        COALESCE(p.status, 'Not started') AS status
       FROM kanji k
       LEFT JOIN kanji_progress p
         ON k.id = p.kanji_id
       WHERE k.level = $1
       ORDER BY k.id`,
      [level],
    );

    return res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch kanji:", error);
    return res.status(500).json({
      error: "Failed to fetch kanji",
    });
  }
});

// Kanji use the same FSRS card format as vocabulary, with a separate review table.
app.get("/api/kanji/study", async (req, res) => {
  try {
    const level = req.query.level ?? "N5";
    const dailyLimit = Math.min(50, Math.max(0, Number(req.query.limit ?? 5)));
    if (typeof level !== "string" || !["N5", "N4", "N3"].includes(level) || !Number.isInteger(dailyLimit)) {
      return res.status(400).json({ error: "Invalid level or daily limit" });
    }
    const [progress, due, fresh] = await Promise.all([
      pool.query(`SELECT COUNT(*) FILTER (WHERE first_studied_date = CURRENT_DATE)::int AS studied FROM kanji_reviews`),
      pool.query(`SELECT k.*, r.fsrs_card, r.nextReviewDate FROM kanji k JOIN kanji_reviews r ON k.id = r.kanji_id WHERE k.level=$1 AND (r.fsrs_card->>'due')::timestamptz <= NOW() ORDER BY r.nextReviewDate`, [level]),
      pool.query(`SELECT k.* FROM kanji k LEFT JOIN kanji_reviews r ON k.id=r.kanji_id LEFT JOIN kanji_progress p ON k.id=p.kanji_id WHERE k.level=$1 AND r.kanji_id IS NULL AND COALESCE(p.status, 'Not started') <> 'Learned' ORDER BY k.id`, [level]),
    ]);
    const studied = progress.rows[0].studied;
    return res.json({ dueCards: due.rows, newCards: fresh.rows.slice(0, Math.max(0, dailyLimit - studied)), dailyProgress: { dailyNewKanjiLimit: dailyLimit, newKanjiStudiedToday: studied, newKanjiRemaining: Math.max(0, dailyLimit - studied) } });
  } catch (error) {
    console.error("Failed to build kanji study session:", error);
    return res.status(500).json({ error: "Failed to load kanji study session" });
  }
});

app.post("/api/kanji/reviews", async (req, res) => {
  const { kanjiId, rating } = req.body;
  const dailyLimit = Math.min(50, Math.max(0, Number(req.body.dailyNewKanjiLimit ?? 5)));
  if (!Number.isInteger(kanjiId) || kanjiId <= 0 || !Number.isInteger(dailyLimit) || typeof rating !== "string" || !Object.hasOwn(ratingMap, rating)) return res.status(400).json({ error: "Invalid kanjiId, rating, or daily limit" });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [20351011]);
    const existing = await client.query("SELECT fsrs_card FROM kanji_reviews WHERE kanji_id=$1 FOR UPDATE", [kanjiId]);
    if (!existing.rows.length) {
      const count = await client.query("SELECT COUNT(*)::int AS count FROM kanji_reviews WHERE first_studied_date=CURRENT_DATE");
      if (count.rows[0].count >= dailyLimit) { await client.query("ROLLBACK"); return res.status(409).json({ error: "Daily new-kanji limit reached" }); }
    }
    const now = new Date();
    const card = existing.rows[0]?.fsrs_card ? restoreCard(existing.rows[0].fsrs_card) : createEmptyCard(now);
    const result = scheduler.next(card, now, ratingMap[rating as ReviewRating]);
    await client.query(`INSERT INTO kanji_reviews (kanji_id, fsrs_card, nextReviewDate, first_studied_date) VALUES ($1,$2,$3,CURRENT_DATE) ON CONFLICT (kanji_id) DO UPDATE SET fsrs_card=EXCLUDED.fsrs_card, nextReviewDate=EXCLUDED.nextReviewDate`, [kanjiId, JSON.stringify(result.card), result.card.due.toISOString().slice(0,10)]);
    const counts = await client.query("SELECT COUNT(*) FILTER (WHERE first_studied_date=CURRENT_DATE)::int AS studied FROM kanji_reviews");
    await client.query("COMMIT");
    return res.json({ dailyProgress: { dailyNewKanjiLimit: dailyLimit, newKanjiStudiedToday: counts.rows[0].studied, newKanjiRemaining: Math.max(0,dailyLimit-counts.rows[0].studied) } });
  } catch (error) { await client.query("ROLLBACK"); console.error("Kanji review scheduling failed:", error); return res.status(500).json({ error: "Failed to schedule kanji review" }); }
  finally { client.release(); }
});

app.get("/api/kanji/reviews", async (_req, res) => {
  try {
    const result = await pool.query("SELECT kanji_id AS \"kanjiId\" FROM kanji_reviews");
    return res.json(result.rows);
  } catch (error) {
    console.error("Failed to fetch kanji review progress:", error);
    return res.status(500).json({ error: "Failed to fetch kanji review progress" });
  }
});

function shuffle<T>(array: T[]): T[] {
  return array
    .map((value) => ({ value, sort: Math.random() }))
    .sort((a, b) => a.sort - b.sort)
    .map(({ value }) => value);
}

function createVocabularyQuestion(
  word: {
    id: number;
    word: string;
    meaning: string;
  },
  allWords: {
    id: number;
    word: string;
    meaning: string;
  }[],
) {
  const distractors = shuffle(allWords.filter((item) => item.id !== word.id))
    .slice(0, 3)
    .map((item) => item.meaning);

  const options = shuffle([word.meaning, ...distractors]);

  return {
    id: `vocabulary-${word.id}`,
    category: "vocabulary",
    question: `What does 「${word.word}」 mean?`,
    options,
    correctAnswer: word.meaning,
  };
}

function createKanjiQuestion(
  kanji: {
    id: number;
    character: string;
    meaning: string;
  },
  allKanji: {
    id: number;
    character: string;
    meaning: string;
  }[],
) {
  const distractors = shuffle(allKanji.filter((item) => item.id !== kanji.id))
    .slice(0, 3)
    .map((item) => item.meaning);

  const options = shuffle([kanji.meaning, ...distractors]);

  return {
    id: `kanji-${kanji.id}`,
    category: "kanji",
    question: `What does 「${kanji.character}」 mean?`,
    options,
    correctAnswer: kanji.meaning,
  };
}

function createGrammarQuestion(
  grammar: {
    id: number;
    title: string;
    meaning: string;
  },
  allGrammar: {
    id: number;
    title: string;
    meaning: string;
  }[],
) {
  const distractors = shuffle(
    allGrammar.filter((item) => item.id !== grammar.id),
  )
    .slice(0, 3)
    .map((item) => item.meaning);

  const options = shuffle([grammar.meaning, ...distractors]);

  return {
    id: `grammar-${grammar.id}`,
    category: "grammar",
    question: `What does 「${grammar.title}」 mean?`,
    options,
    correctAnswer: grammar.meaning,
  };
}

app.get("/api/assessment", async (_req, res) => {
  try {
    const [vocabularyResult, kanjiResult, grammarResult] = await Promise.all([
      pool.query(`
        SELECT id, word, reading, meaning
        FROM vocabulary
        WHERE level = 'N5'
        ORDER BY RANDOM()
        LIMIT 10
      `),

      pool.query(`
        SELECT id, character, meaning, onyomi, kunyomi
        FROM kanji
        WHERE level = 'N5'
        ORDER BY RANDOM()
        LIMIT 5
      `),

      pool.query(`
        SELECT id, title, explanation, example, meaning
        FROM grammar
        WHERE level = 'N5' AND source_active=TRUE
        ORDER BY RANDOM()
        LIMIT 5
      `),
    ]);

    const vocabularyQuestions = vocabularyResult.rows.map((word) =>
      createVocabularyQuestion(word, vocabularyResult.rows),
    );

    const kanjiQuestions = kanjiResult.rows.map((kanji) =>
      createKanjiQuestion(kanji, kanjiResult.rows),
    );

    const grammarQuestions = grammarResult.rows.map((grammar) =>
      createGrammarQuestion(grammar, grammarResult.rows),
    );

    return res.json({
      questions: shuffle([
        ...vocabularyQuestions,
        ...kanjiQuestions,
        ...grammarQuestions,
      ]),
    });
  } catch (error) {
    console.error("Failed to create assessment:", error);
    return res.status(500).json({
      error: "Failed to create assessment",
    });
  }
});

app.patch("/api/kanji/:id/progress", async (req, res) => {
  const kanjiId = Number(req.params.id);
  const { status } = req.body;

  const validStatuses = ["Not started", "Learning", "Learned"];

  if (
    !Number.isInteger(kanjiId) ||
    kanjiId <= 0 ||
    !validStatuses.includes(status)
  ) {
    return res.status(400).json({ error: "Invalid kanji ID or status" });
  }

  try {
    const result = await pool.query(
      `INSERT INTO kanji_progress (kanji_id, status)
       SELECT id, $2
       FROM kanji
       WHERE id = $1
       ON CONFLICT (kanji_id)
       DO UPDATE SET status = EXCLUDED.status
       RETURNING kanji_id, status`,
      [kanjiId, status],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Kanji not found" });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to update kanji progress:", error);
    res.status(500).json({ error: "Failed to update kanji progress" });
  }
});

app.post("/api/roadmap", async (req, res) => {
  try {
    const { level, studyTime, targetDate, assessmentResult } = req.body;

    if (!["N5", "N4", "N3"].includes(level)) {
      return res.status(400).json({ error: "Invalid JLPT level" });
    }

    if (!studyTime || studyTime <= 0) {
      return res.status(400).json({ error: "Invalid study time" });
    }

    if (!targetDate) {
      return res.status(400).json({ error: "Target date is required" });
    }

    const today = new Date();
    const target = new Date(`${targetDate}T00:00:00`);

    const millisecondsPerDay = 1000 * 60 * 60 * 24;
    const daysAvailable = Math.ceil(
      (target.getTime() - today.getTime()) / millisecondsPerDay,
    );

    if (daysAvailable <= 0) {
      return res.status(400).json({
        error: "Target date must be in the future",
      });
    }

    const weeksAvailable = Math.ceil(daysAvailable / 7);
    const [vocabularyResult, kanjiResult, grammarResult] = await Promise.all([
      pool.query(
        `
      SELECT id, word, reading, meaning
      FROM vocabulary
      WHERE level = $1 AND source_active=TRUE
      ORDER BY id
    `,
        [level],
      ),

      pool.query(
        `
      SELECT id, character, meaning, onyomi, kunyomi
      FROM kanji
      WHERE level = $1
      ORDER BY id
    `,
        [level],
      ),

      pool.query(
        `
      SELECT id, title, explanation, example, meaning
      FROM grammar
      WHERE level = $1 AND source_active=TRUE
      ORDER BY id
    `,
        [level],
      ),
    ]);

    const categoryMaximums = { vocabulary: 10, kanji: 5, grammar: 5 } as const;
    const categoryNames = ["vocabulary", "kanji", "grammar"] as const;
    const submitted = assessmentResult && typeof assessmentResult === "object" && !Array.isArray(assessmentResult)
      ? assessmentResult as Record<string, unknown> : null;
    const rawScores = submitted?.categoryScores && typeof submitted.categoryScores === "object" && !Array.isArray(submitted.categoryScores)
      ? submitted.categoryScores as Record<string, unknown> : null;
    const validScores: Partial<Record<(typeof categoryNames)[number], number>> = {};
    for (const category of categoryNames) {
      const value = rawScores?.[category];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= categoryMaximums[category]) validScores[category] = value;
    }
    const submittedIncorrect = Array.isArray(submitted?.incorrectQuestionIds)
      ? [...new Set(submitted.incorrectQuestionIds.filter((id): id is string => typeof id === "string" && /^(vocabulary|kanji|grammar)-\d+$/.test(id)))]
      : [];
    const incorrectCounts = Object.fromEntries(categoryNames.map((category) => [category, submittedIncorrect.filter((id) => id.startsWith(`${category}-`)).length])) as Record<(typeof categoryNames)[number], number>;
    const validResult = level === "N5" && typeof submitted?.score === "number" && Number.isInteger(submitted.score)
      && typeof submitted?.total === "number" && Number.isInteger(submitted.total) && submitted.total === 20
      && submitted.score >= 0 && submitted.score <= submitted.total && Object.keys(validScores).length === 3
      && categoryNames.reduce((sum, category) => sum + (validScores[category] ?? 0), 0) === submitted.score
      && submittedIncorrect.length === submitted.total - submitted.score
      && categoryNames.every((category) => incorrectCounts[category] === categoryMaximums[category] - (validScores[category] ?? 0));
    const availableIds = new Set<string>([
      ...vocabularyResult.rows.map((item) => `vocabulary-${item.id}`),
      ...kanjiResult.rows.map((item) => `kanji-${item.id}`),
      ...grammarResult.rows.map((item) => `grammar-${item.id}`),
    ]);
    const incorrectIds = new Set((validResult ? submittedIncorrect : []).filter((id) => availableIds.has(id)));

    function prioritizeIncorrect<T extends { id: number }>(
      items: T[],
      category: "vocabulary" | "kanji" | "grammar",
    ) {
      return [...items].sort((a, b) => {
        const aIncorrect = incorrectIds.has(`${category}-${a.id}`);
        const bIncorrect = incorrectIds.has(`${category}-${b.id}`);
        return Number(bIncorrect) - Number(aIncorrect);
      });
    }

    const weakCategories = (validResult ? categoryNames : [])
      .filter((category) => typeof validScores[category] === "number" && validScores[category]! / categoryMaximums[category] < 0.7)
      .sort((a, b) => validScores[a]! / categoryMaximums[a] - validScores[b]! / categoryMaximums[b]);
    const missedCategories = categoryNames
      .map((category) => ({ category, count: [...incorrectIds].filter((id) => id.startsWith(`${category}-`)).length }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count)
      .map((item) => item.category);
    const focusCategories = weakCategories.length ? weakCategories : missedCategories;
    const guidance = Array.from({ length: weeksAvailable }, (_, index) => {
      const category = focusCategories.length ? focusCategories[index % focusCategories.length] : null;
      const missedCount = category ? [...incorrectIds].filter((id) => id.startsWith(`${category}-`)).length : 0;
      const score = category ? validScores[category] : undefined;
      const categoryLabel = category ? category.charAt(0).toUpperCase() + category.slice(1) : "";
      const reason = level !== "N5"
        ? "The latest assessment covers N5; it does not change priorities for this level."
        : !validResult
          ? "No valid N5 assessment was available, so keep a balanced routine."
          : category && typeof score === "number" && score / categoryMaximums[category] < 0.7
            ? `${categoryLabel} was below 70% (${score}/${categoryMaximums[category]}).`
            : missedCount > 0
              ? `${missedCount} missed ${category} ${missedCount === 1 ? "question is" : "questions are"} moved to the front of this week’s plan.`
              : "No weak area was detected; keep practice balanced across all three subjects.";
      const task = category === "kanji"
        ? "Review the marked characters first, write each meaning and reading from memory, then complete this week’s remaining kanji."
        : category === "vocabulary"
          ? "Review the marked words first, say each reading aloud, then complete this week’s remaining vocabulary."
          : category === "grammar"
            ? "Review the marked patterns first and write one original example for each, then study this week’s remaining grammar."
            : "Work through vocabulary, kanji, and grammar in balanced sessions; use the daily queues for spaced reviews.";
      return { week: index + 1, category, reason, task };
    });

    function distributeItems<T>(items: T[], weeks: number) {
      return Array.from({ length: weeks }, (_, index) => {
        const start = Math.floor((index * items.length) / weeks);
        const end = Math.floor(((index + 1) * items.length) / weeks);

        return items.slice(start, end);
      });
    }

    // Put missed questions first and make the first week's focus visible. Category
    // scores guide what to practice first while the overall weekly structure stays stable.
    const vocabularyByWeek = distributeItems(
      prioritizeIncorrect(vocabularyResult.rows, "vocabulary"),
      weeksAvailable,
    );

    const kanjiByWeek = distributeItems(
      prioritizeIncorrect(kanjiResult.rows, "kanji"),
      weeksAvailable,
    );

    const grammarByWeek = distributeItems(
      prioritizeIncorrect(grammarResult.rows, "grammar"),
      weeksAvailable,
    );
    const vocabularyPerWeek = Math.ceil(vocabularyResult.rows.length / weeksAvailable);
    const kanjiPerWeek = Math.ceil(kanjiResult.rows.length / weeksAvailable);
    const grammarPerWeek = Math.ceil(grammarResult.rows.length / weeksAvailable);
    const weeks = Array.from({ length: weeksAvailable }, (_, index) => ({
      week: index + 1,
      vocabulary: vocabularyByWeek[index],
      kanji: kanjiByWeek[index],
      grammar: grammarByWeek[index],
    }));

    return res.json({
      level,
      studyTime,
      targetDate,
      daysAvailable,
      weeksAvailable,
      vocabularyPerWeek,
      kanjiPerWeek,
      grammarPerWeek,
      focusCategories,
      assessmentApplied: validResult,
      assessmentScope: level === "N5" ? "N5" : "N5 results are not applied to other JLPT levels.",
      guidance,
      priorityQuestionIds: [...incorrectIds],
      weeks,
    });
  } catch (error) {
    console.error("Failed to generate roadmap:", error);
    return res.status(500).json({ error: "Failed to generate roadmap" });
  }
});
