BEGIN;

CREATE TABLE IF NOT EXISTS kanji_reviews (
  kanji_id INTEGER PRIMARY KEY REFERENCES kanji(id) ON DELETE CASCADE,
  fsrs_card JSONB NOT NULL,
  nextReviewDate DATE NOT NULL,
  first_studied_date DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE INDEX IF NOT EXISTS kanji_reviews_due_idx ON kanji_reviews (nextReviewDate);

COMMIT;
