-- Free-for-alls now have up to ten players and are named by their count ("3P" to "10P").
-- Replays with more than four players were described as "4P"; clearing their mode has
-- them described again as the list is read (src/listing.js, describeSome).
UPDATE replays SET mode = NULL WHERE players IS NOT NULL AND json_valid(players) AND json_array_length(players) > 4;
