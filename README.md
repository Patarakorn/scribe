# Scribe

Scribe: a mobile second-brain app that captures screenshots, videos, slides, PDFs, AI chats and recordings, organizes them into areas, and lets you ask for and act on them later.

Built with Expo (React Native) and Supabase, with AWS for background work. See `CLAUDE.md` for the stack and agent skills.

## Layout

| Path | What lives there |
| --- | --- |
| `src/app` | Screens (Expo Router). `sign-in`, and the four tabs under `(tabs)` |
| `src/components`, `src/providers`, `src/lib` | Glass, tab bar, toast and other shared pieces; sign-in, theme and toast state; tokens and helpers |
| `packages/shared` | Code shared by the app, the Edge Functions and the workers: model IDs and queue message shapes |
| `supabase/migrations`, `supabase/tests` | The database, its access rules, and the tests that prove one person cannot reach another's data |
| `supabase/functions` | Edge Functions. `capture` takes a save in, `chat` answers a question in Ask (search, tools, a streamed answer), `pipeline-ping` proves the Supabase → AWS → Supabase round trip |
| `workers` | AWS Lambda functions and their SAM template (queue, dead-letter queue, dispatcher, durable worker) |
| `docs/DEVIATIONS.md` | Where the build differs from the PRD or the design, and why |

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
| `npm run typecheck` and `npm run lint` | Types and lint |
| `npm test` | Unit tests: design tokens, sign-in, toast, capture, review card, batch card and outbox logic, the Ask thread and its cards, reminders (repeat rules, lists and counts, the reminder sheet, date words, which alerts wait on the phone), shared schemas, queue messages, the ingest stages |
| `npm run test:functions` | Edge Function tests (Deno) |
| `supabase start` then `npm run test:db` | Migrations and row-level security, on a local database |
| `npm run e2e` | Screen tests (Maestro) on a simulator, against the local database |
| `npm run roundtrip` | Sends a test message through the deployed Edge Function and waits for the worker's answer |
| `node scripts/acceptance-m1.mjs --local` | Saves the grocery screenshot and six photos on the local stack and checks the card, the Areas and the six saves. Without `--local` it times the same against the hosted project with the real model (needs `.acceptance-account.local`) |
| `node scripts/acceptance-m2.mjs --local` | Saves a grocery screenshot, a pasted AI chat and a flyer on the local stack and checks that they open as a list, a thread and an event, that the first save in a new Area paints its cover, and that a new context note rewrites a save. Without `--local` it does the same against the hosted project with the real models, and paints one real cover |
| `node scripts/acceptance-m3.mjs --local` | Asks the reference questions on the local stack as the `demo` account and checks the cards, the steps, the source labels, that context chips keep the search inside them, stop, and that location is stored nowhere. Without `--local` it makes its own saves on the hosted project, asks with the real models and web search, and removes what it made |
| `node scripts/acceptance-m4.mjs --local` | Completes a weekly reminder on the local stack and checks that the finished occurrence is kept and the reminder moves to its next day, that sending the same completion twice changes nothing, that a second person can neither read nor move it, and that a capture suggests no reminder while "Suggest reminders from captures" is off. Without `--local` it does the same against the hosted project and asks the real model to "remind me every Monday at 7am" |
| `node scripts/seed-demo.mjs` | Fills the local `demo` account with the design's library (six Areas, 35 saves, their search passages, five past conversations and the Reminders boards' nine reminders). `npm run e2e` runs it first. Local only |

`src/lib/tokens.ts` is generated. Change `scripts/build-tokens.mjs` and run `npm run tokens`.
`supabase/functions/_shared/shared` is a generated copy of `packages/shared/src`. Run `npm run sync:shared` after changing the source.

### Screen tests

The screen tests sign in with accounts that exist only on the local database (`supabase/local/test-users.json`). Flows 14 on use the `demo` account, whose library `npm run e2e` seeds from `scripts/seed-demo.mjs`.

```bash
supabase start
npm run seed:local
npm run functions:local                      # in a second terminal: the capture and chat functions, with the stand-in model
npm run worker:local                         # in a third: reads the saves
eval "$(node scripts/local-stack.mjs)"       # points the build at the local database
EXPO_PUBLIC_E2E=1 npx expo run:ios --configuration Release
npm run e2e
```

Install Maestro with `brew trust mobile-dev-inc/tap` and `brew install mobile-dev-inc/tap/maestro` (plain `brew install maestro` is a different program). `npm run e2e` finds Homebrew's Java by itself. For the length of the run it turns password AutoFill off on the simulator, because Maestro cannot dismiss the system's "Save Password?" sheet. The flows expect the on-screen keyboard, so in the Simulator app leave I/O → Keyboard → Connect Hardware Keyboard off.

## Accounts

Scribe is invitation only and sign-ups are off. Add a person in the Supabase dashboard under Authentication → Add user, with "Auto confirm user" on. Their profile row is created automatically.
