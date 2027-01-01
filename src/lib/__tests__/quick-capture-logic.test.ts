import { describe, expect, it } from 'vitest';

import {
  composeFromHandovers,
  directStep,
  freshRequest,
  HANDOVER_CHECKS_MS,
  HANDOVER_LIMIT,
  HANDOVER_MAX_AGE_MS,
  handoversToTake,
  handoverVerdict,
  holdsHandover,
  parseCaptureLink,
  parseHandover,
  quickAction,
  QUICK_REQUEST_TTL_MS,
  routeForCaptureLink,
  type Handover,
  type QuickState,
} from '@/lib/quick-capture-logic';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ONE = '33333333-3333-4333-8333-333333333333';
const TWO = '44444444-4444-4444-8444-444444444444';
const NOW = Date.parse('2026-12-30T12:00:00.000Z');

describe('the capture link', () => {
  it('is scribe://capture, with or without a mode', () => {
    expect(parseCaptureLink('scribe://capture')).toEqual({ mode: null });
    expect(parseCaptureLink('scribe://capture?mode=note')).toEqual({ mode: 'note' });
    expect(parseCaptureLink('scribe://capture?mode=record')).toEqual({ mode: 'record' });
    expect(parseCaptureLink('scribe://capture?mode=camera')).toEqual({ mode: 'camera' });
    expect(parseCaptureLink('scribe://capture?mode=voice')).toEqual({ mode: 'voice' });
  });

  it('is read the same however iOS or the router writes it', () => {
    for (const link of ['scribe:///capture?mode=note', 'scribe://capture/?mode=note', '/capture?mode=note', 'capture?mode=note', 'SCRIBE://Capture?Mode=NOTE', 'exp+scribe://capture?mode=note', 'scribe://capture?x=1&mode=note#top', '  scribe://capture?mode=note  ']) {
      expect(parseCaptureLink(link), link).toEqual({ mode: 'note' });
    }
  });

  it('opens the plain sheet for a mode it does not know, and for an empty one', () => {
    for (const link of ['scribe://capture?mode=photos', 'scribe://capture?mode=', 'scribe://capture?mode', 'scribe://capture?mode=note%20', 'scribe://capture?other=note']) {
      expect(parseCaptureLink(link), link).toEqual({ mode: null });
    }
  });

  it('takes the first mode when a link names two', () => {
    expect(parseCaptureLink('scribe://capture?mode=camera&mode=note')).toEqual({ mode: 'camera' });
  });

  it('is no other link', () => {
    for (const link of ['scribe://', 'scribe://areas', 'scribe://item/123', 'scribe://capture/note', 'scribe://captured', 'https://example.com/capture?mode=note', 'other://capture', '/', '', '/areas?mode=note', 'exp+scribe://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081']) {
      expect(parseCaptureLink(link), link).toBeNull();
    }
    expect(parseCaptureLink(null)).toBeNull();
    expect(parseCaptureLink(undefined)).toBeNull();
    expect(parseCaptureLink(42)).toBeNull();
  });

  it('never throws on text that is not an address', () => {
    for (const link of ['%', 'scribe://capture?mode=%E0%A4%A', '?mode=note', '://', 'scribe:capture']) {
      expect(() => parseCaptureLink(link)).not.toThrow();
    }
  });

  it('starts the app on Ask, and leaves a running app on the screen it is showing', () => {
    expect(routeForCaptureLink(true)).toBe('/');
    expect(routeForCaptureLink(false)).toBeNull();
  });
});

describe('a link that was not acted on at once', () => {
  it('is still good a few seconds later, which is how long a cold start takes', () => {
    expect(freshRequest({ request: { mode: 'note' }, at: NOW }, NOW + 5000)).toEqual({ mode: 'note' });
    expect(freshRequest({ request: { mode: null }, at: NOW }, NOW + QUICK_REQUEST_TTL_MS)).toEqual({ mode: null });
  });

  it('is dropped once it is stale, so nothing opens by itself long after the tap', () => {
    expect(freshRequest({ request: { mode: 'record' }, at: NOW }, NOW + QUICK_REQUEST_TTL_MS + 1)).toBeNull();
    expect(freshRequest(null, NOW)).toBeNull();
  });
});

