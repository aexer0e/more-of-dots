# Embed gallery

Run `npm run gallery` from the repository root with Node 24 or newer. Open the local address Vite prints. The gallery uses the public replay service and the hosted site's Open Graph index. No account or remote write access is required.

The gallery opens on **Other links**. Each of its 14 examples has three Fable 5.2 options. A uses a full map, B pairs a headline with a custom illustration and C uses three terrain crops. Select an image to compare it with the current Discord preview. Press **Pick** to save that design, or **Keep current** to retain the published version. Link feedback has its own review keys. The original 15 designs remain available under **Previous designs & picks**.

The **Matches** tab starts with nine coordinated sets. A–C use design parameters and layouts from three Fable 5.2 CLI sessions, D–F from three Opus 5.5 sessions and G–I from three Gemini Neon sessions. They use the feedback on Broadcast, Team rails and free-for-all labels. Each letter previews the set on teams and FFA. Every duel, including special modes and two-player tournament recordings, uses Classic with opening troop curves and no brand mark. Every new match preview starts with the highlighted duration at the upper left, followed by the mode, map and version when available. Only the player matchup remains at the bottom. Blue and red edge shadows follow the horizontal starting positions of the two sides. Draft teams use the mean of their players’ starting centres. When red starts farther left, the red roster and shadow appear on the left. The terrain and graph data keep their original orientation. The overview shows 1v1, 5v5 and 10-player FFA together. Click any of those images to inspect it.

**Comment on set** saves feedback across formats. Individual match picks and comments are independent. **My picks** includes set notes in the All links and With comments filters and in the export. **Previous designs & picks** opens the earlier 15 options at `?round=previous`. Earlier choices and comments also appear under the relevant match. The gallery includes shared recordings, drafted games and tournament links with recordings. The result without a recording is in **Other links**. Its proposed preview hides the score. The current previews retain the published text and scores.

The gallery keeps one example per link type or match format. It groups drafts by team sizes and shared replays by mode. The 7P FFA example uses sample names and duration on map 500 until the public index includes a real recording.

- **Current** shows a simulated Discord message using the published page titles, descriptions and images captured during gallery generation. Text-only links stay text-only. Example URLs use the metadata of the page they open. The 7P replay is simulated.
- **Concepts** groups designs by the CLI model that supplied the design direction. For the previous round, A to E use Claude Fable 5.2, F to J use Claude Opus 5.5 and K to O use Gemini Neon. The layouts share local map and type rendering code. The gallery does not require the model CLIs to run.
- **Preview on matches** or **Preview on visible links** changes the preview for the filtered list without changing your picks. A thumbnail changes a single example. In the inspector, use A through C for other links, A through I for team or FFA matches, or A through O for the previous round. Match previews show the opening map and play time. A tournament series shows its first map and sums the duration of the recordings. All nine sets and earlier designs K–M use only opening-quarter troop samples, aggregated by team for drafted games. The sample uses no graph.
- **Compare** opens by default with the current card and selected design side by side. On phones they stack vertically. Select a message to inspect it, use the arrow keys to move between links, or save the artwork. The address bar in the inspector links directly to the selected design. The copy button copies the original public site link.
- **Compact** and **Image only** are alternate viewing formats. The sender, role and timestamp are illustrative. Local browser paths, room invitations and handoff URLs are examples.

## Reviewing designs

Choose a thumbnail, then select **Pick** or **Keep current**. Select the active choice again to clear it. **Comment** saves one editable note per link format and preserves it when you change styles. **My picks** shows the list, filters outstanding decisions or comments, and exports a JSON copy. Opening an entry brings up its comparison.

The local server writes choices and comments to `runtime/embed-gallery/review.json`, outside the generated site and Git. Use that file as feedback on the next iteration. Link types retain their choices when a new replay replaces the sample. The browser also stores a copy, so an interrupted save can sync on the next load. When the server is unavailable, use **Export feedback** for a portable copy.

The match round has its own review keys so an earlier pick cannot silently select a different design with the same letter.

## Gallery data

The generated files are in `build/embed-gallery`. The cache is in `build/embed-gallery-data`. The build runs `node tools/embed-gallery/match-data.mjs` to collect early troop samples for the selected matches only. It uses the public index or tournament data first and the existing local replay-sim executable for missing charts when available. Run `node tools/embed-gallery/build.mjs --refresh` to update the public list and Drafting data. Use `--redraw` after changing the formation renderer. The gallery uses a local site build in `build/site` for tournament source files when available. Without those files the match and game concepts use illustrative maps. The current preview still uses the published artwork.

The gallery has no deployment step. The live site keeps using the existing cards until the relevant components are published. Previously uploaded replay images are stored independently of the site and can be updated on re-share by the original uploader. Drafting, leaderboard and other page concepts are design previews only.
