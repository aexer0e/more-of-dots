-- Unversioned images from legacy apps are fallbacks. Only a server render
-- or the trusted backfill may set a positive design version.
ALTER TABLE replays ADD COLUMN card_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE replays ADD COLUMN render_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE draft_games ADD COLUMN card_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE draft_games ADD COLUMN render_after INTEGER NOT NULL DEFAULT 0;
-- Full team totals for cards, separate from the lightweight Past matches feed.
ALTER TABLE draft_games ADD COLUMN card_troops TEXT;