const idle: QuickState = { signedIn: true, sheetOpen: false, step: 'home', composeOpen: false, formOpen: false, sheetAbove: false, recording: false, adding: false, handovers: 0 };

describe('what a capture link opens', () => {
  it('opens the capture sheet on its sources when it names no mode', () => {
    expect(quickAction({ mode: null }, idle)).toEqual({ kind: 'sheet', source: null });
  });

  it('opens the sheet on the source it names', () => {
    expect(quickAction({ mode: 'note' }, idle)).toEqual({ kind: 'sheet', source: 'note' });
    expect(quickAction({ mode: 'camera' }, idle)).toEqual({ kind: 'sheet', source: 'camera' });
    expect(quickAction({ mode: 'record' }, idle)).toEqual({ kind: 'sheet', source: 'record' });
    expect(quickAction({ mode: 'voice' }, idle)).toEqual({ kind: 'sheet', source: 'voice' });
  });

  it('does nothing while signed out: the sign-in screen stays, and nothing opens after signing in', () => {
    for (const mode of [null, 'note', 'record', 'camera'] as const) {
      expect(quickAction({ mode }, { ...idle, signedIn: false })).toEqual({ kind: 'none' });
    }
    expect(quickAction({ mode: null }, { ...idle, signedIn: false, handovers: 2 })).toEqual({ kind: 'none' });
  });

  it('goes on to the source when the sheet is already open on its sources', () => {
    expect(quickAction({ mode: 'note' }, { ...idle, sheetOpen: true })).toEqual({ kind: 'sheet', source: 'note' });
    expect(quickAction({ mode: null }, { ...idle, sheetOpen: true })).toEqual({ kind: 'none' });
  });

  it('leaves the sheet alone when the person is already inside one of its steps', () => {
    for (const step of ['note', 'chat', 'link', 'camera', 'record'] as const) {
      for (const mode of [null, 'note', 'camera', 'record', 'voice'] as const) {
        expect(quickAction({ mode }, { ...idle, sheetOpen: true, step }), `${step} ${mode}`).toEqual({ kind: 'none' });
        // A picture handed over meanwhile waits too: opening compose would put the typed words away.
        expect(quickAction({ mode }, { ...idle, sheetOpen: true, step, handovers: 2 }), `${step} ${mode} with a picture`).toEqual({ kind: 'none' });
      }
    }
  });

  it('does not open under a sheet that is drawn above the capture sheet (a reminder being written)', () => {
    for (const mode of [null, 'note', 'camera', 'record', 'voice'] as const) {
      expect(quickAction({ mode }, { ...idle, sheetAbove: true }), String(mode)).toEqual({ kind: 'none' });
      // `record` would start a recording nobody sees; a running one is not brought up underneath either.
      expect(quickAction({ mode }, { ...idle, sheetAbove: true, recording: true }), String(mode)).toEqual({ kind: 'none' });
      expect(quickAction({ mode }, { ...idle, sheetAbove: true, handovers: 1 }), String(mode)).toEqual({ kind: 'none' });
      expect(quickAction({ mode }, { ...idle, sheetAbove: true, sheetOpen: true }), String(mode)).toEqual({ kind: 'none' });
    }
  });

  it('a step left behind by a closed sheet does not count', () => {
    expect(quickAction({ mode: 'camera' }, { ...idle, sheetOpen: false, step: 'note' })).toEqual({ kind: 'sheet', source: 'camera' });
  });

  it('never starts a second recording: while one runs, record and voice show it', () => {
    expect(quickAction({ mode: 'record' }, { ...idle, recording: true })).toEqual({ kind: 'recorder' });
    expect(quickAction({ mode: 'voice' }, { ...idle, recording: true })).toEqual({ kind: 'recorder' });
    // With the recorder already on screen there is nothing to do.
    expect(quickAction({ mode: 'record' }, { ...idle, recording: true, sheetOpen: true, step: 'record' })).toEqual({ kind: 'none' });
  });

  it('still takes a note or a photo while a recording runs, as the + does', () => {
    expect(quickAction({ mode: 'note' }, { ...idle, recording: true })).toEqual({ kind: 'sheet', source: 'note' });
    expect(quickAction({ mode: 'camera' }, { ...idle, recording: true })).toEqual({ kind: 'sheet', source: 'camera' });
    expect(quickAction({ mode: null }, { ...idle, recording: true })).toEqual({ kind: 'sheet', source: null });
  });

  it('does not open over the compose sheet or the New Area sheet', () => {
    for (const mode of [null, 'note', 'record'] as const) {
      expect(quickAction({ mode }, { ...idle, composeOpen: true })).toEqual({ kind: 'none' });
      expect(quickAction({ mode }, { ...idle, formOpen: true })).toEqual({ kind: 'none' });
      expect(quickAction({ mode }, { ...idle, composeOpen: true, handovers: 1 })).toEqual({ kind: 'none' });
    }
  });

  it('opens the compose sheet when a picture was handed over, whatever the mode', () => {
    for (const mode of [null, 'note', 'camera', 'record'] as const) {
      expect(quickAction({ mode }, { ...idle, handovers: 1 })).toEqual({ kind: 'compose' });
    }
    // Over the capture sheet on its sources too: nothing is typed there, and `openCompose` puts that sheet away.
    expect(quickAction({ mode: null }, { ...idle, handovers: 3, sheetOpen: true })).toEqual({ kind: 'compose' });
    expect(quickAction({ mode: 'note' }, { ...idle, handovers: 1, sheetOpen: true })).toEqual({ kind: 'compose' });
  });

  it('keeps a handed-over picture waiting while something is being written, and takes it when that is over', () => {
    const waiting = { ...idle, handovers: 1 };
    expect(holdsHandover(waiting)).toBe(false);
    expect(holdsHandover({ ...waiting, sheetOpen: true })).toBe(false);
    for (const step of ['note', 'chat', 'link', 'camera', 'record'] as const) expect(holdsHandover({ ...waiting, sheetOpen: true, step }), step).toBe(true);
    expect(holdsHandover({ ...waiting, composeOpen: true })).toBe(true);
    expect(holdsHandover({ ...waiting, formOpen: true })).toBe(true);
    expect(holdsHandover({ ...waiting, sheetAbove: true })).toBe(true);
    expect(holdsHandover({ ...waiting, signedIn: false })).toBe(true);
    // The step a closed sheet was left on holds nothing.
    expect(holdsHandover({ ...waiting, sheetOpen: false, step: 'note' })).toBe(false);
    // A recording that runs in the pill holds nothing either: compose opens over it, as from the + button.
    expect(holdsHandover({ ...waiting, recording: true })).toBe(false);
  });
});

