// The after-capture review card (PRD 6.2): what it says, which chips it shows, and what happens when it closes.
import type { CaptureReminder, CaptureResponse, MovedResponse } from '@scribe/shared/capture';
import { addDays } from '@scribe/shared/dates';
import { isLinkType, typeLabel, type CaptureType } from '@scribe/shared/items';
import type { AreaRef, ProposedArea } from '@scribe/shared/triage';

export const REVIEW_DISMISS_MS = 10_000;

/**
 * saving: on its way to Scribe. filed: in at least one Area. low: Scribe was unsure and asks.
 * offline: kept on the phone until there is a connection.
 */
export type ReviewPhase = 'saving' | 'filed' | 'low' | 'offline';

export type ReviewState = {
  itemId: string;
  type: CaptureType | 'recording';
  thumbUri: string | null;
  /** What the card calls the save in place of its kind: "3 photos as one" (M13). */
  label?: string;
  phase: ReviewPhase;
  areaIds: string[];
  /** What Scribe chose, kept to learn from a change. */
  scribeAreaIds: string[];
  /** For an unsure save: Scribe's guesses, best first. */
  guessIds: string[];
  proposal: ProposedArea | null;
  reminder: CaptureReminder | null;
  reminderAdded: boolean;
  note: string;
  /** A touch stopped the card from leaving by itself. */
  held: boolean;
};

export function startReview(input: { itemId: string; type: CaptureType | 'recording'; thumbUri: string | null; online: boolean; label?: string }): ReviewState {
  return {
    itemId: input.itemId,
    type: input.type,
    thumbUri: input.thumbUri,
    ...(input.label ? { label: input.label } : {}),
    phase: input.online ? 'saving' : 'offline',
    areaIds: [],
    scribeAreaIds: [],
    guessIds: [],
    proposal: null,
    reminder: null,
    reminderAdded: false,
    note: '',
    held: false,
  };
}

/** Scribe's answer arrives: the card fills in. */
export function applyCapture(state: ReviewState, response: CaptureResponse): ReviewState {
  const reminder = response.reminder;
  if (response.area_ids.length > 0) {
    return { ...state, phase: 'filed', areaIds: response.area_ids, scribeAreaIds: response.area_ids, guessIds: [], proposal: null, reminder };
  }
  const guesses = [...(response.triage?.areas ?? [])].sort((a, b) => b.confidence - a.confidence).map((guess) => guess.area_id);
  return { ...state, phase: 'low', areaIds: [], scribeAreaIds: [], guessIds: guesses, proposal: response.triage?.new_area ?? null, reminder };
}

/** The pipeline filed an unsure save while the card was still open. */
export function applyFiled(state: ReviewState, areaIds: string[]): ReviewState {
  if (state.phase !== 'low' || areaIds.length === 0) return state;
  return { ...state, phase: 'filed', areaIds, scribeAreaIds: areaIds, proposal: null };
}

/** The connection went before Scribe answered: the capture waits on the phone. */
export function wentOffline(state: ReviewState): ReviewState {
  return state.phase === 'saving' ? { ...state, phase: 'offline' } : state;
}

export function holdReview(state: ReviewState): ReviewState {
  return state.held ? state : { ...state, held: true };
}

export function dismissAfter(state: ReviewState): number | null {
  if (state.held || state.phase === 'saving' || state.phase === 'offline') return null;
  return REVIEW_DISMISS_MS;
}

const chipLabel = (area: { name: string; emoji: string }) => `${area.emoji} ${area.name}`;

export function reviewTitle(state: ReviewState, areas: readonly AreaRef[]): string {
  if (state.phase === 'offline') return 'Saved on this iPhone';
  if (state.phase === 'low') return 'Saved. Where should it go?';
  const names = state.areaIds.map((id) => areas.find((area) => area.id === id)).filter((area) => area !== undefined).map(chipLabel);
  return names.length > 0 && state.phase === 'filed' ? `Saved to ${names.join(', ')}` : 'Saved';
}

/**
 * Whether the card asks for context. Only a link's card does (M13): what the person typed or said
 * is its own context, and a picture or a document was asked about in the compose sheet, before it
 * was saved, so that Scribe files it with the note in hand.
 */
export function asksContext(type: ReviewState['type']): boolean {
  return isLinkType(type);
}

/** The toast's second line once Scribe has finished with the save. */
export const READY = 'Ready to open';

export type SavedToast = { text: string; sub: string; areaId: string | null };

/** What the toast says when the card closes: where the save went, and that Scribe is still working on it. */
export function savedToast(state: ReviewState, areas: readonly AreaRef[], ready = false): SavedToast {
  if (state.phase === 'offline') return { text: reviewTitle(state, areas), sub: 'Will send when you’re back online', areaId: null };
  if (state.phase === 'low') return { text: 'Saved', sub: 'Scribe is reading it and will file it', areaId: null };
  const areaId = state.phase === 'filed' ? (state.areaIds.find((id) => areas.some((area) => area.id === id)) ?? null) : null;
  return { text: reviewTitle(state, areas), sub: ready ? READY : 'Scribe is reading it', areaId };
}

export function reviewSubtitle(state: ReviewState): string {
  if (state.phase === 'offline') return 'Will send when you’re back online';
  return `${state.label ?? typeLabel(state.type)} · just now`;
}

export type ReviewChip =
  | { key: 'proposal'; kind: 'proposal'; label: string; on: false }
  | { key: string; kind: 'area'; areaId: string; label: string; on: boolean }
  | { key: 'new'; kind: 'new'; label: 'New Area'; on: false };

