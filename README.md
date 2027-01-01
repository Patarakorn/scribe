# Scribe

Scribe: a mobile second-brain app that captures screenshots, videos, slides, PDFs, AI chats and recordings, organizes them into areas, and lets you ask for and act on them later.

Built with Expo (React Native) and Supabase, with AWS for background work. See `CLAUDE.md` for the stack and agent skills.

## Layout

| Path | What lives there |
| --- | --- |
| `src/app` | Screens (Expo Router). `sign-in`, and the four tabs under `(tabs)` |
| `src/components`, `src/providers`, `src/lib` | Glass, tab bar, toast and other shared pieces; sign-in, theme and toast state; tokens and helpers |
| `packages/shared` | Code shared by the app, the Edge Functions and the workers: model IDs, queue message shapes, what a link is and how a save is read |
| `targets/share` | The iOS share extension: the card that saves a link or photos from another app (Swift, added to the build by `@bacons/apple-targets`). `targets/share/_shared` is compiled into the app as well: it holds "Save to Scribe", the action a Shortcut uses to hand Scribe a screenshot |
| `modules` | Small native modules of our own: the emoji keyboard, place search through MapKit, and whether the clipboard holds a link |
| `supabase/migrations`, `supabase/tests` | The database, its access rules, and the tests that prove one person cannot reach another's data |
| `supabase/functions` | Edge Functions. `capture` takes a save in (from the app, or from the share card with its capture token), `chat` answers a question in Ask (search, tools, a streamed answer), `pipeline-ping` proves the Supabase → AWS → Supabase round trip |
| `supabase/functions/mcp`, `connect` | Scribe's library for another app (M16). `mcp` is an Edge Function that speaks the Model Context Protocol: four read-only tools, for an app the person approved through Supabase Auth's OAuth server. `connect` is the static web page where they approve an app or remove one; it is not part of the app and has no build step |
| `workers` | AWS Lambda functions and their SAM template (queue, dead-letter queue, dispatcher, durable worker). `workers/src/links` reads links: the guarded fetch, the page reader and the Supadata client. `workers/src/pdf` draws a PDF's pages as pictures with PDFium (WebAssembly, inside the bundle), for the deck |
| `docs/DEVIATIONS.md` | Where the build differs from the PRD or the design, and why |
| `docs/back-tap.md` | How to start a voice note in Scribe, or send it a screenshot, with a tap on the back of the phone: two Shortcuts and where to bind them (the first is also in the app, Profile › Back Tap shortcut) |

## Run the app

```bash
npm install
cp .env.example .env.local   # then fill in the two public Supabase values
npx expo run:ios             # first build; add --device to pick your iPhone
```

Only the publishable key belongs in `.env.local`. Secret keys never go in the app.

## Checks