const handover = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ v: 1, id: ONE, user_id: USER, file: `${ONE}.png`, name: 'Screenshot.png', mime: 'image/png', created_at: '2026-12-30T11:59:00.000Z', ...over });

describe('a picture handed over by “Save to Scribe”', () => {
  it('is read from its file in the shared folder', () => {
    expect(parseHandover(handover())).toEqual({ id: ONE, userId: USER, file: `${ONE}.png`, name: 'Screenshot.png', mimeType: 'image/png', createdAt: '2026-12-30T11:59:00.000Z', context: null });
  });

  it('may carry the context the Shortcut asked for', () => {
    expect(parseHandover(handover({ context: '  Friction log for my app Scribe  ' }))?.context).toBe('Friction log for my app Scribe');
    expect(parseHandover(handover({ context: '   ' }))?.context).toBeNull();
    expect(parseHandover(handover({ context: 'x'.repeat(5000) }))?.context).toHaveLength(4000);
    expect(parseHandover(handover({ context: 7 }))?.context).toBeNull();
  });

  it('names a picture beside it, and nothing anywhere else', () => {
    for (const file of [`../${ONE}.png`, `/tmp/${ONE}.png`, `${TWO}.png`, `${ONE}.json`, `${ONE}.png/x`, `${ONE}`, `${ONE}.PDF`, `${ONE}.exe`, '', 7]) {
      expect(parseHandover(handover({ file })), String(file)).toBeNull();
    }
    for (const ext of ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp']) {
      expect(parseHandover(handover({ file: `${ONE}.${ext}`, mime: undefined })), ext).not.toBeNull();
    }
  });

  it('knows what kind of picture it is from the file when the type is missing or is not a picture', () => {
    expect(parseHandover(handover({ mime: undefined }))?.mimeType).toBe('image/png');
    expect(parseHandover(handover({ file: `${ONE}.jpg`, mime: 'application/pdf' }))?.mimeType).toBe('image/jpeg');
    expect(parseHandover(handover({ file: `${ONE}.heic`, mime: 'IMAGE/HEIC' }))?.mimeType).toBe('image/heic');
  });

  it('keeps only a plain file name', () => {
    expect(parseHandover(handover({ name: '  ../../etc/Screen shot.png ' }))?.name).toBe('Screen shot.png');
    expect(parseHandover(handover({ name: '' }))?.name).toBeNull();
    expect(parseHandover(handover({ name: undefined }))?.name).toBeNull();
    expect(parseHandover(handover({ name: 'n'.repeat(400) }))?.name).toHaveLength(255);
  });

  it('is refused when it is damaged, from another version or not dated', () => {
    for (const text of ['', 'not json', '[]', 'null', handover({ v: 2 }), handover({ id: 'nope' }), handover({ user_id: 'nope' }), handover({ created_at: 'yesterday' }), handover({ created_at: undefined })]) {
      expect(parseHandover(text), text.slice(0, 40)).toBeNull();
    }
    expect(parseHandover(null)).toBeNull();
    expect(parseHandover(undefined)).toBeNull();
  });

  const parsed = (over: Record<string, unknown> = {}) => parseHandover(handover(over)) as Handover;

  it('is taken by the person it was handed over for, for a day', () => {
    expect(handoverVerdict(parsed(), USER, NOW)).toBe('take');
    expect(handoverVerdict(parsed({ created_at: new Date(NOW - HANDOVER_MAX_AGE_MS).toISOString() }), USER, NOW)).toBe('take');
  });

  it('is removed when it is somebody else’s, unreadable or older than a day', () => {
    expect(handoverVerdict(parsed(), OTHER, NOW)).toBe('remove');
    expect(handoverVerdict(null, USER, NOW)).toBe('remove');
    expect(handoverVerdict(parsed({ created_at: new Date(NOW - HANDOVER_MAX_AGE_MS - 1).toISOString() }), USER, NOW)).toBe('remove');
  });

  it('dated in the future (a clock that was changed) is still taken', () => {
    expect(handoverVerdict(parsed({ created_at: new Date(NOW + 60_000).toISOString() }), USER, NOW)).toBe('take');
  });

  it('becomes what the compose sheet opens on: the pictures in the order they came, and their context', () => {
    const first = { ...parsed({ created_at: '2026-12-30T11:58:00.000Z', context: 'Friction log' }), uri: 'file:///cache/one.png' };
    const second = { ...parsed({ id: TWO, file: `${TWO}.jpg`, name: null, mime: 'image/jpeg', created_at: '2026-12-30T11:59:00.000Z' }), uri: 'file:///cache/two.jpg' };
    expect(composeFromHandovers([second, first])).toEqual({
      inputs: [
        { uri: 'file:///cache/one.png', fileName: 'Screenshot.png', mimeType: 'image/png' },
        { uri: 'file:///cache/two.jpg', fileName: `${TWO}.jpg`, mimeType: 'image/jpeg' },
      ],
      context: 'Friction log',
    });
  });

  it('joins different contexts, says the same one once, and has none when nothing was written', () => {
    const at = (id: string, context: string | null, minute: number) => ({ ...parsed({ id, file: `${id}.png`, context, created_at: `2026-12-30T11:${String(minute).padStart(2, '0')}:00.000Z` }), uri: `file:///cache/${id}.png` });
    expect(composeFromHandovers([at(ONE, 'A', 1), at(TWO, 'B', 2)]).context).toBe('A\nB');
    expect(composeFromHandovers([at(ONE, 'A', 1), at(TWO, 'A', 2)]).context).toBe('A');
    expect(composeFromHandovers([at(ONE, null, 1), at(TWO, null, 2)]).context).toBeUndefined();
    expect(composeFromHandovers([])).toEqual({ inputs: [], context: undefined });
  });

  it('opens on at most as many pictures as the photo picker allows, the oldest first', () => {
    const many = Array.from({ length: HANDOVER_LIMIT + 5 }, (_, index) => {
      const id = `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`;
      return { ...parsed({ id, file: `${id}.png`, created_at: new Date(NOW - index * 1000).toISOString() }), uri: `file:///cache/${id}.png` };
    });
    const { inputs } = composeFromHandovers(many);
    expect(inputs).toHaveLength(HANDOVER_LIMIT);
    // The newest five are left for the next time.
    expect(inputs[0]!.uri).toContain(String(HANDOVER_LIMIT + 4).padStart(8, '0'));
    // The same choice decides which files leave the shared folder.
    expect(handoversToTake(many).map((entry) => entry.uri)).toEqual(inputs.map((input) => input.uri));
    expect(handoversToTake([])).toEqual([]);
  });

  it('is looked for at once when Scribe comes forward, and a few times after, since the picture can land a moment later', () => {
    expect(HANDOVER_CHECKS_MS[0]).toBe(0);
    expect(HANDOVER_CHECKS_MS.length).toBeGreaterThanOrEqual(3);
    expect([...HANDOVER_CHECKS_MS]).toEqual([...HANDOVER_CHECKS_MS].sort((a, b) => a - b));
    expect(HANDOVER_CHECKS_MS.at(-1)).toBeLessThanOrEqual(5000);
  });
});

