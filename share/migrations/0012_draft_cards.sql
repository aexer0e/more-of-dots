-- A draft link has its own team roster and colours. Older clients can omit the card.
ALTER TABLE draft_games ADD COLUMN card BLOB;
