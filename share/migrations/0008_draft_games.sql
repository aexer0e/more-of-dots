CREATE TABLE draft_games (id TEXT PRIMARY KEY, saved INTEGER NOT NULL, map TEXT NOT NULL, label TEXT NOT NULL, winner INTEGER NOT NULL CHECK(winner IN (0,1)), players TEXT NOT NULL, frames INTEGER NOT NULL, size INTEGER NOT NULL);
CREATE TABLE draft_replay_parts (game_id TEXT NOT NULL REFERENCES draft_games(id), part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(game_id,part));
