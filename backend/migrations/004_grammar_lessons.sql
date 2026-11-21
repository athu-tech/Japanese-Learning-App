BEGIN;

-- Add lesson curriculum alongside the existing grammar points and progress.
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS formation_pattern TEXT;
ALTER TABLE grammar ADD COLUMN IF NOT EXISTS example_reading TEXT;

CREATE TABLE IF NOT EXISTS grammar_lessons (
  id BIGSERIAL PRIMARY KEY,
  level VARCHAR(10) NOT NULL CHECK (level IN ('N5', 'N4', 'N3')),
  lesson_number INTEGER NOT NULL CHECK (lesson_number > 0),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  UNIQUE (level, lesson_number)
);

CREATE TABLE IF NOT EXISTS grammar_lesson_points (
  lesson_id BIGINT NOT NULL REFERENCES grammar_lessons(id) ON DELETE CASCADE,
  grammar_id INTEGER NOT NULL REFERENCES grammar(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position > 0),
  PRIMARY KEY (lesson_id, grammar_id),
  UNIQUE (lesson_id, position)
);

CREATE TABLE IF NOT EXISTS grammar_practice_questions (
  id BIGSERIAL PRIMARY KEY,
  question_key TEXT NOT NULL UNIQUE,
  lesson_id BIGINT NOT NULL REFERENCES grammar_lessons(id) ON DELETE CASCADE,
  grammar_id INTEGER NOT NULL REFERENCES grammar(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  choices JSONB NOT NULL CHECK (jsonb_typeof(choices) = 'array'),
  correct_choice TEXT NOT NULL,
  explanation TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  UNIQUE (lesson_id, position)
);

CREATE TABLE IF NOT EXISTS grammar_question_progress (
  question_id BIGINT PRIMARY KEY REFERENCES grammar_practice_questions(id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  correct_attempts INTEGER NOT NULL DEFAULT 0 CHECK (correct_attempts >= 0),
  correct_streak INTEGER NOT NULL DEFAULT 0 CHECK (correct_streak >= 0),
  last_answered_at TIMESTAMPTZ,
  CHECK (correct_attempts <= attempts)
);

CREATE INDEX IF NOT EXISTS grammar_lessons_level_order_idx
  ON grammar_lessons (level, lesson_number);
CREATE INDEX IF NOT EXISTS grammar_practice_questions_lesson_order_idx
  ON grammar_practice_questions (lesson_id, position);

-- Curriculum metadata is written only for the currently available N5 points.
UPDATE grammar SET
  formation_pattern = 'Noun/topic + は + noun/adjective + です',
  example_reading = 'わたしはがくせいです。'
WHERE level = 'N5' AND title = '～は～です';
UPDATE grammar SET
  formation_pattern = 'Noun/topic + は + noun + じゃないです',
  example_reading = 'わたしはせんせいじゃないです。'
WHERE level = 'N5' AND title = '～は～じゃないです';
UPDATE grammar SET
  formation_pattern = 'Statement + か',
  example_reading = 'がくせいですか。'
WHERE level = 'N5' AND title = '～ですか';
UPDATE grammar SET
  formation_pattern = 'Noun A + の + Noun B',
  example_reading = 'これはわたしのほんです。'
WHERE level = 'N5' AND title = '～の～';
UPDATE grammar SET
  formation_pattern = 'Noun/topic + も + predicate',
  example_reading = 'わたしもがくせいです。'
WHERE level = 'N5' AND title = '～も～です';
UPDATE grammar SET
  formation_pattern = 'Noun/object + を + verb (ます-form)',
  example_reading = 'みずをのみます。'
WHERE level = 'N5' AND title = '～を～ます';
UPDATE grammar SET
  formation_pattern = 'Destination + に + 行きます',
  example_reading = 'がっこうにいきます。'
WHERE level = 'N5' AND title = '～に行きます';
UPDATE grammar SET
  formation_pattern = 'Place + で + action verb',
  example_reading = 'がっこうでべんきょうします。'
WHERE level = 'N5' AND title = '～で～ます';
UPDATE grammar SET
  formation_pattern = 'Person + と + action verb',
  example_reading = 'ともだちとはなします。'
WHERE level = 'N5' AND title = '～と～ます';
UPDATE grammar SET
  formation_pattern = 'Location + に + thing + が + あります / person or animal + が + います',
  example_reading = 'つくえのうえにほんがあります。'
WHERE level = 'N5' AND title = '～があります / ～がいます';

INSERT INTO grammar_lessons (level, lesson_number, title, description) VALUES
  ('N5', 1, 'Introductions and simple statements', 'Build short polite statements, make them negative, and ask simple questions.'),
  ('N5', 2, 'Connecting people and things', 'Show ownership, add information with “also,” and connect people to actions.'),
  ('N5', 3, 'Places, movement, and existence', 'Say where actions happen, where someone goes, and what exists in a place.')
ON CONFLICT (level, lesson_number) DO UPDATE SET
  title = EXCLUDED.title,
  description = EXCLUDED.description;

INSERT INTO grammar_lesson_points (lesson_id, grammar_id, position)
SELECT l.id, g.id, map.position
FROM (VALUES
  (1, '～は～です', 1), (1, '～は～じゃないです', 2), (1, '～ですか', 3),
  (2, '～の～', 1), (2, '～も～です', 2), (2, '～と～ます', 3),
  (3, '～を～ます', 1), (3, '～に行きます', 2), (3, '～で～ます', 3), (3, '～があります / ～がいます', 4)
) AS map(lesson_number, grammar_title, position)
JOIN grammar_lessons l ON l.level = 'N5' AND l.lesson_number = map.lesson_number
JOIN grammar g ON g.level = 'N5' AND g.title = map.grammar_title
ON CONFLICT (lesson_id, grammar_id) DO UPDATE SET position = EXCLUDED.position;

INSERT INTO grammar_practice_questions
  (question_key, lesson_id, grammar_id, prompt, choices, correct_choice, explanation, position)
SELECT q.question_key, l.id, g.id, q.prompt, q.choices::jsonb, q.correct_choice, q.explanation, q.position
FROM (VALUES
  ('n5-l1-topic', 1, '～は～です', 'Choose the particle that marks the topic: わたし ___ がくせいです。', '["は", "を", "で", "と"]', 'は', 'は marks わたし as the topic of the polite statement.', 1),
  ('n5-l1-negative', 1, '～は～じゃないです', 'Which sentence says “I am not a teacher”?', '["わたしはせんせいです。", "わたしはせんせいじゃないです。", "わたしもせんせいです。", "せんせいですか。"]', 'わたしはせんせいじゃないです。', 'じゃないです makes the noun predicate negative in this polite pattern.', 2),
  ('n5-l1-question', 1, '～ですか', 'Which ending turns a polite statement into a question?', '["ね", "か", "も", "の"]', 'か', 'Place か at the end of the polite sentence to form a question.', 3),
  ('n5-l2-possession', 2, '～の～', 'Complete “my book”: わたし ___ 本', '["の", "も", "を", "に"]', 'の', 'の links わたし and 本, showing the relationship “my book.”', 1),
  ('n5-l2-also', 2, '～も～です', 'Choose the particle for “I am also a student”: わたし ___ 学生です。', '["も", "は", "を", "で"]', 'も', 'も means “also/too” and takes the place of は when the statement is shared.', 2),
  ('n5-l2-with', 2, '～と～ます', 'Which particle means “with” in 友だち ___ 話します。?', '["と", "に", "を", "の"]', 'と', 'と marks the person who joins the action: speaking with a friend.', 3),
  ('n5-l3-object', 3, '～を～ます', 'Complete “drink water”: 水 ___ 飲みます。', '["を", "に", "で", "と"]', 'を', 'を marks 水 as the direct object of 飲みます.', 1),
  ('n5-l3-destination', 3, '～に行きます', 'Choose the destination particle: 学校 ___ 行きます。', '["に", "で", "を", "も"]', 'に', 'に marks 学校 as the destination of movement with 行きます.', 2),
  ('n5-l3-action-place', 3, '～で～ます', 'Which particle marks where an action happens: 学校 ___ 勉強します。?', '["で", "に", "を", "と"]', 'で', 'で marks the place where the action 勉強します takes place.', 3),
  ('n5-l3-existence', 3, '～があります / ～がいます', 'For a book in a room, choose the right verb: 部屋に本が ___。', '["あります", "います", "行きます", "飲みます"]', 'あります', 'あります is used for inanimate things such as 本; います is used for people and animals.', 4)
) AS q(question_key, lesson_number, grammar_title, prompt, choices, correct_choice, explanation, position)
JOIN grammar_lessons l ON l.level = 'N5' AND l.lesson_number = q.lesson_number
JOIN grammar g ON g.level = 'N5' AND g.title = q.grammar_title
ON CONFLICT (question_key) DO UPDATE SET
  lesson_id = EXCLUDED.lesson_id,
  grammar_id = EXCLUDED.grammar_id,
  prompt = EXCLUDED.prompt,
  choices = EXCLUDED.choices,
  correct_choice = EXCLUDED.correct_choice,
  explanation = EXCLUDED.explanation,
  position = EXCLUDED.position;

COMMIT;
