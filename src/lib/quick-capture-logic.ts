// Quick capture from outside the app (M15). Two ways in, and what each of them opens:
//
//   scribe://capture[?mode=note|record|voice|camera]
//     From a Shortcut (bound to Back Tap or the Action Button), a widget or anything else that
//     can open a link. Opens the capture sheet, on a source when one is named.
//
//   "Save to Scribe" (an action in Shortcuts, targets/share/_shared/SaveToScribe.swift)
//     Takes a picture, leaves it in the folder Scribe and its share card both reach, and opens
//     Scribe. Scribe then opens the compose sheet with the picture attached.
//
// Everything that decides is here, so it can be tested without a phone. The files that touch the
// phone (quick-capture.ts, share.ts, the capture provider) only do what these functions say.
import type { CaptureStep, SourceKey } from '@/lib/capture-logic';
import type { ComposeInput } from '@/lib/compose-logic';

// ------------------------------------------------------------------ the link

/**
 * The sources a link can name. `voice` is the short voice note, `record` the long recording,
 * `reminder` the spoken Reminder tile (M18).
 */
export const QUICK_MODES = ['note', 'record', 'voice', 'camera', 'reminder'] as const;
export type QuickMode = (typeof QUICK_MODES)[number];
/** A capture link, read. `mode` is null when the link names none, or one Scribe does not know. */
export type QuickRequest = { mode: QuickMode | null };

/** The address a capture link has, after `scribe://`. */
export const CAPTURE_LINK_PATH = 'capture';
/** Scribe's own scheme (app.json), and the same with the prefix a development build adds. */
const SCHEMES = ['scribe', 'exp+scribe'];

const knownMode = (value: string): QuickMode | null => {
  const mode = value.toLowerCase();
  return (QUICK_MODES as readonly string[]).includes(mode) ? (mode as QuickMode) : null;
};

/**
 * Reads a link as a capture link, or answers null when it is any other link. iOS and the router
 * hand the same link over in several spellings (`scribe://capture`, `scribe:///capture`,
 * `/capture`), so all of them are read alike. A mode Scribe does not know opens the plain sheet:
 * a Shortcut written for a later version still opens something useful.
 */
export function parseCaptureLink(path: unknown): QuickRequest | null {
  if (typeof path !== 'string') return null;
  const whole = path.trim().split('#')[0] ?? '';
  const mark = whole.indexOf('?');
  const address = (mark === -1 ? whole : whole.slice(0, mark)).toLowerCase();
  const query = mark === -1 ? '' : whole.slice(mark + 1);

  let rest = address;
  const scheme = address.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/);
  if (scheme) {
    if (!SCHEMES.includes(scheme[1] ?? '')) return null;
    rest = scheme[2] ?? '';
  } else if (address.includes(':')) {
    return null;
  }
  if (rest.replace(/^\/+/, '').replace(/\/+$/, '') !== CAPTURE_LINK_PATH) return null;

  // The first `mode` decides, as it does for the router.
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=');
    const key = equals === -1 ? pair : pair.slice(0, equals);
    if (key.toLowerCase() !== 'mode') continue;
    try {
      return { mode: knownMode(decodeURIComponent(equals === -1 ? '' : pair.slice(equals + 1))) };
    } catch {
      return { mode: null };
    }
  }
  return { mode: null };
}

/**
 * Where the router goes for a capture link. The sheet is an overlay, not a screen: a running app
 * stays on the screen it is showing (null: no navigation), and an app started by the link starts
 * on Ask, its first tab.
 */
export function routeForCaptureLink(initial: boolean): '/' | null {
  return initial ? '/' : null;
}

/**
 * How long a link waits to be acted on. An app started by the link has to load its session
 * first; after this long nothing opens any more, so a sheet never appears by itself long after
 * the tap.
 */
export const QUICK_REQUEST_TTL_MS = 30_000;

export function freshRequest(pending: { request: QuickRequest; at: number } | null, now: number): QuickRequest | null {
  if (!pending) return null;
  return now - pending.at <= QUICK_REQUEST_TTL_MS ? pending.request : null;
}

// ------------------------------------------------------------------ what it opens