| Command | What it checks |
| --- | --- |
| `npm run check` | Everything quick, at once: types for the app and the workers, lint, unit tests and Edge Function tests. About 5 seconds |
| `npm run typecheck` and `npm run lint` | Types and lint |
| `npm test` | Unit tests: design tokens, sign-in, toast, capture, review card, batch card and outbox logic, links, the players, the transcript and map views, the share card's files, the Ask thread and its cards, reminders (repeat rules, lists and counts, the reminder sheet, date words, which alerts wait on the phone), shared schemas, queue messages, the ingest stages, the link reader and its guard against private addresses |
| `npm run test:functions` | Edge Function tests (Deno) |
| `supabase start` then `npm run test:db` | Migrations and row-level security, on a local database |
| `npm run e2e` | Screen tests (Maestro) on their own simulators, against the local database. See "Screen tests" for running a part of them |
| `npm run roundtrip` | Sends a test message through the deployed Edge Function and waits for the worker's answer |
| `node scripts/acceptance-m1.mjs --local` | Saves the grocery screenshot and six photos on the local stack and checks the card, the Areas and the six saves. Without `--local` it times the same against the hosted project with the real model (needs `.acceptance-account.local`) |
| `node scripts/acceptance-m2.mjs --local` | Saves a grocery screenshot, a pasted AI chat and a flyer on the local stack and checks that they open as a list, a thread and an event, that the first save in a new Area paints its cover, and that a new context note rewrites a save. Without `--local` it does the same against the hosted project with the real models, and paints one real cover |
| `node scripts/acceptance-m3.mjs --local` | Asks the reference questions on the local stack as the `demo` account and checks the cards, the steps, the source labels, that context chips keep the search inside them, stop, and that location is stored nowhere. Without `--local` it makes its own saves on the hosted project, asks with the real models and web search, and removes what it made |
| `node scripts/acceptance-m4.mjs --local` | Completes a weekly reminder on the local stack and checks that the finished occurrence is kept and the reminder moves to its next day, that sending the same completion twice changes nothing, that a second person can neither read nor move it, and that a capture suggests no reminder while "Suggest reminders from captures" is off. Without `--local` it does the same against the hosted project and asks the real model to "remind me every Monday at 7am" |
| `node scripts/acceptance-m5.mjs --local` | Saves a YouTube, an Instagram, a TikTok and a web link on the local stack and checks that each becomes the right kind of save, that the long video opens as a transcript with chapters and the reel as a map with six places, that the share card's capture token can save a link and settle it and nothing else, that a wrong or revoked token is refused, that a second person's token cannot reach the first's saves, and that addresses that are not public pages are refused. Without `--local` it reads real links on the hosted project (a few link-reader credits) and removes what it made |
| `node scripts/seed-demo.mjs` | Fills the local `demo` account with the design's library (six Areas, 39 saves, their search passages, five past conversations, the Reminders boards' nine reminders, four goals, five facts, one combined guide with its three sources and one linked AI chat). `npm run e2e` runs it first. `--account <key>` fills another account in `supabase/local/test-users.json` with its own copy. Local only |
| `node scripts/acceptance-m6.mjs --local` | Makes recordings on the local stack the way the recorder does: one cut off after three segments (saved up to 3:00), and a 2-hour one of 120 one-minute segments with twenty of them sent late, as after a stretch with no connection. Checks that the long one becomes a chaptered transcript with every minute in it once and the typed notes in place, that "Transcribe again" rewrites it, that the sweeper deletes audio past its seven days and keeps the transcript, and that a second person and the share card's token can reach none of it. `--quick` makes the long one 12 minutes. Without `--local` it speaks the audio with this Mac's voice and runs on the hosted project with the real models (about 25 minutes), and removes what it made |
| `npm run worker:local -- --sweep` | One pass of the daily sweeper on the local stack. `--now 2027-01-10T00:00:00Z` runs it as if it were that day |
| `npm run seed:walk` | Gives the local `walk` account a copy of that library, for testing by hand. The screen tests never touch it |
| `npm run seed:prep` | Fills the local `prep` account: three saves about PM interviews with the offer to combine them, a video and the AI chat about it with the offer to link them, and one goal. For walking the two offers by hand; the screen tests seed it themselves |
| `node scripts/acceptance-m7.mjs --local` | Adds a goal and a fact, saves three notes on one topic on the local stack and checks that they are tagged to the goal and offered as one guide, that Combine writes one save with three pages and hides its sources, that the goal lists the guide and its reminders, that a later goal tags what is already there, that Undo and "Not now" hold, that a chat can be linked to a save and unlinked, that a correction offers one fact and saves nothing without the tap, and that a second person can reach none of it. Without `--local` it sends two PDFs and a handwritten page (`fixtures/m7/`, made by `scripts/make-fixtures-m7.py`) to the hosted project with the real models, and removes what it made |
| `node scripts/acceptance-m8.mjs --local` | Saves the push-day reel, a recipe reel, the 60-slide lecture PDF, a reel of places and a plain PDF on the local stack (with `npm run functions:local` and `npm run worker:local` running) and checks that the reel becomes a follow-along with its sets, reps and rests, the recipe one with ingredients whose ticks survive a rewrite, the lecture a deck of 60 pages each with a picture, a small picture and notes, that the plain PDF stays an article, that places carry their city and keep where they are across a rewrite, and that another account can read none of it. Without `--local` it runs against the hosted project with two public YouTube videos and the real models |
| `node scripts/acceptance-m9.mjs --local` | Takes a day to its 100 captures and its 8 hours of recording on the local stack and checks that the next capture and the next recording are refused with nothing saved; that a note naming a day gets a suggested reminder; that "Delete account and data" followed by Undo leaves the account whole; and that without Undo its rows, its files in all four buckets and its sign-in are gone while another person's stay. It makes three accounts of its own and removes them. Without `--local` it runs against the hosted project, where the alert for the suggestion goes through the Expo push service to a made-up phone |
| `node scripts/acceptance-m11.mjs --local` | Saves the same restaurant twice and a screenshot of Scribe that only shows its name on the local stack (pictures in `fixtures/m11/`, made by `scripts/make-fixtures-m11.py`) and checks that the two saves are one real place at one position, that the screenshot stores no place, that a renamed, moved and removed place survives two rewrites and Undo brings it back, that `scripts/merge-places.mjs` says what it would merge row by row, merges and then finds nothing, that another account can read and change none of it, and that both pictures sent at the same moment are one place too. Without `--local` it runs against the hosted project with the real models; run it three times in a row |
| `node scripts/merge-places.mjs` | The one-off clean-up after M11: says which saved places on the local stack are the same real place (same name and neighbourhood, never two cities) and would become one, with every row, its pin and its save listed under the place, and the names it keeps apart. Read that before `--write`: a merge cannot be undone in the app. `--write` merges them; `--user <id>` keeps to one person; `--hosted --user <id>` does it on the hosted project, and without `--hosted` it refuses anything but this machine |
| `node scripts/acceptance-m12.mjs --local` | Saves a note on the local stack (with `npm run functions:local` and `npm run worker:local` running), edits a paragraph of what Scribe wrote and checks that the edit is stored and marked, that an edit typed over words that have since changed is refused, that Ask brings the save back for a question only the new words answer, that a rewrite around a new context note keeps the edit, and that "Rewrite from the original" takes it away again, from the save and from Ask. It also checks that goals keep the order they are put in, and that a second person can edit, rewrite, reorder and change nothing. It makes two accounts of its own and removes them. Without `--local` it runs against the hosted project and the real models |
| `node scripts/acceptance-m13.mjs --local` | Saves the grocery screenshot on the local stack with and without the note "friction log for my app Scribe" and checks that the note files it in App Notes with no reminder; that a note changed on a read save writes it again and moves it only if Scribe had filed it; that two photos with a shared context become one save with a page and a note for each, that two without one stay two saves, and that a photo can be added to a save that exists; that an added reminder follows a moved save and a suggested one is made again or dropped, before and after the save is read; that an Area gets a line about what it holds, never over one the person wrote, which reaches filing and which nobody else can read; and that no Area named after the medium is made. Without `--local` it sends the two friction-log screenshots in `fixtures/m13/` (made by `scripts/make-fixtures-m13.py`) to the hosted project with the real models, and removes what it made. Run the hosted one three times in a row |
| `node scripts/acceptance-m14.mjs --local` | Adds a PDF, a note and a voice note to a photo on the local stack and checks that they become one save with a page for each, written from all of them, filed where the photo was; that a photo and a note added to a recording leave it a recording, listed in its transcript, its write-up and its search lines, and that taking one out again makes it a save of its own; that a photo attached while a recording runs is listed at its second once the recording is read; that words the person edited reach a save made by adding, and that an edited save keeps its words when a page is added; that the twenty-first page is refused; and that a lecture recorded with its slides attached (`fixtures/m14/`) knows which slide was up when, keeps that when it is written again and matches again after "Transcribe again"; and that nothing stays hidden or locked: what an add leaves out is a save of its own, two adds to one save at the same moment both land, a save deleted while it was being written and brought back is not left "Rewriting", what was attached to a recording removed by itself is given back, and (local only) one pass of the sweeper shows again what is hidden behind nothing. Without `--local` it runs against the hosted project with the real models, where the slide times are checked for shape only. Run it three times in a row |
| `node scripts/make-m14-fixtures.mjs` | Writes `fixtures/m14/table-of-answers-slides.pdf` again: the five slides the stand-in lecture is about, one of which is never talked about. The stand-in reads the same five from `FAKE_TABLE_SLIDES` in `packages/shared/src/fake-deck.ts` |
| `node scripts/acceptance-m15.mjs --local` | Saves two pictures on the local stack the way the share card does, with the phone's capture token and no session (with `npm run functions:local` and `npm run worker:local` running): the server keeps the thumbnail and signs one upload address, the picture is put there, confirmed, settled with the card's Area and note, and read. Checks what the address is good for (that one path, never over a file that is there, until a file is there for two hours), that the token still cannot save a PDF or a note, use any other action, reach an older save or read anything back, that it reaches only what its own phone's card saved (not a save the app made, another phone's or a deleted one), that a thumbnail must be a small JPEG and a file that is not a JPEG is not read, that a second person can reach none of it, that the day's limit refuses a picture before anything is stored (also six at once, and whatever time zone the request names), and that the token is dead after sign-out. Without `--local` it runs the same against the hosted project and removes what it made |
| `node scripts/acceptance-m16.mjs --local` | Connects a made-up app to one of two accounts on the local stack (with `npm run functions:local` and `npm run worker:local` running), through the page's own logic and Auth's OAuth server, and checks that the four tools of `mcp` answer with that person's saves, Areas and reminders and nothing of the other person's, no file path and no coordinates; that the same token changes nothing through the Data API, reads there only the rows the tools show, sees no other table, reaches no file and is refused by `chat`, `capture`, `account` and Auth; that the day's 301st call is refused; that removing the app on the page stops it at its next request and leaves its token nothing to read; and that a token of an app's session without `client_id` is still treated as an app's. It makes two accounts and one registered app of its own and removes them. Without `--local` it runs against the hosted project |
| `node scripts/connect-local.mjs --check` | Serves the page in `connect` against the local stack, with the headers it will be hosted with, and walks it in headless Chrome (`CHROME_PATH`, or the usual places): sign-in, the request with the app's name and address, Allow back to the app, the question asked again for an app allowed before, the refusal of a request for more than Scribe gives, the refusal to open in another site's frame, Connected apps and Remove. Needs `npm run functions:local`. Without `--check` it serves the page at `http://127.0.0.1:3000/oauth/consent` until stopped |
| `npm run seed:edge` | Makes the three local accounts for the M9 edges again: `capped` (at the day's 100 captures), `longday` (at the day's 8 hours of recording) and `leaver` (the one that is deleted). The screen tests reset them before the flows that use them |
| `node scripts/make-m8-fixtures.mjs` | Writes `fixtures/m8/lecture-14-island-biogeography.pdf` again: sixty slides from the list in `packages/shared/src/fake-deck.ts` |