// M14, merged into this branch: "Add to this save" opens the same capture sheet, on its sources,
// with what is picked or typed there added to a save. A link or a handed-over picture must never
// arrive into that sheet and be added without anyone choosing it.
describe('a capture link while something is being added to a save (M14)', () => {
  const addingSheet = { ...idle, sheetOpen: true, step: 'home' as const, adding: true };

  it('does nothing while the sheet is open to add to a save, as inside a step', () => {
    for (const mode of [null, 'note', 'camera', 'record', 'voice'] as const) {
      expect(quickAction({ mode }, addingSheet), String(mode)).toEqual({ kind: 'none' });
      // A recording running in the pill is not brought up over it either.
      expect(quickAction({ mode }, { ...addingSheet, recording: true }), `${mode} recording`).toEqual({ kind: 'none' });
    }
  });

  it('keeps a handed-over picture waiting: it would be added to the save, with nobody having chosen it', () => {
    const waiting = { ...addingSheet, handovers: 2 };
    expect(holdsHandover(waiting)).toBe(true);
    for (const mode of [null, 'note', 'camera'] as const) expect(quickAction({ mode }, waiting), String(mode)).toEqual({ kind: 'none' });
    // The same sheet not adding takes it.
    expect(quickAction({ mode: null }, { ...waiting, adding: false })).toEqual({ kind: 'compose' });
  });

  it('waits through every step of adding: the compose sheet with Add, a note, a voice note (the recorder), the camera', () => {
    const waiting = { ...idle, adding: true, handovers: 1 };
    expect(holdsHandover({ ...waiting, composeOpen: true })).toBe(true);
    for (const step of ['note', 'record', 'camera'] as const) expect(holdsHandover({ ...waiting, sheetOpen: true, step }), step).toBe(true);
    // Adding is over (the sheet closed, or what was picked was added): the picture is taken then.
    expect(holdsHandover({ ...waiting, adding: false })).toBe(false);
  });

  it('counts adding as under way even in the moment the capture sheet hands over to the compose sheet', () => {
    // Choosing photos to add closes the capture sheet and opens compose: between the two, only `adding` says so.
    expect(holdsHandover({ ...idle, adding: true, handovers: 1 })).toBe(true);
    expect(quickAction({ mode: 'camera' }, { ...idle, adding: true })).toEqual({ kind: 'none' });
  });
});

