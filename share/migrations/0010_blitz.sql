-- The first 1.5.2 Blitz games were indexed as ordinary matches. Re-read the
-- recorded mode in describeSome without touching replay bytes or sharing tokens.
UPDATE replays SET mode = NULL WHERE version = '1.5.2' AND mode <> 'Blitz';
