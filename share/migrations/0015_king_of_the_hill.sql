-- The first 1.5.4 King of the Hill games were indexed by their number of players, as
-- 1v1 or a free-for-all. Only the replay tells which games those are, so the 1.5.4
-- replays are described again as the list is read (src/listing.js, describeSome), or at
-- once by scripts/describe.mjs. Their bytes and sharing tokens are untouched.
UPDATE replays SET mode = NULL WHERE version = '1.5.4' AND mode NOT LIKE 'KOTH %';
