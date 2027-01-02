# Scribe

Mobile app built with **Expo (React Native)**, backed by **Supabase**, with **AWS** for extra infrastructure where needed.

## Stack
- App: Expo SDK 58 + Expo Router, TypeScript. Routes in `src/app/`, code under `src/` (see `AGENTS.md` for Expo's agent rules)
- Expo project: `@perce-mato/scribe` (ID `2c3a7d32-13e5-4aec-a05d-d348c502e07a`), linked in `app.json`
- Supabase client: `src/lib/supabase.ts`, reading `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from `.env.local` (also set as EAS env vars)
- Backend: Supabase (Postgres, Auth, Storage, Edge Functions), managed via the Supabase CLI (`supabase/` folder) and the Supabase MCP server (`.mcp.json`, scoped to the scribe project)
- Expo MCP server (`.mcp.json`): docs, EAS builds and app screenshots for Claude
- Supabase project: `scribe`, ref `thasvikhncxkztmxtqgd`, region `us-east-2` (Ohio)
- Cloud: AWS via the AWS CLI / AWS MCP server, home region `us-east-2` (other regions are denied on this account)
- Design: Apple Human Interface Guidelines — native feel first

## Project skills (`.claude/skills/`)
Load the matching skill before starting work in its area:
- **Expo**: `expo-overview` first, then `expo-router`, `expo-native-ui`, `expo-ui`, `expo-data-fetching`, `expo-animation`, `eas-*` for builds, updates and App Store submission
- **Supabase**: `supabase` for anything Supabase; `supabase-postgres-best-practices` before any schema, migration, RLS or SQL change
- **AWS**: `signing-in-to-aws`, `aws-sdk-usage`, `aws-sdk-js-v3-usage`, `aws-iam`, `aws-storage`, `aws-serverless`
- **Design**: `apple-design` for any UI work
- **Skills**: `find-skills` to discover more, `skill-creator` to write project-specific ones

Skills from GitHub are pinned in `skills-lock.json`. Update them with `npx skills update -p`.

## Checks
Run the cheapest check that can catch the mistake, and the full screen-test suite once. These checks are the gate before a task is done; they take the place of the `npx @expo/agent-cli smoke --ios` gate in `AGENTS.md`. "Smoke" below means `npm run e2e -- --smoke`.
- **After every change:** `npm run check` (types for the app and the workers, lint, unit tests, Edge Function tests, together in about 5 s). `npm run test:db` when a migration or policy changed.
- **After a fix to a screen:** only that part of the app, `npm run e2e -- --tags <area>` (`auth`, `capture`, `areas`, `saves`, `ask`, `reminders`, `links`, `recording`, `profile`; `journey` for the five end-to-end walks) or single flows by number (`npm run e2e -- 37 38`), then `npm run e2e -- --smoke` (ten flows, one per part of the app).
- **Once, before the pull request:** the whole suite, `npm run e2e -- --lanes 3` (about 11 min on three simulators, 30 on one), started in the background. A failure does not stop the run; rerun what failed with `npm run e2e -- --failed`, not the whole suite.
- The screen tests run a Release build on their own simulators (`Scribe E2E 1` to `3`), so the development simulator and its Debug build stay as they are. After a change inside the app, `npm run e2e:build` (about 2 min) before the next run; a change to a flow or a script needs no build.
- Test by hand as the `walk` account (`npm run seed:walk`): the screen tests never touch it, so a run in the background does not change what is on screen. The `prep` account (`npm run seed:prep`) holds the offers to combine and to link; the screen tests seed it again when they use it. The `capped`, `longday` and `leaver` accounts (`npm run seed:edge`) are at the day's capture limit, at the day's recording limit, and there to be deleted.
- After `npm run seed:walk` or `seed:edge`, sign out and in again on the development simulator: seeding sets the password again, which ends that account's sessions, and Ask, capture and account deletion then answer 401 until you do.
- Release: `eas.json` and `docs/RELEASE.md`. No EAS build is started without Perce asking for it.
- `docs/verify/m<NN>.md` (from M11 on) holds what a milestone still needs on the hosted project, a phone or from Perce, with its deploy steps: read the one for a milestone before deploying it. What each milestone's checks found is in its section of `docs/DEVIATIONS.md`.
- In a cloud session (Linux, no simulator): `scripts/cloud-stack.sh setup` once, then `scripts/cloud-stack.sh db -- supabase test db` and `scripts/cloud-stack.sh run -- node scripts/acceptance-m7.mjs --local`. What cannot be checked there is written down in `docs/verify/`, as its README says.

## Rules
- Never commit secrets. Keep keys in `.env` (gitignored); `EXPO_PUBLIC_` vars ship inside the app, so only the publishable key goes there, never a secret or service-role key.
- Every Supabase table gets RLS enabled with explicit policies.
- Schema changes go through `supabase migration new <name>`, never ad-hoc edits on the remote database.
- Install packages with `npx @expo/agent-cli install <pkg>`, not npm directly.

@AGENTS.md
