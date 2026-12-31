# Still to check on the Mac

> **Since 31 Dec 2026:** everything here that could run on the Mac has been done on the merged tree, and each milestone's results are in `docs/DEVIATIONS.md`. The files `m11.md` to `m16.md` were cut down to the items that need the hosted project, a phone or Perce, and the deploy steps. What follows is how they were worked through.

M11 to M16 (`docs/PLAN-M10-M16.md`) were built in a Claude Code cloud session: a Linux container with no simulator, no phone, no hosted project and no real model. Each milestone has a file here, `m11.md` to `m16.md`, that lists what the cloud session could not check, written for the agent that opens the branch on Perce's Mac.

## What the cloud session did and did not check

| Checked there, on every branch | Not checked there |
| --- | --- |
| `npm run check`: types for the app and the workers, lint, unit tests, Edge Function tests | Anything on a simulator: the screen tests (Maestro) and the hand walk as `walk` |
| `npm run test:db` on a fresh local database (through `scripts/cloud-stack.sh db`) | Native code: a build of the app, the Swift targets in `targets/` and the modules in `modules/` |
| The milestone's `scripts/acceptance-m1x.mjs --local`: local database, Edge Functions and worker with the stand-in model (through `scripts/cloud-stack.sh run`) | Anything a real model decides: the hosted acceptance runs, three in a row |
| The same checks again in CI on the pull request | The hosted project: no migration was pushed and nothing was deployed |
| | A real phone: the keyboard, dictation, haptics, Back Tap, the share sheet from another app |

So the server side and the logic are tested, and the screens are written from the code and the unit tests but have never been drawn. **The new Maestro flows were written without being run.** Expect some to fail because the flow is wrong (a missing `testID`, a label, a scroll), not the app; correct the flow first, and only then decide the app is at fault.

## For the agent on the Mac

When Perce asks you to test a milestone, or you are on one of its branches:

1. Read the milestone's file here from top to bottom before running anything. Its first section says what the cloud session already ran, so you do not repeat it, and which other branch it builds on.
2. Bring the stack up as `README.md` says ("Screen tests"): `supabase start`, `supabase db reset` (the branch has a migration), `npm run functions:local`, `npm run worker:local`, `npm run e2e:build`, and `npm run seed:walk` followed by signing out and in on the development simulator.
3. Work through the items in order. Each one says what to do, what must be true, and where to start if it is not.
4. Write the outcome under the item, in the file: change `- [ ]` to `- [x]`, add the date and one line of what you saw. If it failed, fix it the usual way (a failing test first, `npm run check`, the touched e2e tags and `--smoke`), then write what was wrong and what changed.
5. Items marked **Perce** need him: a phone, a voice, a hosted deploy, or a choice about how something reads. Do not tick them. Collect them and put them to him at the end.
6. When every item you can do is ticked, move what happened into the milestone's section of `docs/DEVIATIONS.md` ("Walked by hand on the simulator", "Found by the screen tests", "Known limits"), as M10's section does, put the walk's screenshots in `docs/walkthrough/m1x/`, and delete the milestone's file here. When the last file goes, delete this folder and its line in `CLAUDE.md`.

Nothing is pushed to the hosted project and no EAS build is started without Perce asking for it. The **hosted** items wait for that.

## How an item is written

```markdown
### V4. One emoji pin for a place saved twice (walk)

- [ ] Not checked yet
- **Why not in the cloud:** needs the map on a simulator.
- **Do:** as `walk`, save `fixtures/m11/steak-1.jpg`, then `steak-2.jpg`. Open the Area's map.
- **Passes when:** there is one pin with the Area's emoji, and its card lists both saves.
- **If it fails:** grouping is `groupPlaces` in `src/lib/places-logic.ts` (unit-tested); the pin is drawn in `src/components/places/area-map.tsx`.
```

The word in brackets says what kind of check it is:

| Kind | Meaning |
| --- | --- |
| screen | Maestro flows: `npm run e2e -- <numbers>` after `npm run e2e:build` |
| walk | By hand on the development simulator as the `walk` account |
| native | Needs a native build: `npx expo run:ios`, or Xcode for a target |
| hosted | Needs the hosted project and the real models; waits for Perce to say deploy |
| Perce | Needs Perce himself |

## In a cloud session again

`scripts/cloud-stack.sh setup` installs Deno and the Supabase CLI, starts Docker and the local stack. `scripts/cloud-stack.sh db -- supabase test db` and `scripts/cloud-stack.sh run -- node scripts/acceptance-m7.mjs --local` then run against the checkout they are called from. Expo's docs site is not reachable from there; the same pages are in Expo's repository, at `https://raw.githubusercontent.com/expo/expo/sdk-58/docs/pages/…`.