`src/lib/tokens.ts` is generated. Change `scripts/build-tokens.mjs` and run `npm run tokens`.
`supabase/functions/_shared/shared` is a generated copy of `packages/shared/src`. Run `npm run sync:shared` after changing the source.

### Screen tests

The screen tests use accounts that exist only on the local database (`supabase/local/test-users.json`). Flows 01 to 13 and a few later ones use `owner` and `friend`; the rest use the `demo` account, whose library `npm run e2e` seeds from `scripts/seed-demo.mjs`. Flow 68 (combine) uses `prep`, seeded from `scripts/seed-prep.mjs`.

```bash
supabase start
npm run functions:local      # in a second terminal: the capture and chat functions, with the stand-in model
npm run worker:local         # in a third: reads the saves
npm run e2e:build            # the test app: a Release build with EXPO_PUBLIC_E2E=1, pointed at the local database
npm run e2e
```

They run on simulators of their own, named `Scribe E2E 1` to `3`, which `npm run e2e` and `npm run e2e:build` create and start as needed. The development simulator and its Debug build are left alone, so a run can go on in the background. `npm run e2e:build` is needed again after a change inside the app (about two minutes); `npm run e2e` says so when the test app is older than the code. A change to a flow or a script needs no build.

| Command | What runs |
| --- | --- |
| `npm run e2e` | Every flow, on one simulator. About 30 minutes |
| `npm run e2e -- --lanes 3` | Every flow, side by side on three simulators. About 11 minutes. `npm run e2e:build -- 3` installs the test app on all three |
| `npm run e2e -- --smoke` | The ten flows tagged `smoke`, one per part of the app. About 5 minutes on one simulator, 2 on three |
| `npm run e2e -- --tags ask,reminders` | The flows of those parts. Each flow's `tags:` names its part: `auth`, `capture`, `areas`, `saves`, `ask`, `reminders`, `links`, `recording`, `profile`. `journey` picks the five walks from one end of the app to the other (flows 79 to 83). `quick` picks the five flows of capture from outside the app (130 to 134) |
| `npm run e2e -- 37 38` | Flows by number, or by file name |
| `npm run e2e -- --failed` | Only the flows that failed last time |
| `npm run e2e -- --list` | Shows what would run, and runs nothing |

