# Releasing Scribe to TestFlight

What is left to do by hand to put Scribe on the friends' phones (PRD section 15, M9). Everything
before this point is built and tested on the simulator; these steps need the Apple Developer
Program, which a simulator does not.

Run EAS commands as `npx --yes eas-cli@latest <command>`. Cloud builds use the Expo plan's build
minutes.

## 1. Join the Apple Developer Program

1. Enroll at <https://developer.apple.com/programs/enroll/> with the Apple ID that will own the app (99 USD a year). Approval can take a day or two.
2. In App Store Connect, accept the agreements the account holder is asked for. A build cannot be uploaded until they are accepted.

## 2. Set up signing and push (once)

```bash
npx --yes eas-cli@latest whoami
```

```bash
npx --yes eas-cli@latest credentials -p ios
```

`credentials` asks for the Apple sign-in itself; enter it there, not in a chat. Let EAS manage:

- the distribution certificate and a provisioning profile for the app, `com.percemato.scribe`;
- a provisioning profile for the share extension, `com.percemato.scribe.share`;
- the App Group `group.com.percemato.scribe` on both (the share card hands links to the app through it);
- a **push key** (APNs). Expo's push service sends with this key, so without it no suggested-reminder alert arrives.

Then create the app record in App Store Connect (My Apps, +, New App) with the bundle ID `com.percemato.scribe`, or let the first `submit` create it.

## 3. Check what a build would upload

`eas.json` sets `requireCommit`, so a build uploads the last commit and nothing else: `Scribe-PRD.md` and the local `.env` files never leave this Mac. Commit first.

The app's two public settings come from the Expo project's environment variables, not from `.env.local`:

```bash
npx --yes eas-cli@latest env:list --environment production
```

It must list `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (the publishable key only, never a secret one).

## 4. Build and upload

```bash
npx --yes eas-cli@latest build -p ios --profile production
```

The `production` profile sets `SCRIBE_REMOTE_PUSH=1`, which is what gives the build its push entitlement (see `app.config.ts`). Note the build ID it prints, and when it has finished:

```bash
npx --yes eas-cli@latest submit -p ios --profile production --id BUILD_ID
```

Apple then processes the build for a few minutes before TestFlight shows it.

## 5. Testers

1. App Store Connect, TestFlight, Internal Testing: make a group and add each friend by the email of their Apple ID (up to 100 people, no review).
2. Assign the build to the group. Each friend gets an invitation and installs through the TestFlight app.

## 6. The friends' accounts

Scribe has no sign-up screen: accounts are made by hand.

1. Supabase dashboard, project `scribe`, Authentication, Users, Add user, Create new user.
2. Enter the friend's email and a password, and tick **Auto Confirm User**.
3. Send them the email and password yourself. Their profile row is made by a trigger when the account is created.

## 7. Check one real push

On a phone with the TestFlight build:

1. Sign in, and allow notifications when Scribe asks (Profile, Notifications, or after the first reminder).
2. In the Supabase dashboard, Table Editor, `devices`: the phone's row has a `push_token` that starts `ExponentPushToken[`.
3. Type a note with a date in it, such as "Hot pot Saturday", save it, and lock the phone.
4. Within about a minute an alert asks "Remind you Saturday morning?" with **Add reminder** and **Not now**. Add reminder puts it in Reminders without opening the app; Not now dismisses the suggestion; a tap on the alert opens Reminders.

If no alert comes, look in the Table Editor:

- `job_log` has a row for that save with the stage `alert`: its status says whether the step ran or failed, and its error says why.
- `reminders.alerted_at` is set on the suggested reminder once the push was handed to Expo.
- If the phone's `push_token` in `devices` has become empty, Expo answered that the token is no longer registered and the worker cleared it. Opening the app registers a new one.

## A later build

Steps 3 to 5 only. Build numbers count up by themselves (`autoIncrement`, kept on Expo's servers).

A build for this Mac's simulator or a phone signed with a free Personal Team is made without `SCRIBE_REMOTE_PUSH`, as before: it has no push entitlement, and everything else works.