/** What is on screen when a capture link arrives. */
export type QuickState = {
  signedIn: boolean;
  /** The capture sheet is open, and on which of its steps. */
  sheetOpen: boolean;
  step: CaptureStep;
  /** The compose sheet (a save being written) or the New Area sheet is open. */
  composeOpen: boolean;
  formOpen: boolean;
  /**
   * A sheet that is drawn above the capture sheet is open: the reminder sheet, or a question
   * before a system permission. Whatever a link opened now would open underneath it.
   */
  sheetAbove: boolean;
  /** A recording or a voice note is running. */
  recording: boolean;
  /**
   * "Add to this save" (M14) is under way: the capture sheet or the compose sheet is adding to a
   * save, including the moment the one hands over to the other. Whatever opened now would be added.
   */
  adding: boolean;
  /** Pictures "Save to Scribe" left, waiting to be written about. */
  handovers: number;
};

export type QuickAction =
  /** Leave the screen as it is. */
  | { kind: 'none' }
  /** Open the compose sheet on the pictures that were handed over. */
  | { kind: 'compose' }
  /** Open the capture sheet; with a source, go straight on to it as a tap on its tile would. */
  | { kind: 'sheet'; source: SourceKey | null }
  /** Show the recording that is already running. */
  | { kind: 'recorder' };

/**
 * True while a handed-over picture has to wait: opening the compose sheet now would put away
 * something that is being written, or would open under what is on screen.
 *
 *   - Signed out.
 *   - The compose sheet or the New Area sheet is open.
 *   - A sheet drawn above the capture sheet is open (a reminder being written).
 *   - The capture sheet is inside one of its steps: a note half typed, a link pasted, the camera,
 *     the recorder (with M14's Attach row, or a picker over it). Opening compose closes that
 *     sheet, and its words would be gone.
 *   - Something is being added to a save (M14). The picture would be added to it, and nobody
 *     chose that.
 *
 * The picture is not lost by waiting. It stays in the shared folder and is taken as soon as none
 * of these holds any more, and whenever Scribe next comes forward.
 */
export function holdsHandover(state: QuickState): boolean {
  if (!state.signedIn) return true;
  if (state.composeOpen || state.formOpen || state.sheetAbove || state.adding) return true;
  return state.sheetOpen && state.step !== 'home';
}

/**
 * What a capture link does, given what is on screen.
 *
 *   - Signed out: nothing. The sign-in screen stays, and nothing opens after signing in.
 *   - Something being written (compose, New Area, a reminder): nothing. The link never puts
 *     typed words away, and never opens a sheet under the one on screen.
 *   - The capture sheet is inside a step, or is open to add to a save (M14): nothing, also when
 *     a picture was handed over. The picture waits (see `holdsHandover`). A link never joins what
 *     is being added, and what it opens is a save of its own.
 *   - A picture was handed over: the compose sheet, whatever the mode.
 *   - The capture sheet is open on its sources: go on to the named one.
 *   - A recording is running: `record` and `voice` show it. A link never starts a second one,
 *     and never stops the first. `note` and `camera` still open, as they do from the + button.
 */
export function quickAction(request: QuickRequest, state: QuickState): QuickAction {
  if (holdsHandover(state)) return { kind: 'none' };
  if (state.handovers > 0) return { kind: 'compose' };
  if (state.sheetOpen && request.mode === null) return { kind: 'none' };
  if (state.recording && (request.mode === 'record' || request.mode === 'voice')) return { kind: 'recorder' };
  return { kind: 'sheet', source: request.mode };
}

/**
 * The steps a link opens by itself, because nothing has to be asked first: the note, and the
 * Reminder step (M18), which asks for dictation inside it. The camera and the recorders go
 * through their tiles, which ask for the camera or the microphone the first time.
 */
export function directStep(source: SourceKey | null): 'note' | 'reminder' | null {
  return source === 'note' || source === 'reminder' ? source : null;
}

// ------------------------------------------------------------------ the picture "Save to Scribe" leaves

