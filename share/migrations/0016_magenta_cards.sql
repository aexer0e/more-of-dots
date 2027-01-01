-- War of Dots 1.5.4 replaced the tenth player's grey with magenta. The preview images of
-- ten-player replays are drawn again when next opened; every other image is kept.
-- Apply it after publishing the site, whose render page draws them.
UPDATE replays SET card_version = 0, render_after = 0 WHERE json_array_length(players) = 10;
