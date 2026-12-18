-- Extend the outcome check without replacing the parent table of replay parts.
-- 0 = Blue, 1 = Red, 2 = draw.
ALTER TABLE draft_games ADD COLUMN outcome INTEGER NOT NULL DEFAULT 0 CHECK(outcome IN (0,1,2));
UPDATE draft_games SET outcome = winner;
ALTER TABLE draft_games DROP COLUMN winner;
ALTER TABLE draft_games RENAME COLUMN outcome TO winner;
