# Deviations log

Working agreement 9 of the PRD: anything that changes layout, flow or copy is agreed with Perce first.
Purely technical differences are logged here and summarised at the end of each milestone.

## M0 Foundations

### Where the design has moved on from the PRD (agreement 8)

The design was re-read at the start of M0. The app follows the design in each of these cases.

| Topic | PRD | Design (followed) |
| --- | --- | --- |
| Screens "not drawn yet" (PRD 17) | Sign-in, empty states and permission prompts were listed as missing | Boards now exist: Sign in, Sign in error, Empty Ask, Empty Areas, Empty Reminders, the permission prompts |
| Sign-in | App icon, two fields, "Sign in", one quiet line | The same, plus a "Scribe" title under an 88 pt icon; fields and button are 54 pt tall |
| Sign-in error copy | "That email and password don't match." | The same sentence with a typographic apostrophe (’) |
| Toast duration | "About 5 seconds" | 4.2 seconds; a toast can carry a quiet second line |
| Ask, first run | "Three suggestion chips with an emoji" | Two starter chips without emoji: "Save your first thing with +" and "What can I ask?" |
| Glass with Increase Contrast | "Solid surface with an outline" (PRD 3) | Board keeps the glass and adds the outline. The app uses the PRD's solid surface plus the outline; on the dark background the two look the same |

### Technical differences with no visible effect

