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

## Supabase project inspection (agreement 12), 23 Dec 2026

Read with the Supabase CLI. The Supabase MCP server was not authorised in this session, so the plan tier and the Edge Function limits were not read from the dashboard.

- Project `scribe` (`thasvikhncxkztmxtqgd`), region us-east-2, healthy, Postgres 17.12.
- Empty before M0: no public tables, no users, no buckets, no Edge Functions, no migrations applied.
- Extensions available: `vector` 0.8.2, `pg_cron` 1.6.4, `pg_net` 0.20.4, `pgmq` 1.5.1, `pg_trgm` 1.6.
- Nothing found that contradicts PRD section 3.
