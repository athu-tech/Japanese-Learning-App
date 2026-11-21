BEGIN;

-- Extend app-authored practice without altering the imported OpenJLPT rows.
ALTER TABLE grammar_practice_questions
  ADD COLUMN IF NOT EXISTS question_type TEXT NOT NULL DEFAULT 'multiple_choice',
  ADD COLUMN IF NOT EXISTS accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE grammar_practice_questions ALTER COLUMN correct_choice DROP NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='grammar_practice_question_type_check') THEN
    ALTER TABLE grammar_practice_questions ADD CONSTRAINT grammar_practice_question_type_check
      CHECK (question_type IN ('multiple_choice', 'fill_blank', 'translation', 'reorder', 'correction', 'reading'));
  END IF;
END $$;

UPDATE grammar_practice_questions
SET accepted_answers = jsonb_build_array(correct_choice)
WHERE accepted_answers = '[]'::jsonb;

CREATE TABLE IF NOT EXISTS grammar_practice_question_points (
  question_id BIGINT NOT NULL REFERENCES grammar_practice_questions(id) ON DELETE CASCADE,
  grammar_id INTEGER NOT NULL REFERENCES grammar(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, grammar_id)
);

INSERT INTO grammar_practice_question_points (question_id, grammar_id)
SELECT id, grammar_id FROM grammar_practice_questions
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS grammar_practice_question_points_grammar_idx
  ON grammar_practice_question_points (grammar_id, question_id);

COMMIT;
