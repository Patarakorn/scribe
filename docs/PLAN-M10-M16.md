# Scribe after the first real day of use: friction fixes and ideas (M10 to M16)

Perce's plan of 29 Dec 2026, kept here word for word so that every session, on the Mac or in the cloud, builds from the same text. M10 is merged. M11 to M16 were built in a cloud session: what that session could not check is in `docs/verify/`.

## Context

Perce used Scribe on his phone on 29 Dec 2026 and logged what got in the way, inside Scribe itself. The logs are 24 live saves in the hosted project (Area "App Notes": 13 recordings, 9 screenshots, 1 typed note, 1 combined document), read with `supabase db query --remote --read-only`, plus the points in his message (chat composer, editing, map, save top bar). This plan turns every one into a change, in seven milestones that are each one pull request. M10 is the one-shot batch of fixes; the later ones are features.

What the data and code showed, beyond the logs themselves:
- The steak place is **6 `places` rows from 5 saves** (4 of them App Notes screenshots). Places are made per save with no matching across saves, any named place is stored, and two were geocoded alone to the wrong part of Bangkok. No code deletes or edits a place.
- The context note is **never seen by the step that picks the Area**: it is saved after the item is created. That is also why a friction-log screenshot was filed and given a reminder as a restaurant.
- Area rename **exists**, but only on a long press of a card in the Areas grid, so it was not found.
- Scribe made, and Perce deleted, three Areas named after the medium ("App Screenshots", "Voice Notes", "Recordings").
- The save bar's Share button opens a menu that also holds "Show as"; the view pill reaches only one other view; the title is editable only in the article (a recorded choice, `docs/DEVIATIONS.md:194`, now reversed).