// M14's Attach: things added to a recording while it runs, from the recorder's own row.
describe('a capture link while something is being attached to a recording (M14)', () => {
  const recorder = { ...idle, sheetOpen: true, step: 'record' as const, recording: true };

  it('does nothing while the recorder is up, its Attach row open or a picker over it', () => {
    // The Photos and Files pickers are drawn by iOS over the recorder: the sheet is still on its step.
    for (const mode of [null, 'note', 'camera', 'record', 'voice'] as const) {
      expect(quickAction({ mode }, recorder), String(mode)).toEqual({ kind: 'none' });
      expect(quickAction({ mode }, { ...recorder, handovers: 1 }), `${mode} with a picture`).toEqual({ kind: 'none' });
    }
  });

  it('does nothing while the camera is open to attach a photo, and the picture waits', () => {
    const camera = { ...recorder, step: 'camera' as const };
    for (const mode of [null, 'note', 'camera', 'record'] as const) expect(quickAction({ mode }, camera), String(mode)).toEqual({ kind: 'none' });
    expect(holdsHandover({ ...camera, handovers: 1 })).toBe(true);
  });
});

describe('scribe://capture?mode=reminder (M18)', () => {
  it('is read as the Reminder tile, in any spelling', () => {
    expect(parseCaptureLink('scribe://capture?mode=reminder')).toEqual({ mode: 'reminder' });
    expect(parseCaptureLink('scribe:///capture?mode=Reminder')).toEqual({ mode: 'reminder' });
    expect(parseCaptureLink('/capture?mode=reminder')).toEqual({ mode: 'reminder' });
  });

  it('opens the sheet straight on the Reminder step', () => {
    expect(quickAction({ mode: 'reminder' }, idle)).toEqual({ kind: 'sheet', source: 'reminder' });
    // Already open on its sources: on to the step.
    expect(quickAction({ mode: 'reminder' }, { ...idle, sheetOpen: true })).toEqual({ kind: 'sheet', source: 'reminder' });
  });

  it('is not held up by a running recording, unlike the voice note: it opens the Reminder step, not the recorder', () => {
    expect(quickAction({ mode: 'reminder' }, { ...idle, recording: true })).toEqual({ kind: 'sheet', source: 'reminder' });
    expect(quickAction({ mode: 'voice' }, { ...idle, recording: true })).toEqual({ kind: 'recorder' });
  });

  it('puts nothing away: inside a step, under a sheet, or while adding to a save, it does nothing', () => {
    for (const step of ['note', 'link', 'camera', 'record', 'reminder'] as const) {
      expect(quickAction({ mode: 'reminder' }, { ...idle, sheetOpen: true, step }), step).toEqual({ kind: 'none' });
    }
    expect(quickAction({ mode: 'reminder' }, { ...idle, sheetAbove: true })).toEqual({ kind: 'none' });
    expect(quickAction({ mode: 'reminder' }, { ...idle, adding: true })).toEqual({ kind: 'none' });
    expect(quickAction({ mode: 'reminder' }, { ...idle, composeOpen: true })).toEqual({ kind: 'none' });
  });

  it('a picture handed over still wins, as for every mode', () => {
    expect(quickAction({ mode: 'reminder' }, { ...idle, handovers: 1 })).toEqual({ kind: 'compose' });
  });

  it('a picture handed over waits while the Reminder step is open', () => {
    expect(holdsHandover({ ...idle, sheetOpen: true, step: 'reminder', handovers: 1 })).toBe(true);
  });

  it('the note and the Reminder step need no question first, so the link opens them itself; the rest go through their tiles', () => {
    expect(directStep('note')).toBe('note');
    expect(directStep('reminder')).toBe('reminder');
    for (const source of [null, 'camera', 'record', 'voice', 'photos', 'files', 'link'] as const) expect(directStep(source), String(source)).toBeNull();
  });
});