/** The proposed Area first, then Areas with the tagged (or guessed) ones leading, then New Area when nothing was proposed. */
export function reviewChips(state: ReviewState, areas: readonly AreaRef[]): ReviewChip[] {
  if (state.phase === 'saving') return [];
  const lead = state.phase === 'low' ? state.guessIds : state.areaIds;
  const rank = (id: string) => {
    const at = lead.indexOf(id);
    return at < 0 ? Number.MAX_SAFE_INTEGER : at;
  };
  const ordered = areas.map((area, index) => ({ area, index })).sort((a, b) => rank(a.area.id) - rank(b.area.id) || a.index - b.index);
  const chips: ReviewChip[] = ordered.map(({ area }) => ({
    key: area.id,
    kind: 'area',
    areaId: area.id,
    label: chipLabel(area),
    on: state.phase !== 'low' && state.areaIds.includes(area.id),
  }));
  if (state.proposal) return [{ key: 'proposal', kind: 'proposal', label: `New Area: ${chipLabel(state.proposal)}`, on: false }, ...chips];
  return [...chips, { key: 'new', kind: 'new', label: 'New Area', on: false }];
}

/**
 * A chip was tapped. An unsure save takes that one Area. A filed save gains or loses it, but always
 * keeps one. Offline, any number can be picked, including none.
 */
export function toggleArea(state: ReviewState, areaId: string): ReviewState {
  if (state.phase === 'saving') return state;
  if (state.phase === 'low') return { ...state, phase: 'filed', areaIds: [areaId], proposal: null };
  const on = state.areaIds.includes(areaId);
  const next = on ? state.areaIds.filter((id) => id !== areaId) : [...state.areaIds, areaId];
  if (next.length === 0 && state.phase !== 'offline') return state;
  return { ...state, areaIds: next };
}

/** A new Area was made from the card: the save goes there. */
export function areaCreated(state: ReviewState, areaId: string): ReviewState {
  return { ...state, phase: state.phase === 'offline' ? 'offline' : 'filed', areaIds: [areaId], proposal: null };
}

export function addReminder(state: ReviewState): ReviewState {
  if (!state.reminder || state.reminderAdded) return state;
  return { ...state, reminderAdded: true };
}

/** The suggestion was changed in the reminder sheet and added from there. */
export function reminderEdited(state: ReviewState, reminder: CaptureReminder): ReviewState {
  if (!state.reminder || state.reminder.id !== reminder.id) return state;
  return { ...state, reminder, reminderAdded: true };
}

/**
 * The save was moved while its card was up, and the server made its suggestion again for where
 * it is now (M13). The card shows the new one, or none. One already added is the person's.
 */
export function suggestionMoved(state: ReviewState, moved: MovedResponse): ReviewState {
  if (moved.id !== state.itemId || state.reminderAdded) return state;
  if (moved.suggestion === 'replaced') return { ...state, reminder: moved.reminder };
  if (moved.suggestion === 'dropped') return { ...state, reminder: null };
  return state;
}

/**
 * Add was pressed on a suggestion the server had already taken back, because the save was moved
 * before it was read and the reminder did not fit where it went (M13). The card stops offering it.
 */
export function suggestionGone(state: ReviewState, reminderId: string): ReviewState {
  if (state.reminder?.id !== reminderId) return state;
  return { ...state, reminder: null, reminderAdded: false };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  const [year, month, date] = day.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return `${WEEKDAYS[weekday]}, ${MONTHS[month - 1]} ${date}`;
}

function timeLabel(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** "Today, 8:00 PM", and "Set for …" once it has been added. `today` is the person's own date. */
export function reminderWhen(reminder: Pick<CaptureReminder, 'due_date' | 'due_time'>, added: boolean, today: string): string {
  const parts = [reminder.due_date ? dayLabel(reminder.due_date, today) : null, reminder.due_time ? timeLabel(reminder.due_time.slice(0, 5)) : null].filter(Boolean);
  if (parts.length === 0) return 'No date';
  return `${added ? 'Set for ' : ''}${parts.join(', ')}`;
}

export type SettlePlan =
  | { kind: 'none' }
  /** Nothing fit and nothing was picked: make the Area Scribe proposed. Undo files the save under `fallbackAreaId`. */
  | { kind: 'create'; proposal: ProposedArea; fallbackAreaId: string | null }
  | { kind: 'file'; areaId: string }
  /** Scribe had no idea at all. The pipeline files it once it has read the save. */
  | { kind: 'leave' };

/** What is left to do when the card closes without a choice (PRD 6.2, "nothing fits"). */
export function settlePlan(state: ReviewState): SettlePlan {
  if (state.phase !== 'low') return { kind: 'none' };
  const guess = state.guessIds[0] ?? null;
  if (state.proposal) return { kind: 'create', proposal: state.proposal, fallbackAreaId: guess };
  return guess ? { kind: 'file', areaId: guess } : { kind: 'leave' };
}

export type AreaCorrection = { before: { areas: string[] }; after: { areas: string[] } };

/** The change to remember when the person moved a save away from Scribe's choice. Null when they agreed. */
export function correctionFor(state: ReviewState, areas: readonly AreaRef[]): AreaCorrection | null {
  if (state.phase !== 'filed') return null;
  const before = state.scribeAreaIds.length > 0 ? state.scribeAreaIds : state.guessIds.slice(0, 1);
  if (before.length === 0) return null;
  const same = before.length === state.areaIds.length && before.every((id) => state.areaIds.includes(id));
  if (same) return null;
  const names = (ids: string[]) => ids.map((id) => areas.find((area) => area.id === id)?.name).filter((name): name is string => Boolean(name));
  return { before: { areas: names(before) }, after: { areas: names(state.areaIds) } };
}