/**
 * "Save to Scribe" runs outside the app's JavaScript, so it cannot open the compose sheet itself.
 * It writes two files into `share/inbox` in the App Group's folder and opens Scribe:
 *
 *   <id>.json   {"v":1,"id":"<uuid>","user_id":"<uuid>","file":"<id>.<ext>","name":"…",
 *                "mime":"image/png","created_at":"<ISO 8601>","context":"…"}
 *   <id>.<ext>  the picture, exactly as the Shortcut gave it
 *
 * `name` and `context` are optional. The picture is written first and the JSON last, so a JSON
 * file always has its picture. This file is the reading side; the Swift only writes.
 */
export type Handover = {
  id: string;
  userId: string;
  /** The picture's file name beside the JSON: `<id>.<ext>`, never a path. */
  file: string;
  /** What the picture was called where it came from, when the Shortcut said. */
  name: string | null;
  mimeType: string;
  createdAt: string;
  /** Words the Shortcut passed along ("Friction log for my app"), to start the context with. */
  context: string | null;
};

const VERSION = 1;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The kinds of picture the compose sheet can turn into a save (src/lib/image.ts converts them). */
const PICTURE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp' };
const MAX_CONTEXT_CHARS = 4000;
const MAX_NAME_CHARS = 255;

const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** The JSON beside a handed-over picture, read. Null when it is damaged or is not one. */
export function parseHandover(text: string | null | undefined): Handover | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.v !== VERSION || !isId(value.id) || !isId(value.user_id)) return null;

  // The picture is named by the save's own id and sits beside the JSON: never a path to anywhere else.
  if (typeof value.file !== 'string' || !value.file.startsWith(`${value.id}.`)) return null;
  const extension = value.file.slice(value.id.length + 1);
  const fromFile = PICTURE_TYPES[extension];
  if (!fromFile) return null;

  if (typeof value.created_at !== 'string' || Number.isNaN(Date.parse(value.created_at))) return null;
  const mime = typeof value.mime === 'string' && /^image\/[a-z0-9.+-]+$/i.test(value.mime) ? value.mime.toLowerCase() : fromFile;
  const name = typeof value.name === 'string' ? (value.name.split(/[\\/]/).pop() ?? '').trim().slice(0, MAX_NAME_CHARS) || null : null;
  const context = typeof value.context === 'string' ? value.context.trim().slice(0, MAX_CONTEXT_CHARS) || null : null;
  return { id: value.id, userId: value.user_id, file: value.file, name, mimeType: mime, createdAt: new Date(value.created_at).toISOString(), context };
}

/** A picture that was never picked up is removed after a day: the folder is not a second library. */
export const HANDOVER_MAX_AGE_MS = 24 * 60 * 60_000;

/** Whether a handed-over picture is this person's to write about, or is to be removed. */
export function handoverVerdict(handover: Handover | null, userId: string, now: number): 'take' | 'remove' {
  if (!handover || handover.userId !== userId) return 'remove';
  return now - Date.parse(handover.createdAt) > HANDOVER_MAX_AGE_MS ? 'remove' : 'take';
}

/** As many pictures as the photo picker allows in one save (capture-sheet.tsx). The rest wait. */
export const HANDOVER_LIMIT = 20;

/** The pictures one compose sheet takes: the oldest first, and no more than one save holds. */
export function handoversToTake<T extends Pick<Handover, 'id' | 'createdAt'>>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).slice(0, HANDOVER_LIMIT);
}

/**
 * What the compose sheet opens on: the pictures in the order they came, and the context the
 * Shortcut passed, once. A Shortcut run several times before Scribe was opened gives several
 * pictures; they become attachments of one save, which is what the person can then take apart.
 */
export function composeFromHandovers(list: readonly (Handover & { uri: string })[]): { inputs: ComposeInput[]; context: string | undefined } {
  const taken = handoversToTake(list);
  const contexts = [...new Set(taken.map((entry) => entry.context).filter((context): context is string => context !== null))];
  return {
    inputs: taken.map((entry) => ({ uri: entry.uri, fileName: entry.name ?? entry.file, mimeType: entry.mimeType })),
    context: contexts.length > 0 ? contexts.join('\n').slice(0, MAX_CONTEXT_CHARS) : undefined,
  };
}

/**
 * When Scribe comes forward it looks for a handed-over picture at once and a few times after:
 * the action opens Scribe as it finishes, and the file can land a moment after the app is in front.
 */
export const HANDOVER_CHECKS_MS: readonly number[] = [0, 400, 1200, 3000];