A failing flow does not stop the run. The summary at the end lists every flow with its time, names the ones that failed and says where their screenshots are.

Flows do not type the sign-in: the test app is launched with the account's name (`arguments: e2eAccount`) and signs in by itself, which only a build made with `EXPO_PUBLIC_E2E=1` does (`src/lib/e2e-sign-in.ts`). Flows 01 and 02 type it, as the test of the sign-in screen. Rows of the demo library are named in flows as `${ID_ITEM_GROCERY}`; the runner fills these in from the seed. With several simulators each one has its own copy of the demo library (`demo`, `demo2`, `demo3`), so demo flows can run on any of them, while the `owner`, `friend` and `prep` flows stay together on the first.

The recorder in a test build has a stand-in microphone: every segment is one stored clip, a segment closes every 5 seconds, not every 60, and the stand-in model writes its lines ("Part 3. …"). The recorder has two test switches under its buttons, "Test: offline" and "Test: call", because Maestro can neither cut the simulator's connection nor ring it. The real microphone is tested by hand on the Debug build.

Install Maestro with `brew trust mobile-dev-inc/tap` and `brew install mobile-dev-inc/tap/maestro` (plain `brew install maestro` is a different program). `npm run e2e` finds Homebrew's Java by itself. The test simulators have password AutoFill off, because Maestro cannot dismiss the system's "Save Password?" sheet, and always show the on-screen keyboard.

