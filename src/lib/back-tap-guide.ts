// The Back Tap guide inside the app (M18: Perce asked for the Shortcut's steps in Profile).
// docs/back-tap.md is the longer version. No React here, so it can be tested.

export type BackTapLink = { key: 'voice' | 'reminder'; label: string; caption: string; url: string; testID: string };

/** What the Shortcut opens. The first is the one the steps set up; the second is there for a second Shortcut. */
export const BACK_TAP_LINKS: readonly BackTapLink[] = [
  { key: 'voice', label: 'Voice note', caption: 'Starts recording at once', url: 'scribe://capture?mode=voice', testID: 'back-tap-copy-voice' },
  { key: 'reminder', label: 'Reminder', caption: 'Listens for a reminder', url: 'scribe://capture?mode=reminder', testID: 'back-tap-copy-reminder' },
];

export const BACK_TAP = {
  /** The row in Profile, and the screen it opens. */
  row: 'Back Tap shortcut',
  title: 'Back Tap shortcut',
  intro: 'Double-tap the back of your iPhone to start a voice note in Scribe, from anywhere. It takes a minute to set up.',
  steps: [
    'In Shortcuts, tap + › Add Action › Open URLs.',
    'Paste the link: tap Copy link below, then tap URL in the action and paste.',
    'Tap the name at the top, choose Rename and call it “Voice note”.',
    'In Settings › Accessibility › Touch › Back Tap › Double Tap, choose “Voice note”.',
  ],
  copy: 'Copy link',
  copied: 'Link copied',
  linksTitle: 'Links',
  linksCaption: 'Make a second Shortcut with the reminder link to say a reminder instead, for example on Triple Tap.',
  actionButton: 'On an iPhone with an Action Button, the same Shortcut can go there: Settings › Action Button › Shortcut.',
} as const;