| # | What | Why |
| --- | --- | --- |
| 1 | The Expo app stays at the repository root (`src/app`) instead of `apps/mobile`. `packages/shared` and `workers` are npm workspaces. | The project was created at the root and is linked to EAS there; `CLAUDE.md` describes this layout. |
| 2 | The public key variable keeps its existing name `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (PRD: `…_ANON_KEY`). | It already exists in `.env.local` and in EAS. Supabase now calls this key "publishable". |
| 3 | File names are kebab-case (`glass.tsx`, `tab-bar.tsx`, `toast.tsx`) instead of `Glass.tsx`. | Expo's current project conventions. |
| 4 | The queue triggers a small `dispatch` Lambda, which starts the durable `ingest` function by name, instead of the queue starting the durable function directly. | A queue-started durable function runs synchronously, is capped at 30 minutes and has no protection against duplicate deliveries. Starting it by name (`ping-<job id>`) makes a repeated message a no-op. |
| 5 | The M0 round trip uses its own Edge Function, `pipeline-ping`, which only accepts the project's secret key. | It proves Supabase → SQS → Lambda → Supabase without needing any user account. `capture` (M1) reuses its SQS code. |
| 6 | The session is stored in the keychain in 640-character pieces. | iOS has refused keychain values above about 2 KB, and a Supabase session can be larger. |
| 7 | Worker packages are installed with `npm install -w @scribe/workers`, not the Expo installer. | They run on AWS Lambda, not in the app, so Expo's version matching does not apply. App packages still go through `npx @expo/agent-cli install`. |
| 8 | Tables are not exposed to the API by default (`auto_expose_new_tables: false`); each migration grants access table by table. | Keeps local and hosted behaviour identical and makes every grant explicit. |
| 9 | The toast's dark glass is always drawn with the design's own gradient, also on iOS 26. | The board's dark glass is 90% opaque, so Liquid Glass would not show through it, and its fade must not be animated on a native glass view. |
| 10 | The blur under the top and bottom edge fades is not built yet. | In M0 nothing scrolls under them. It arrives with the first scrolling lists in M1. |
| 11 | Glass buttons do not brighten while pressed; on iOS 26 the glass itself reacts to touch. | A brightness filter on a parent makes iOS flatten the layer, and the glass then draws on a white square. |
| 12 | The test-only gallery route opens only when signed in. | With two routes open while signed out, the router picks the first by name, which put the gallery in front of sign-in. |
| 13 | Each queue has its own TLS-only policy instead of one shared policy. | SQS rejects a queue policy that names any queue but its own. |
| 14 | `npm run e2e` turns password AutoFill off on the simulator for the run and restores it afterwards. The app itself is unchanged and still offers to save the password. | Maestro cannot see or dismiss the system's "Save Password?" sheet, which covers the app after sign-in. |

### For Perce to confirm (visible choices made in M0)

These are small, and each follows a board, but they were not spelled out in the M0 scope:

1. **Sign out** is on Profile now (from the Profile · Account board), so sign-in can be tested end to end.
2. **Controls that belong to later milestones are drawn but do nothing yet:** Capture (+), the Ask composer's +, mic and send, the two starter chips, Past conversations, Clear conversation, Places on a map, New Area (both), New reminder. Screen readers announce them as unavailable.
3. **"Delete account and data"** is on the Account board but is left out until M9, when it works.
4. **A message for no connection at sign-in** is not drawn. The app shows "Couldn’t reach Scribe. Check your connection and try again." in the error line's style. Please confirm or reword.
5. **Bundle identifier** `com.percemato.scribe`, chosen because none was given.
6. **App icon**: the 512 px logo from the design, enlarged to 1024 px. A 1024 px original would be sharper.
7. **Reminder tiles** show 0 and are not tappable until reminders exist (M4).

## M1 Capture and pipeline

M0's item 10 is closed: the edge fades now sit over a light blur of what scrolls underneath.

### Where the design has moved on from the PRD (agreement 8)

| Topic | PRD | Design (followed) |
| --- | --- | --- |
| Screens "not drawn yet" (PRD 17) | Batch card, failed row with Retry, offline card and row, capture limit and permission prompts were listed as missing | Boards now exist for all of them |
| Nothing fits, card skipped or ignored | Scribe creates the proposed Area and says so | The prototype leaves the save in a guessed Area. **The app follows the PRD here**: the Area is created and a toast reads "Created 🍲 Hosting" with Undo |

### Decisions taken with Perce before the build

1. Real AI runs on the hosted project. The OpenAI key is stored by a script Perce runs himself (`node workers/scripts/wire-secrets.mjs openai`).
2. Areas in M1 are the minimum needed to see saves: the grid, one Area's list and the New Area sheet. Cover art, the long-press menu, the gallery, filter chips, the List / Gallery / Map switch, swipe to delete, opening a save and the "Ask this Area" pill stay in M2.
3. Offline capture is in M1. Daily captures are counted now; the limit and its message arrive in M9.
4. Photos opens the system picker directly, with no question first, because the picker needs no permission. Camera keeps its own question.
5. A pasted AI chat transcript works fully. A bare share link is saved with its address and shows "Couldn’t read this" with Retry until the reader arrives in M5.
6. Paste link, Voice note and Record are drawn as on the board and do nothing yet. Screen readers announce them as unavailable. The clipboard row is not shown.

### Technical differences with no visible effect

| # | What | Why |
| --- | --- | --- |
| 1 | The app uploads straight to Storage, into the person's own folder, instead of asking `capture` for signed upload URLs. | One round trip fewer before the card appears. The storage rules from M0 already limit each person to their own folder, and `capture` checks that the file is there before it queues the work. |
| 2 | The Edge Functions use a generated copy of `packages/shared` (`supabase/functions/_shared/shared`, written by `npm run sync:shared`). A unit test fails when the copy is stale. | Functions are bundled from `supabase/functions` only; importing a file from outside that folder is not a documented deploy path. |
| 3 | On a developer's machine the queue is a `job_log` row that `npm run worker:local` picks up, and the model is a stand-in that answers from fixed rules. Both switch on only when the function's own address is this machine. | Screen tests and the local acceptance run need no cloud account and no model key, and give the same answer every time. |
| 4 | Every model call sets `store: false`. | Saves are personal. Nothing is kept on the provider's side beyond the call. |
| 5 | A stage that fails is tried three times in all, 2 and then 4 seconds apart; after the last attempt the save is marked failed with a short reason. | The PRD asks for retries but gives no schedule. |
| 6 | When nothing fits and no Area was proposed, the save goes to an Area called "Unsorted" 📁, created on first use. | The PRD says every save is filed, and names no fallback. |
| 7 | The context note typed on the card is read once: the save is understood again with the note if it had already finished. | A note added later is an edit, which belongs to M2. |
| 8 | Deleted rows of `item_areas` reach the app through Realtime without an owner filter. They carry ids only. | Postgres sends just the key of a deleted row, so there is nothing to filter on. The app ignores ids it does not know. |
| 9 | MMKV 4 runs on SDK 58 and holds the outbox and the saved lists. Two packages were added: `@react-native-masked-view/masked-view` (shimmering "Reading…") and `expo-asset` (test pictures in test builds). | Checked at the start of M1 as planned. |
| 10 | A row that has just been read fades in. The board also blurs it for an instant. | React Native has no blur filter on iOS. |
| 11 | The bar that appears at the top of an Area once its name has scrolled away is drawn with the blur and gradient on every iOS version. | A native Liquid Glass view cannot be faded in. |
| 12 | Test builds (`EXPO_PUBLIC_E2E=1`) show four small buttons under the sources that stand in for the Photos picker, the Files picker and Airplane Mode, and the shutter photographs a stored frame. | Maestro cannot drive the system pickers, and the simulator has no camera. Release builds contain none of this. |
| 13 | The database tests now look only at their own two accounts. | They failed on a developer database that already held saves. |
| 14 | `supabase/functions/local.env` is committed. It holds two switches (stand-in model, local queue) and no secret. | `supabase functions serve` needs it, and both switches are ignored anywhere but on this machine. |
| 15 | The keyboard is put away through the keyboard library (`src/lib/keyboard.ts`), not React Native's `Keyboard.dismiss()`. Opening the capture sheet also puts it away. | Found by hand in M1: right after sign-in, React Native had lost track of which field had focus, so a tap on the Ask screen left the keyboard up, covering the tab bar. The library asks iOS for the field that really has focus. |
| 16 | `tsconfig.json` leaves Expo's generated `expo-env.d.ts` out of type-checking. | CI does not have that file (it is gitignored), and with it the local check accepted a CSS transition on a plain view that CI rejected and that would not have animated. Both now check the same, stricter, way. Nothing in the app needs the file's types today; if a later import does (an image import, say), take the line out and have CI generate the file. |
| 17 | The app asks for the `capture` function to run in the database's region (`x-region: us-east-2`, `src/lib/capture-api.ts`). | Supabase otherwise runs a function in the region nearest the phone. Timed from Asia it ran in Tokyo, and each of its database calls crossed the Pacific: 0.2 to 1 s each, three in a row, and the card took up to 2.8 s. Next to the database they take about 50 ms each, and the phone pays for one long hop. If the database ever moves region, this constant moves with it. |
| 18 | Opening the capture sheet sends `capture` a `warm` action, at most once a minute. It checks the session, reads one row as the caller and saves nothing. | The first call after some idle minutes paid for the function's start-up and its first database connection (2.8 s to the card). Warmed while the person chooses what to save, the save that follows took 1.3 s. |
| 19 | `capture` answers `create` with a `Server-Timing` header: milliseconds for the session check, reading the request, saving, the triage model and writing the result. Numbers only. | So a slow card can be explained. `scripts/acceptance-m1.mjs` prints it for every run. |

### For Perce to confirm (visible choices made in M1)

No board settles these. Each is small; say the word and I will change it.

1. **A batch that is not screenshots reads "Saved 6 photos".** PNG files from the picker count as screenshots, anything else as photos.
2. **An Area with saves but no cover yet shows a plain fill**, not "Painting the cover", until covers exist in M2. The three cover styles in the New Area sheet show plain tiles for the same reason.
3. **An offline save has no Area until it is sent**, unless one is picked on the offline card. Its waiting row shows in the picked Area.
4. **A save Scribe is unsure about is not filed, and has no row, until the card is settled** (10 seconds at most).
5. **The card appears at once with "Saved" and shimmering chips**, and fills in when Scribe answers. The batch card's second line shimmers the same way until the Areas are known.
6. **At most 20 photos can be picked at once.**
7. **The reminder row on the card can be added but not edited yet.** Editing arrives with reminders in M4.
8. **Rows in an Area do not open yet** (M2).
9. **The New Area sheet** puts the keyboard away when the emoji picker opens, so the sheet still fits, and shows two messages of its own: "You already have an Area with that name." and "Couldn’t create the Area. Try again."
10. **Other short messages not on a board:** "Couldn’t save that. Try again.", "Couldn’t read that file.", "Camera is off for Scribe" (with Settings), "Couldn’t take the photo. Try again.", "Couldn’t add the reminder. Try again.", "Couldn’t try again. Check your connection.", "Couldn’t load your Areas." with "Try again", and "This Area is no longer here."

### Walked by hand on the simulator (24 Dec 2026)

Release test build, local Supabase, stand-in model. Screenshots are in `docs/walkthrough/m1/`.

- Note → "Saved. Where should it go?" with "New Area: 🍲 Hosting" first → the New Area sheet, filled in → "Saved to 🍲 Hosting" → context typed with the card riding above the keyboard → Add → "Added", "Set for Sat, Dec 26" → Done.
- Six test screenshots → "Saved 6 screenshots", "4 in Fun, 2 in School", opened to the six rows with their chips. One could not be read: "Couldn’t read this" with Retry in School, and Retry read it.
- **Six real photos from the system Photos picker** ("Select up to 20 photos.") → "Saved 6 photos", "6 in Fun", converted on the simulator and listed with their thumbnails.
- Camera: Scribe's own question first, then the system question, then the viewfinder; the shutter gave "Saved to 🎈 Fun", "Photo · just now". The simulator has no camera, so the picture itself is a stored frame.
- AI chat transcript → "Saved to ✈️ Travel", "Chat · just now"; Undo → "Removed".
- Files opens the system file picker; Cancel returns to the sheet.
- Grocery screenshot → "Saved to 🎈 Fun" with "Buy groceries · Sat, Dec 26, 10:00 AM" and Add.
- Offline: "Saved on this iPhone", "Will send when you’re back online" → School picked → waiting row "Typed note, Dec 24" with the cloud-off icon → back online: "Back online. Sending 1 save" and the row became the note.
- The sheet closes by dragging its grabber down. An Area's name moves into a bar at the top once it scrolls away.
- Increased contrast: the sheet, both cards, the tab bar and the Area bar are solid with a visible outline. Reduce Motion and Reduce Transparency: every flow above still completes; surfaces are solid under Reduce Transparency.

Not possible on a simulator: a real camera picture. Perce checks that on his iPhone.

### Timed on the hosted project with the real models (25 Dec 2026)

`node scripts/acceptance-m1.mjs --runs 5`, signed in as the acceptance account, sending what the app sends (a 640 px picture for triage with the request, the original and the thumbnail to Storage beside it). Called from Asia, so every figure includes a trans-Pacific hop.

| | PRD | Measured, five runs |
|---|---|---|
| Grocery screenshot: card with an Area and a suggested reminder | within 2 s | 1.3, 1.6, 1.3, 1.3, 1.7 s. Filed in Fun with "Buy groceries" each time |
| Grocery screenshot: ready | within 20 s | 10.7, 11.7, 10.1, 13.5, 14.5 s, as a list |
| Six pictures picked together | six saves, one card | six saves sharing one batch, all ready within 10.4 s; four filed in Fun, two in School |

Inside the function, the triage model takes 0.75 to 1.0 s of that; the session check, the save and the writes take about 0.1 s together.

After twelve idle minutes: the warm-up sent when the sheet opens took 1.0 s (it absorbs the function's start), and the save that followed had its card in 1.4 s.

What it took to get there, and what is still true:

- The first timing failed: 5.8 s to the card on a cold start and 2.8 s on one warm run. The cause was the function running in Tokyo, far from the database (row 17), and nothing waking it before a save (row 18).
- The triage model is sometimes slow on its own: one of 46 timed calls took 2.6 s, which put that card at 3.0 s. Nothing on our side shortens that. The card is on screen at once either way ("Saved", with the shimmer) and fills in when the answer comes; after 4 s the function stops waiting and the pipeline files the save.
- With these six Areas a grocery list has no obvious home. In two of the 46 runs the model was not sure enough of Fun to file there, and the card asked "Where should it go?" instead. The timing script counts a card that names an Area either way: filed, or a new Area put forward.
- **Not done: the timing by hand in the app against the hosted project.** It needs the acceptance account's password typed into a build that talks to the production backend, which Claude does not do. The script makes the same calls the app makes. Perce checks it on his iPhone, with the real camera.

## M2 Areas, save pages and Files

### Where the design has moved on from the PRD (agreement 8)

| Topic | PRD | Design (followed, except where it says so) |
| --- | --- | --- |
| Screens "not drawn yet" (PRD 17) | The list, thread and event views, Gallery and "Show as…" were listed as missing | Boards now exist for all of them, and the app follows them |
| Event card | The event data had no organiser | The card has an organiser line. An optional `organizer` was added to the event data; the line is hidden when the flyer names none |
| Profile | Files only | The board also shows facts, goals and notification switches. **M2 adds only the "{n} saves · {n} Areas" line and the Files section**; the rest belongs to later milestones |
| Combine and Link, "Linked AI chat", pager across sources | M7 | Drawn in the design; not built until M7 |
| Map in the List / Gallery / Map switch, "Ask about this", "Ask about {Area}" | Map is M8, Ask is M3 | Drawn and announced as unavailable, as in M1. Map shows only for Areas with places |
| Video and recording Originals | Links are M5, recordings M6 | The poster, play button, scrubber and chapter chips are drawn; nothing plays yet, and a video shows no duration |
| A save with places (the Tokyo reel) | Map is M8 | The prototype opens it on a map with numbered pins and a "Places" sheet, with "Article" in the bar. **Until M8 the app opens the article**, where the places are numbered blocks, and the bar has no "Map" button |

### Decisions taken with Perce before the build

1. Claude merges the M2 pull request once every check is green.
2. "Remind me" sets a reminder in one tap, at the time Scribe suggested. Lists, editing and alerts stay in M4. The toast's "View" button waits for M4 too.
3. "Regenerate cover" paints four new pictures. The first becomes the cover and all four sit under "Or choose one". (The prototype shows four crops of one picture.)
4. Calendar access is write-only. The button becomes "In your calendar" and stays; the toast has no Undo and there is no "Removed from Calendar", because write-only access cannot remove an event.

### Technical differences with no visible effect

| # | What | Why |
| --- | --- | --- |
| 1 | An Area's first picture is always one painting. Four are painted only when "Regenerate cover" is tapped on an Area that already has a cover, so "Or choose one" appears after that. | One picture costs a quarter of four, and a person who has not seen a cover yet has nothing to choose against. |
| 2 | A save filed by hand into an Area with a plain cover, and an Area made when the saves of a deleted Area are re-filed, get their first cover through the `cover` action. Each counts as one of the day's ten generations. | The worker paints only for a save it has just read. Found by hand: adding a save to an empty Area left the cover plain for good. |
| 3 | `capture` stores the phone's time zone on the profile at every save. | Nothing wrote `profiles.timezone`, so it stayed `UTC` and source lines and reminders were dated in UTC. Found by hand: a kicker read "Saved Dec 25" above "saved Dec 24". Saves made before the fix keep their old line. |
| 4 | A rewrite keeps the article's lead picture. | The picture belongs to the save, not to one reading of it. Found by hand: a rewritten reel lost its picture. |
| 5 | The event's venue is located on the phone by its street address first, then "venue, address", then the venue alone. | The venue's name in front of the address found nothing for the test flyer. |
| 6 | In Files, a save with no file name is listed by its headline. The prototype does the same; the plan said "Screenshot, Dec 19". | Two screenshots from one day would otherwise read the same. |
| 7 | "Show as…" needs no server call: the app changes `items.view` and writes the `corrections` row itself. The chips are the save's own view, "List" when it has actionables, and "Article". Turning an article into a thread or an event waits for a later milestone. | The data for those views already exists on the row; the M0 rules let the owner change it. |
| 8 | The button in the glass bar flips the view for this visit only; "Show as…" is remembered. The bar offers "List" for any article that has actionables. | The board's bar button reads as a peek, the menu as a decision. |
| 9 | Area → save is a standard stack push with the tab bar in place. Overlays (the long-press menu, the Share menu, the viewer, the gallery preview) are drawn through one `Portal` above the tab bar. | A native push keeps the back swipe. |
| 10 | The glass bar and the title bar of an Area are drawn with the blur and gradient on every iOS version. The bar shows the full headline, cut by the bar's width. | As M1's item 11: a native Liquid Glass view cannot be faded in. |
| 11 | Related shows up to four other saves from the save's first Area until M7 finds real relations. The list, thread and event views also show Related and Areas. | The prototype does the same. |
| 12 | Old cover files are not deleted when a cover is replaced. | "Or choose one" can still point at them. A clean-up job belongs with account deletion (M9). |
| 13 | The Original of a reel, video or article opens its link in the in-app browser. Files rows open the viewer only. The share sheet shares the headline, the dek and the source link as text. | Playback is M5 and M6. |
| 14 | The local stand-in model writes an article from the words that came with a save, and a stand-in rewrite puts "With your note in mind: …" first. It paints covers from three stored sample pictures per style. | Local runs and screen tests need no key and give the same answer every time. A stand-in rewrite flattens a seeded article's blocks to paragraphs. |
| 15 | `scripts/seed-demo.mjs` fills a third local account (`demo`) with the design's library: six Areas, 35 saves, with fixed ids. It refuses any address but this machine. Its pictures are the design file's own when `fixtures/design/` holds them (untracked) and stand-ins otherwise. | The screen tests and the side-by-side comparison need the boards' content. |
| 16 | The hosted acceptance account's file is now `.acceptance-account.local` (was `.env.acceptance.local`). | Expo's dev bundler loads every `.env*` file in the project root, and that one broke the development bundle. |
| 17 | New packages: `expo-calendar`, `expo-maps`, `expo-location`, `react-native-webview`, `expo-clipboard`, `@expo-google-fonts/newsreader`. The share sheet is React Native's own `Share`. | Calendar, the event card's map and locating its venue, PDF pages, Copy on code, the article serif. |
| 18 | A PDF opens in a pager built on a web view. | PRD 6.11 asks for it; the design's viewer shows a text card for documents. Not drawn, built from existing pieces. |
| 19 | Areas Scribe creates sort after the person's own. | So a new Area never pushes the person's order around. |
| 20 | Delete Area is shown at once: the Area leaves the grid and the toast appears in the same moment, and the server re-files behind it. Undo reverses the moves it was told about. | The re-filing asks the model and takes a second or more. |
| 21 | The headline is edited in the article, not in the list view. A suggestion button and the event's "Remind me" turn off again on a second tap. Link chips show the address. | Small choices the boards leave open. |

### For Perce to confirm (visible choices made in M2)

1. **Calendar refused.** When Calendar access is off, "Add to Calendar" shows a toast, "Calendar access is off for Scribe.", with a "Settings" button. The design has no board for this. The first refusal, at the system's own question, shows nothing.
2. **New Area sample pictures.** The three 72 × 52 pictures in the New Area sheet are cropped from the design file's covers and are committed (`assets/images/covers/`). The repository is public. Say if they should be replaced.
3. **"Cover comes with the first save"** stays on a new Area's plain cover until its first save is read, then "Painting the cover".
4. **Ask tab.** It still shows M1's starter chips ("Save your first thing with +") whatever the library holds. M3 replaces them.
5. **Short titles in the glass bar.** The prototype's bar shows a hand-written short title ("Concert", "Hot pot", "AI chat", "Tokyo"). A save has no such field, so the app shows the headline, cut by the bar's width ("University Sy…"). Say if Scribe should write a short title when it reads a save.
6. **Link chips in a list.** The prototype's chip shows the linked save's title; the app shows the address, because linking saves to each other is M7.

### Walked by hand on the simulator (25 Dec 2026)

iPhone 17 Pro, iOS 27 simulator, development build, local stack, stand-in models, the `demo` library. Screenshots are in `docs/walkthrough/m2/`.

- **Areas.** Grid with covers, counts and emoji; long-press menu (rename, emoji, Regenerate cover, Or choose one, Upload your own, Delete Area with "4 saves moved to other Areas" and Undo, which restored the Area and its saves); New Area with the three cover rows.
- **Area detail.** List with filter chips and the empty line; Gallery with the preview card; swipe to delete with Undo.
- **Article.** Every block: paragraphs, headings, quote with its "said by" line, picture with caption, timestamped notes, places, exercises; Original rows and viewers (picture, PDF, text card); Actionables with Edit (add, remove with Undo, reorder); Related; Area chips; reading-progress line; headline edit; context edit with "Rewriting…".
- **List, thread, event, simple media view.** Tick moves a row under Done; "Remind me"; the thread's Show more and Copy; the event card's map, details, "Add to Calendar" (the event was in the simulator's Calendar afterwards), "Remind me", "Open in Maps".
- **Captured for real through +.** A grocery screenshot from Photos opened as a checkable list; a pasted AI chat as a thread; a flyer from Photos as an event card that added itself to Calendar.
- **Files.** Profile counts, Files by kind, viewers, swipe to delete.
- **Accessibility.** Increase Contrast, Reduce Transparency and Reduce Motion together: grid, menu, Area, list and article.

Found and fixed on the way: items 2 to 6 above; the view switch kept the old scroll position; a swiped row's hidden Delete was readable by screen readers; Delete Area waited for the server before showing its toast.

Found by the screen tests (Maestro, Release build): a slow swipe on a row showed Delete and also opened the save, because the row moves with the finger and the swipe ended inside it. A press that ends a swipe is no longer a tap, and a tap while a row shows its button closes that row (`src/lib/swipe-logic.ts`). A Files row is now read out with its meta line.

The screen tests name rows by id or by the start of their label: a row is one element to a screen reader, read as "headline, dek, type and date". Tap targets are scrolled to the middle first, because one that is only just on screen sits under the floating tab bar.

### Compared with the design's prototype (25 Dec 2026)

The design link was opened in its play mode (nothing in it was edited) and each screen was set beside the simulator with the same seed save: the Areas grid, Fun and Building in List, the winter-concert event card, the hot-pot list, the permissions thread, and the Tokyo article down to its second section.

They match in layout, copy, sizes and colours. Two things did not, and were fixed: the event map's pin (now the design's 30 pt accent circle with a dark pin and a ring in the background colour; it was a 38 pt dark circle with an accent pin) and a row's "Remind me" (now plain text and icon; it had a filled pill). What still differs is in the tables above: the short title in the bar, the link chip, and the map view of a save with places.

After those two fixes the Release build was made again and the whole list was rerun: all 24 screen tests passed on it, and screenshots 20 and 21 in `docs/walkthrough/m2/` show the event card and the list on that build.

### Run on the hosted project with the real models (25 Dec 2026)

The M2 migration was pushed, `capture` and the workers were redeployed, then `node scripts/acceptance-m2.mjs` ran once as the acceptance account and removed what it made.

| Check | Result |
| --- | --- |
| Grocery screenshot | Read as a `list` with 8 items, ready in 11.2 s |
| Pasted AI chat (four turns) | Read as a `thread`: the four turns as pasted, four takeaways, the assistant named "Claude", ready in 9.9 s |
| Flyer | Read as an `event`: "University Symphony winter concert", 16 Jan 2027 at 8 PM, Sanders Theatre, ready in 12.2 s |
| First save in a new Area | A cover was painted 7.5 s after the save was ready (a 401 KB picture in the owner's folder, not public). A second save did not repaint it |
| New context note on a save with an edited headline | Rewritten in 8.2 s; the note and the edited headline were kept |
| `npm run roundtrip` after the worker redeploy | Job marked done by the Lambda in 6.8 s, dead-letter queue empty |
| `supabase db advisors --remote` | One warning, not from M2: leaked-password protection is off in Auth (a dashboard setting) |

Not run on hosted: Regenerate (four pictures in one call) and the ten-a-day limit. Both are covered by the worker and function tests with the stand-in model.

## Interface fixes after M2 (25 Dec 2026)

Four changes Perce asked for after using the M2 build. Each was agreed before it was built.

### Where the app now differs from the boards

| Topic | Board | App (agreed) |
| --- | --- | --- |
| Tab bar | A glass pill drawn by the app, with a fixed highlight behind the current tab | The system tab bar. On iOS 26 its glass selection slides between tabs and can be dragged, and Capture is its own glass circle to the right. It sits 5 pt lower and 5 pt further in than the drawn bar; the composer, toasts, cards and the "Ask about…" pill moved down 5 pt with it, so the 12 pt gap above the bar is the same. Icons only, as on the board. It still steps back while the capture sheet is open or the keyboard is up. On iOS 18 it is the classic bar on a dark material, with Capture as a fifth item |
| Press feedback | Scale to 0.955 and brighten | Scale to 0.955 and a white flash (18%, gone in 0.3 s). Interactive Liquid Glass buttons keep the system's own reaction and get no second flash |
| Area emoji | Fourteen choices in the New Area sheet, six in the long-press menu | The same suggestions (thirteen and four, plus the one in use), and a last cell that opens the system emoji keyboard for any emoji |
| Main button on a sheet | Greyed out until its field has something in it | The same rule, now with a 160 ms colour change between the two states. Save, Create Area and Sign in already followed it |

### Technical differences with no visible effect

| # | What | Why |
| --- | --- | --- |
| 1 | Capture is a tab in name only: a trigger with the search role and `disabled`, whose `tabPress` opens the capture sheet. `src/app/(tabs)/capture.tsx` only redirects to Ask. | The system draws a search-role tab as a separate circle (iOS 26.1 and later). A disabled tab still reports the tap but is never selected. |
| 2 | `useFrame` reads the safe area of the whole screen from a `FrameProvider` above the tabs. | Inside the tabs the system adds the tab bar to the bottom safe area and takes it away when the bar hides, which moved everything measured from the bottom edge by 49 pt. |
| 3 | The emoji keyboard comes from a local Expo module, `modules/emoji-keyboard` (Swift): a text field that is never seen and asks for the emoji input mode. It reports a key only when it is one emoji. | iOS has no emoji picker for apps and no keyboard type for emoji. `isSingleEmoji` in `packages/shared` checks the value again before it is saved. |
| 4 | `.gitignore` ignores `/ios/` and `/android/` at the root only. | The module keeps its Swift files in its own `ios/` folder, which the old rule hid from git and from the build fingerprint. |
| 5 | The bar is hidden for the keyboard from the keyboard's position (`useReanimatedKeyboardAnimation`), and not before 0.7 s after the tabs arrive. | After sign-in the Ask field takes focus within a tenth of a second, while the tabs are still sliding in, and the system bar drops a hide that lands during that slide (found with the screen tests on a Release build; a Debug build is slow enough to miss it). |

## Supabase project inspection (agreement 12), 23 Dec 2026

Read with the Supabase CLI. The Supabase MCP server was not authorised in this session, so the plan tier and the Edge Function limits were not read from the dashboard.

- Project `scribe` (`thasvikhncxkztmxtqgd`), region us-east-2, healthy, Postgres 17.12.
- Empty before M0: no public tables, no users, no buckets, no Edge Functions, no migrations applied.
- Extensions available: `vector` 0.8.2, `pg_cron` 1.6.4, `pg_net` 0.20.4, `pgmq` 1.5.1, `pg_trgm` 1.6.
- Nothing found that contradicts PRD section 3.