### The share card

The share card is its own target, so a change to `targets/share` needs a native build (`npx expo run:ios`), not a reload. It talks to the `capture` function with a capture token that Scribe makes at sign-in and removes at sign-out; the server keeps only the token's hash. To try it on a simulator, sign in to Scribe, open a page in Safari, choose Share, then Scribe. It takes photos too, up to ten at a time: share them from Photos. The token can save a link or one picture and settle it, and nothing else, and it reaches only the saves its own phone's card made (`items.card_device_id`); `docs/DEVIATIONS.md` (M15) says what a stolen one could do.

`scribe://capture` opens the capture sheet from outside the app, and `?mode=note`, `camera`, `record`, `voice` or `reminder` goes straight to that source. On a simulator: `xcrun simctl openurl booted 'scribe://capture?mode=voice'`. `docs/back-tap.md` binds `scribe://capture?mode=voice` to Back Tap as a Shortcut called "Voice note", so a double tap on the back of the phone starts a voice note; the same steps are in the app under Profile › Shortcuts › Back Tap shortcut.

The Supadata key that reads videos and reels lives in Parameter Store. Store it with `node workers/scripts/wire-secrets.mjs supadata`. The local worker uses a stand-in reader unless `SUPADATA_API_KEY` is set.

## Release

`eas.json` holds the build profiles and `docs/RELEASE.md` the steps to TestFlight, in order: joining the Apple Developer Program, credentials, the build, the testers, the friends' accounts and one real push. Remote push is compiled in only when `SCRIBE_REMOTE_PUSH=1` is set (the `preview` and `production` profiles set it), so a build signed with a Personal Team still works.

## Accounts

Scribe is invitation only and sign-ups are off. Add a person in the Supabase dashboard under Authentication → Add user, with "Auto confirm user" on. Their profile row is created automatically.
