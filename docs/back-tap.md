# Capture with a tap on the back of the phone

Two Shortcuts, each bound to Back Tap, so that a save starts without finding Scribe first. Setting both up takes about two minutes.

- **Voice note** starts a voice note in Scribe at once: double-tap, talk, done. (Before M18 this Shortcut was called Quick capture and opened the capture sheet; the same Shortcut can still open any source, see the table.)
- **Screenshot to Scribe** takes a screenshot of whatever is on screen, Scribe included, and opens Scribe's compose sheet with it attached, ready for a line about what it is.

This guide was written before either was tried on a phone (`docs/verify/m15.md`, V9). The steps follow iOS 18; a menu may be named a little differently on another version.

The same steps are in the app: **Profile** › **Shortcuts** › **Back Tap shortcut**, with a button that copies the link for you.

You need to be signed in to Scribe. Signed out, the link opens Scribe's sign-in screen and nothing else, and "Save to Scribe" says "Open Scribe and sign in first."

## 1. Voice note

1. Open the **Shortcuts** app and tap **+**.
2. Tap **Add Action**, search for **Open URLs** and choose it.
3. Tap the faint **URL** and paste `scribe://capture?mode=voice` (in Scribe, **Profile** › **Back Tap shortcut** › **Copy link** puts it on the clipboard).
4. Tap the name at the top, choose **Rename** and call it **Voice note**. Tap **Done**.

Run it once from the Shortcuts app. The first time, iOS may ask whether the Shortcut may open Scribe; allow it. The voice note asks for the microphone the first time, as it does from the + button.

The same Shortcut can open something else instead. Put one of these links in step 3 (and name the Shortcut after it):

| Link | What it opens |
| --- | --- |
| `scribe://capture?mode=voice` | A voice note, already recording (the one above) |
| `scribe://capture?mode=reminder` | A reminder, listening: say it, and it is set |
| `scribe://capture` | The capture sheet, with every source |
| `scribe://capture?mode=note` | A note, with the keyboard up |
| `scribe://capture?mode=camera` | The camera |
| `scribe://capture?mode=record` | The recorder, already recording |

Good to know:

- The sheet opens over whatever screen Scribe was showing. Nothing you were doing is put away.
- If you are in the middle of writing a save (the compose sheet or a new Area), the link does nothing, so no typed words are lost.
- If a recording is already running, `mode=record` and `mode=voice` show that recording. They never start a second one and never stop the first.
- A second Shortcut with `scribe://capture?mode=reminder` (call it **Reminder**) can go on Triple Tap or the Action Button, if you would rather say reminders than record notes.

## 2. Screenshot to Scribe

1. In **Shortcuts**, tap **+**.
2. **Add Action** › search **Take Screenshot** › choose it.
3. Search **Save to Scribe** in the bar at the bottom and choose it. Its **Picture** should already say **Screenshot**; if it does not, tap it and pick **Screenshot**.
4. Optional: tap the arrow on the "Save to Scribe" action and fill in **Context** with words you want every one of these saves to start with, for example `Friction log for my app Scribe`. You can change or delete them in Scribe each time.
5. Search **Open URLs** and choose it. Shortcuts fills its URL with **Screenshot** by itself: tap that, choose **Clear Variable**, and type `scribe://capture` as the URL.
6. Rename the Shortcut **Screenshot to Scribe** and tap **Done**.

Run it once from the Shortcuts app. iOS may ask whether the Shortcut may pass the screenshot to Scribe; choose **Always Allow**, or it will ask every time.

What happens: the screenshot is taken, Scribe comes forward, and the compose sheet opens with the screenshot attached and your context filled in. Write what it is, or nothing, and tap **Save**. **Cancel** throws the screenshot away. Nothing is saved until you tap Save, and the screenshot is not put in Photos.

Why the last step is there: when Scribe is already on screen, which is the case when you screenshot Scribe itself, "Save to Scribe" has nothing to bring forward and Scribe would not notice the picture until later. The link tells it to look now. When Scribe was not on screen the step changes nothing.

If you run the Shortcut again while a compose sheet is open, the open one is left as it is and the new screenshots wait; once you save or cancel it, they open together in one compose sheet, in the order taken (up to twenty at a time). A screenshot nobody opens is removed after a day, and all of them are removed when you sign out.

## 3. Bind them to Back Tap

1. Open **Settings** › **Accessibility** › **Touch** › **Back Tap** (at the bottom).
2. Tap **Double Tap**, scroll down to **Shortcuts** and choose **Voice note**.
3. Go back, tap **Triple Tap** and choose **Screenshot to Scribe**.

Tap the back of the phone firmly, twice or three times, near the middle. It works through most cases. It does not work while the phone is locked.

Which gesture gets which Shortcut is up to you. Double Tap is the quickest to reach, so it suits the Shortcut you use most, which for most people is the voice note.

## The Action Button instead

On an iPhone with an Action Button (iPhone 15 Pro and later):

1. Open **Settings** › **Action Button**.
2. Swipe to **Shortcut**, tap **Choose a Shortcut** and pick **Voice note**, **Reminder** or **Screenshot to Scribe**.

Press and hold the button to run it. The Action Button holds one Shortcut, so the other can stay on Back Tap.

## If something does not happen

| What you see | What to try |
| --- | --- |
| Scribe opens on its sign-in screen | Sign in. The tap is not kept for later, so run the Shortcut again |
| "Open Scribe and sign in first." | The same: open Scribe, sign in, run it again |
| Scribe opens but the compose sheet does not | Check that the Shortcut ends with **Open URLs** and `scribe://capture`. If it does, leave Scribe and come back: it looks for the screenshot each time it comes forward |
| "Save to Scribe" is not in the list of actions | Open Scribe once after installing or updating it, then search again |
| Nothing happens on Back Tap | Run the Shortcut from the Shortcuts app to see whether it is the Shortcut or the tap. A thick case can stop Back Tap |