Decisions taken with Perce (29 Dec 2026): edit everything asked about (Area name and emoji, a save's title and text, places and to-dos, facts and goals); photos picked together with a shared context become one save, without context one per photo; one pin per real place, passing mentions make no place, any place removable; view tabs in the save bar; the Ask X becomes a new-chat icon shown only in a chat; audio kept by default with a switch; a typed or dictated note per photo, no drawing; all four ideas are build phases.

## Each milestone runs the usual way

Plan-mode pass with scope questions where a milestone says so, a numbered success definition, failing tests first, hand walk on the simulator as the `walk` account, `npm run check` after every change, the touched e2e tags plus `--smoke` after a fix, the whole suite once before the PR. Ask at the start of each: merge after checks, and deploy to hosted. Anything a model decides gets its hosted acceptance script run three times in a row. Labels in sentence case. Expo APIs are looked up with `npx @expo/agent-cli docs:search` before use.

---

## M10. Fixes (one shot, no model changes)

**Ask**
- **Composer in two rows** (`src/components/ask/composer.tsx`): track content height with `onContentSizeChange`. One line stays as today; from two lines the field takes the full width and plus / mic / send move to a row under it. Stay expanded until the draft is empty, so the layout cannot flip back and forth as the width changes.
- **Stuck at two lines**: reset the tracked height when the draft becomes `''`, and remount the field on send and clear (key on a send counter).
- **Dictated text comes back after send**: `onRound` ends dictation but the listeners stay, so the final result rewrites the draft. Add a cancelled flag checked in `onText`, and `Speech.abort()` on send (`src/lib/dictation.ts`, `composer.tsx:102-131`).
- **X button** (`ask-screen.tsx:265`, `ask-store.ts:189`): new-chat pencil icon, rendered only when there is a thread or a draft; `clear()` no longer bumps `focus`.
- **Bounce on keyboard dismiss**: reproduce on the simulator first. Likely cause: thread bottom padding comes from JS `useKeyboardState` and each change calls `scrollToEnd` (`ask-screen.tsx:119,196`, `thread.tsx:139-162`) while the composer moves on the UI thread. Drive the padding from the same Reanimated keyboard value and drop the scroll on padding change.
- **Drawer delete** (`drawer.tsx:42-70`): replace the long-press context menu, whose lifted preview pokes past the drawer, with `SwipeRow` delete and the Undo toast, as Files and goals do.

**Press feedback**
- `src/components/press.tsx:88-92`: remove the white flash as the default; press feedback is the scale plus a slight dim. Keep `flash` as an opt-in for filled buttons (primary button). One change covers the 68 users, including every Ask card row and the "Thought for…" toggle.

**Areas**
- **Areas index**: pull to refresh (`RefreshControl` on `Screen`, calling the existing `refetchLibrary`); the empty and error states move inside the scroll view (today they are an absolute `overlay`, `screen.tsx:31`, `areas/index.tsx:33-47`).
- **Area detail** (`areas/[id].tsx`): pull to refresh, keeping the stretchy cover; stop the zoom transition's pull-down dismissal with expo-router's `usePreventZoomTransitionDismissal` (check the docs for keeping the edge swipe), so Back is the way out.
- **Rename where it is looked for**: a "…" button on Area detail opens the existing `AreaMenu`; tapping the Area title starts the rename.

**After capture**
- **Success state** (`src/providers/capture.tsx:314` `closeReview`): on Done, Skip, Return and the 10 s auto-close, a toast "Saved to 📱 App Notes · Reading…" with View; it turns to "Ready" when the item's status does. Same for the batch card.
- **No context field for typed notes, AI chats and recordings** on the review card (`review-card.tsx:177-190`); Area chips stay. Where the field remains (links, files) it is multi-line, grows, and has the dictation mic.

**Reminders**
- **Several suggestions** (`reminders/index.tsx:35-37`, `suggestion-card.tsx`): one card of fixed height showing the first, with "+2 more" opening a review sheet (Add / Dismiss per row, Add all). The tiles no longer move down per suggestion.

**Combine offer** (`proposal-card.tsx`, `relations-logic.ts:32`)
- The card lists the other saves (thumb and title, tappable, from `proposal.otherIds`, reusing `RelatedCard` in `footer.tsx:114`), shows on every save of the group, and in the transcript, map and deck views too.

**Profile**
- Edit name: tap the name, inline field, writes `profiles.display_name` (already allowed).
- Profile picture: pick, crop square, upload. Migration `profile_avatar`: `profiles.avatar_path`, column grant, a storage policy for `derived/<uid>/avatar.jpg`.

**Audio kept**
- `profiles.settings.keep_audio`, default on, with a switch "Keep original audio" in Profile. When on, `audio_delete_after` is not set at stop (`capture/handler.ts:1046`, `sweeper-core.ts:89`) and the sweeper skips. Migration clears `audio_delete_after` on audio not yet deleted (the first recordings expire 5 Jan 2027). "Delete audio" on a recording; the "Audio is deleted on…" line shows only when the switch is off.

Tests first: unit tests for composer layout state, dictation cancel, suggestion stacking, proposal rows, keep-audio in the sweeper and handler; pgTAP for the avatar policy; new Maestro flows for two-row composer, new-chat icon, drawer swipe delete, pull to refresh, Area rename from detail, success toast, name edit.

## M11. Places: one pin per real place

- **Same place across saves**: the understand prompt (`packages/shared/src/prompts.ts:220`, `understand.ts:356`) is given the person's existing places near the save's Areas as `p1…` lines, and each place it returns may say `same_as: p1`. Migration `places_merge`: `places.merge_id`, `places.user_edited`, `places.removed_at`. A matched row takes the located row's coordinates, which ends the lone wrong-city geocode. The client groups by `merge_id` (`places-logic.ts:116-212`): one pin, one list row, and the place card lists every save it came from.
- **Passing mentions make no place**: each returned place carries `about: true|false` (is the save about going there or remembering it); only `about` places are stored. Hosted acceptance, three runs: the reel makes a place, a screenshot of Scribe showing its name does not.
- **Rewrites respect edits** (`stages.ts:353-363` deletes and reinserts today): keep rows with `user_edited` or `removed_at`, as actionables already do (`stages.ts:347`).
- **Remove, rename, move**: on the place card and by swipe in the list (`place-card.tsx`, `places-sheet.tsx`): Remove from map (Undo), Rename, Move pin (search with `modules/place-search`). RLS already allows it; realtime (`places.ts:40-58`) updates open maps.
- **Emoji pins, no numbers**: single places are native markers with the Area's emoji as monogram and a tint (`AppleMapsMarker.monogram`, already used in `ask/cards/near-card.tsx:37`), chosen with `selectMarker`. First step is a spike on the simulator; fallback is an annotation with the emoji as text. A save in several Areas uses the first in Areas order (`footer.tsx:24`). Cluster bubbles lose the dark ring. List rows show the emoji badge; tapping a row still moves the camera and opens the card. Numbered pin images and `scripts/build-pins.swift` output are deleted once nothing reads them.
- **One resolver**: `locatePendingPlaces`/`appleResolver` and `mapsResolver` (`place-resolver.ts`) share the merged-place check so a pending place is located once.
- **Clean-up of what is there**: a one-off script merges rows with the same normalised name and neighbourhood per user; Perce removes the App Notes strays by hand, which is the walk of the remove action.

## M12. The save page, and editing what Scribe wrote

- **Top bar** (`glass-bar.tsx`, `save-screen.tsx:103-126,247`): Back; view tabs from `availableViews` with `viewLabel` and `VIEW_ICONS` (scrolls sideways past three); icon buttons Share, Ask, "…". No title in the bar. A save with one view has no tabs. Choosing a tab switches for the visit; "Make this the default" is in "…" (that is what writes `setSaveView` and the correction).
- **Share** opens `Share.share` directly (`save-screen.tsx:166-170`). `share-menu.tsx` becomes the "…" menu: Open original, Add or edit context, Edit, Make default view, Delete (with Undo, `useDeleteSave`).
- **Title in every view**: lift the article's press-to-edit headline (`article.tsx:116-134`) into one shared component used by transcript, list, thread, steps, media, deck; event shows and edits `item.title`. `saveHeadline` and the `title_edited` guard already exist.
- **Edit mode** ("…" › Edit): the summary line, article paragraphs and transcript lines become editable text; Done saves. Migration `item_edits`: `items.text_edited`; the worker keeps edited text on rewrites the way it keeps an edited title (`stages.ts:328`), and "Rewrite from the original" in "…" clears it. Edited text is re-chunked so Ask finds it.
- **Context note any time**: `ContextCard` (`article.tsx:35-84,141`) can be added when there was none, from "…" in every view.
- **Facts and goals** (`memory-sections.tsx`, `memory.ts`): facts wrap to full text and edit multi-line (the goal page's pattern, `goal-screen.tsx:68-85`); emoji editable on both with `EmojiKeyboard`; drag to reorder goals (`goals.sort`).
- **Suggested reminders and to-dos**: a suggestion's title and date are editable before Add (opens the reminder sheet); action items stay as they are (already editable).

## M13. Capture with context, and better filing

- **Compose before saving, for photos, camera and PDFs**: after the picker, a full-height sheet: the thumbnails, a roomy multi-line context field with the dictation mic, a note under each photo, Save. Context stays optional, so it costs one tap.
- **The note reaches triage**: `buildCreate` (`capture-logic.ts:143-162`) sends the note with the create, for files as it already can for links (`packages/shared/src/capture.ts:36,48`); `triage()` (`capture/handler.ts:573-616`) reads it. A note changed after the save is ready goes through the `rewrite` action, not a bare column update (`library.ts:213`).
- **Photos together**: photos saved with a shared context are created as today with one `import_batch_id` and then combined at once by a new user-started `combine` action that reuses `capture/relations.ts:57-110` and `workers/src/pipeline/combine.ts` (one page per photo, each photo's own note beside it). Without context: one save per photo and the batch card, as today.
- **Suggestions follow the save**: when the context or the Areas of a save change, its still-suggested reminder is dropped and made again (`stages.ts:370-374`), and an added reminder that only inherited its Areas follows the save (`reminder-areas.ts:9-24`).
- **Rolling Area summaries**: migration `area_summary`: `areas.summary`, `areas.summary_edited`. The worker updates it after a save finishes (previous summary plus the new title and summary line, one small call). `areaLines` (`prompts.ts:14`) adds it to triage and to re-filing. Editable in the Area menu as "What goes here".
- **No Areas named after the medium**: a rule in the triage prompt, with the three real cases as tests.
- Hosted acceptance, three runs: a screenshot with the note "friction log for my app Scribe" lands in App Notes with no restaurant reminder.

## M14. Mixed-source saves (own plan pass first)

- "Add to this save" in "…": a photo, PDF, note or voice note joins an existing save through the same `combine` action.
- In the recorder: attach a photo or PDF while recording, stamped with the time like `recording_notes`.
- Lectures: slides from a PDF matched to the transcript by time and content, shown in the deck view beside the transcript.
- Scope questions before building: how a mixed save reads (one guide or tabs per source), and how slides are matched.

## M15. Quick capture from outside the app

- `scribe://capture` opens the capture sheet (today it redirects to `/`, `src/app/(tabs)/capture.tsx`), with `?mode=note|record|camera`. That alone works from a Shortcut bound to Back Tap.
- An App Intents target (as `targets/share` is built, `@bacons/apple-targets`): "Save to Scribe" takes an image, so a Shortcut can take a screenshot and open Scribe's compose sheet with it for context.
- The share extension accepts images (`targets/share/Info.plist:9-15`), with the capture token widened to image creates (`capture/handler.ts:233-292`).
- `docs/` gets the two-minute Back Tap set-up.

## M16. MCP server (own plan pass and a security review first)

- A new Edge Function `mcp` speaking MCP over HTTP, signed in per user through Supabase Auth's OAuth server (to confirm in the Supabase docs), every query under that user's RLS.
- Read-only first: `search_saves`, `get_item`, `list_areas`, `list_reminders`, sharing the code behind `supabase/functions/chat/tools.ts:319-409`. Writing (`save_note`, `create_reminder`) comes after.
- Rate limits through `usage_daily`; nothing in the client bundle.

---

## Which log goes where

| Log or point | Milestone |
|---|---|
| Composer two rows, stuck height, dictated text returns, X button, keyboard bounce, drawer overlay, white glow | M10 |
| Areas refresh and empty state, pull down in an Area, edit Area names | M10 |
| No success state, context redundant for notes and voice | M10 |
| Several suggested reminders, combine card does not say which save | M10 |
| Edit name and profile picture, keep voice recordings | M10 |
| Restaurant twice, cannot delete, numbered pins, emoji, list to map | M11 |
| Save top bar, Share, views, title in transcript, Ask button size, editing memory | M12 |
| Context before the Area, context for many photos, room and dictation for context, wrong reminder that stayed, rolling summaries | M13 |
| Voice note plus picture, lecture plus slides | M14 |
| Back Tap | M15 |
| MCP | M16 |

## Verification

- Every change: `npm run check`. Migrations and policies: `npm run test:db`.
- Per milestone, on the simulator as `walk` (`npm run seed:walk`, then sign out and in): M10 type three lines in Ask, send by dictation, delete a chat by swipe, pull to refresh both Areas screens, rename from Area detail, save a note and see the toast; M11 save the same restaurant twice and see one emoji pin with two saves, then remove it; M12 switch views from the bar, share, edit a title in the transcript, edit a paragraph and rewrite; M13 two photos with a context become one save in the right Area.
- Screen tests: the touched tags (`ask`, `areas`, `capture`, `saves`, `reminders`, `profile`), `--smoke`, then `npm run e2e -- --lanes 3` once before each PR, after `npm run e2e:build`.
- Hosted, when Perce says deploy: `supabase db push --remote --dry-run` then push, deploy the changed functions and workers, a `scripts/acceptance-m1x.mjs` per milestone, three runs for M11 and M13.
- After each merge: stop the local stack and servers, delete the branch, leave `git status` empty.
