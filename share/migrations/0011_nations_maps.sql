-- Nations maps are their own kind of map (custom = 2), named by their cell on the
-- world map ("nations:F15", src/shared/nations.js) rather than by their picture.
-- Nations games were described as custom maps, so clearing the map key of every
-- custom map has them described again as the list is read (src/listing.js,
-- describeSome), or at once by scripts/describe.mjs.
UPDATE replays SET map_key = NULL WHERE custom = 1;
