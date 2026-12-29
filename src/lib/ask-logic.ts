// What the Ask screen shows, worked out from the messages of a conversation (PRD 6.2 to 6.5).
// Pure, so it is tested without a phone: the thread, the context chips, the composer's button and
// the reading of the answer as it streams in.
import { PHOTO_CHIP_LABEL, thoughtLabel, type Card, type Chip, type Step } from '@scribe/shared/ask';

/** A part as the stream and the `messages` table carry it. Kinds this screen does not know are skipped. */
export type AskPart = { type: string; id?: string; text?: string; data?: unknown };
export type AskMessage = { id: string; role: 'user' | 'assistant'; parts: AskPart[] };

/** `submitted`: the question is on its way. `streaming`: the answer is arriving. */
export type AskStatus = 'ready' | 'submitted' | 'streaming' | 'error';

// ------------------------------------------------------------------ the thread

export type Block = { kind: 'text'; key: string; text: string } | { kind: 'card'; key: string; card: Card };

export type UserTurn = { role: 'user'; id: string; text: string; photo: boolean };
export type AssistantTurn = {
  role: 'assistant';
  id: string;
  phase: 'thinking' | 'answering' | 'done' | 'stopped' | 'error';
  /** The row above the answer: the step it is on, then how long it thought. */
  thinkingLabel: string;
  steps: Step[];
  blocks: Block[];
  /** The words of the answer, for Copy. */
  copyText: string;
  /** The save behind the answer, for Original. */
  originalItemId: string | null;
  showActions: boolean;
};
export type Turn = UserTurn | AssistantTurn;

const textOf = (message: AskMessage): string =>
  message.parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => (part.text as string).trim())
    .filter(Boolean)
    .join('\n\n');

function assistantTurn(message: AskMessage | null, id: string, live: boolean, failed: boolean): AssistantTurn {
  const parts = message?.parts ?? [];
  const steps: { id: string; step: Step }[] = [];
  const blocks: Block[] = [];
  let seconds: number | null = null;
  let stopped = false;

  parts.forEach((part, index) => {
    const key = `${id}:${index}`;
    if (part.type === 'text' && typeof part.text === 'string') {
      if (part.text.trim()) blocks.push({ kind: 'text', key, text: part.text });
    } else if (part.type === 'data-step' && part.data) {
      const step = part.data as Step;
      const known = part.id ? steps.findIndex((entry) => entry.id === part.id) : -1;
      if (known >= 0) steps[known] = { id: steps[known].id, step };
      else steps.push({ id: part.id ?? key, step });
    } else if (part.type === 'data-card' && part.data) {
      blocks.push({ kind: 'card', key: part.id ? `${id}:${part.id}` : key, card: part.data as Card });
    } else if (part.type === 'data-thought') {
      const value = (part.data as { seconds?: unknown } | undefined)?.seconds;
      if (typeof value === 'number') seconds = value;
    } else if (part.type === 'data-stopped') {
      stopped = true;
    }
  });

  const hasText = blocks.some((block) => block.kind === 'text');
  const hasAnswer = blocks.length > 0;
  // An answer that ended with nothing written was cut off on the phone's side.
  const phase: AssistantTurn['phase'] = failed ? 'error' : live ? (hasText ? 'answering' : 'thinking') : stopped || !hasAnswer ? 'stopped' : 'done';

  const last = steps.at(-1)?.step;
  const thinkingLabel =
    phase === 'thinking'
      ? last
        ? `${last.label}…`
        : 'Thinking…'
      : seconds !== null
        ? thoughtLabel(seconds)
        : phase === 'stopped' && !hasText
          ? 'Stopped'
          : thoughtLabel(1);

  let originalItemId: string | null = null;
  for (const block of blocks) {
    if (block.kind !== 'card') continue;
    const card = block.card;
    if (card.kind === 'save' || card.kind === 'places' || card.kind === 'checklist' || card.kind === 'media') {
      originalItemId = card.item_id;
      break;
    }
  }

  return {
    role: 'assistant',
    id,
    phase,
    thinkingLabel,
    steps: steps.map((entry) => entry.step),
    blocks,
    copyText: message ? textOf(message) : '',
    originalItemId,
    showActions: phase === 'done' || (phase === 'stopped' && hasText),
  };
}

/** The conversation as turns to draw. The last answer follows `status`; older ones are finished. */
export function threadView(messages: readonly AskMessage[], status: AskStatus): Turn[] {
  const turns: Turn[] = [];
  const busy = status === 'submitted' || status === 'streaming';
  messages.forEach((message, index) => {
    const lastOne = index === messages.length - 1;
    if (message.role === 'user') {
      turns.push({ role: 'user', id: message.id, text: textOf(message), photo: message.parts.some((part) => part.type === 'data-photo') });
      return;
    }
    turns.push(assistantTurn(message, message.id, lastOne && busy, lastOne && status === 'error'));
  });
  const last = messages.at(-1);
  // The question is out and nothing has come back yet: the answer's place is held.
  if (last?.role === 'user' && (busy || status === 'error')) turns.push(assistantTurn(null, `${last.id}:answer`, busy, status === 'error'));
  return turns;
}

/** The pill between the two top buttons: the conversation's title, or its first question until it has one. */
export function pillTitle(title: string | null | undefined, messages: readonly AskMessage[]): string | null {
  if (title?.trim()) return title.trim();
  const first = messages.find((message) => message.role === 'user');
  return first ? textOf(first) || null : null;
}

// ------------------------------------------------------------------ reading the stream

/** One `data:` line of the answer, already parsed. */
export type StreamChunk = { type: string; id?: string; messageId?: string; delta?: string; data?: unknown; errorText?: string };

/** The answer so far with one more chunk applied. Returns the same object when the chunk changes nothing. */
export function applyChunk(message: AskMessage | null, chunk: StreamChunk, fallbackId: string): AskMessage | null {
  if (chunk.type === 'start') return message ?? { id: chunk.messageId ?? fallbackId, role: 'assistant', parts: [] };
  const current = message ?? { id: fallbackId, role: 'assistant' as const, parts: [] };

  if (chunk.type === 'text-start') return { ...current, parts: [...current.parts, { type: 'text', id: chunk.id, text: '' }] };
  if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') {
    let at = -1;
    current.parts.forEach((part, index) => {
      if (part.type === 'text' && (chunk.id === undefined || part.id === chunk.id)) at = index;
    });
    if (at < 0) return { ...current, parts: [...current.parts, { type: 'text', id: chunk.id, text: chunk.delta }] };
    const parts = current.parts.slice();
    parts[at] = { ...parts[at], text: `${parts[at].text ?? ''}${chunk.delta}` };
    return { ...current, parts };
  }
  if (chunk.type.startsWith('data-')) {
    const part: AskPart = { type: chunk.type, id: chunk.id, data: chunk.data };
    const at = chunk.id === undefined ? -1 : current.parts.findIndex((entry) => entry.type === chunk.type && entry.id === chunk.id);
    if (at < 0) return { ...current, parts: [...current.parts, part] };
    const parts = current.parts.slice();
    parts[at] = part;
    return { ...current, parts };
  }
  return message;
}

/** The answer as it stands when the person stops it: what was written, marked as stopped. */
export function stoppedMessage(message: AskMessage | null, fallbackId: string): AskMessage {
  const current = message ?? { id: fallbackId, role: 'assistant' as const, parts: [] };
  if (current.parts.some((part) => part.type === 'data-stopped')) return current;
  return { ...current, parts: [...current.parts, { type: 'data-stopped', data: {} }] };
}

/** Pulls whole `data:` lines out of the bytes read so far. `rest` is the unfinished tail. */
export function readEvents(buffer: string): { chunks: StreamChunk[]; done: boolean; rest: string } {
  const chunks: StreamChunk[] = [];
  let done = false;
  const lines = buffer.split(/\r?\n/);
  const rest = lines.pop() ?? '';
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') {
      done = true;
      continue;
    }
    try {
      const value: unknown = JSON.parse(payload);
      if (value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string') chunks.push(value as StreamChunk);
    } catch {
      // A line that is not JSON is not ours.
    }
  }
  return { chunks, done, rest };
}

// ------------------------------------------------------------------ context chips

const same = (a: Chip, b: Chip): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'area' && b.kind === 'area') return a.id === b.id;
  if (a.kind === 'item' && b.kind === 'item') return a.id === b.id;
  if (a.kind === 'type' && b.kind === 'type') return a.group === b.group;
  if (a.kind === 'period' && b.kind === 'period') return a.period === b.period;
  return true;
};

export function hasChip(chips: readonly Chip[], chip: Chip): boolean {
  return chips.some((entry) => same(entry, chip));
}

/** A tap on a row of the Add context sheet. Several Areas may be set; a type, a period, a save and a photo one at a time. */
export function toggleChip(chips: readonly Chip[], chip: Chip): Chip[] {
  if (hasChip(chips, chip)) return chips.filter((entry) => !same(entry, chip));
  if (chip.kind === 'area') return [...chips, chip];
  return [...chips.filter((entry) => entry.kind !== chip.kind), chip];
}

export function placeholderFor(chips: readonly Chip[]): string {
  return chips.length > 0 ? 'Ask within this context' : 'Ask anything you saved';
}

export function contextDoneLabel(added: number): string {
  return added > 0 ? `Done, ${added} added` : 'Done';
}

const LABEL_MAX = 120;
const cut = (text: string) => (text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text);

/** The chip that "Ask about {Area}" and "Ask about this" set. */
export function chipsFor(about: { area: { id: string; name: string; emoji: string } } | { item: { id: string; title: string } }): Chip[] {
  if ('area' in about) return [{ kind: 'area', id: about.area.id, label: cut(`${about.area.emoji} ${about.area.name}`.trim()) }];
  return [{ kind: 'item', id: about.item.id, label: cut(about.item.title.trim() || 'This save') }];
}

export const photoChip = (): Chip => ({ kind: 'photo', label: PHOTO_CHIP_LABEL });

// ------------------------------------------------------------------ the composer

/** What the round button does: nothing, send, or stop the answer that is arriving. */
export function composerAction(state: { text: string; busy: boolean }): 'idle' | 'send' | 'stop' {
  if (state.busy) return 'stop';
  return state.text.trim() ? 'send' : 'idle';
}

/** The field's height with one line of text in it: a 22 pt line and 11 pt above and below. */
export const COMPOSER_ONE_LINE = 44;

/**
 * Whether the composer is one row (plus, the question, the mic and send side by side) or two
 * (the question across the full width, the buttons under it). It goes to two rows when the
 * question wraps, and stays there until the field is empty: on two rows the field is wider, so
 * the same words can fit one line again, and going back then would flip it on every keystroke.
 */
export function composerRows(now: 'one' | 'two', fieldHeight: number, draft: string): 'one' | 'two' {
  if (!draft.trim()) return 'one';
  if (now === 'two') return 'two';
  return fieldHeight > COMPOSER_ONE_LINE + 4 ? 'two' : 'one';
}

/** The new-chat button is there once there is something to leave: a conversation, typed words, or context. */
export function showsNewChat(state: { hasThread: boolean; draft: string; chips: number }): boolean {
  return state.hasThread || state.draft.trim().length > 0 || state.chips > 0;
}

const NEARBY = /\b(near me|near here|nearby|near by|around here|around me|close to me|close by|closest|nearest|walking distance)\b/i;

/** A question that can only be answered knowing where the phone is. */
export function needsLocation(text: string): boolean {
  return NEARBY.test(text);
}

/**
 * What the starter questions were made from: the newest save that has been read. Null while there
 * is none, and then they are not asked for. A new value means the ones on screen are out of date.
 */
export function startersKey(items: readonly { id: string; status: string; captured_at: string }[]): string | null {
  let newest: { id: string; captured_at: string } | null = null;
  for (const item of items) {
    if (item.status === 'ready' && (!newest || item.captured_at > newest.captured_at)) newest = item;
  }
  return newest ? newest.id : null;
}

/**
 * The newest saves that have been read, for "About something specific". The cached library is not
 * kept in order: a save made in this session is added at its end.
 */
export function recentSaves<T extends { status: string; captured_at: string; title: string | null }>(items: readonly T[], count: number): T[] {
  return items
    .filter((item) => item.status === 'ready' && item.title)
    .sort((a, b) => (a.captured_at < b.captured_at ? 1 : a.captured_at > b.captured_at ? -1 : 0))
    .slice(0, count);
}

// ------------------------------------------------------------------ cards

export function checklistCount(rows: readonly { done: boolean }[]): string {
  return `${rows.filter((row) => row.done).length} of ${rows.length}`;
}

/** 134 → "2:14" */
export function mediaClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(whole % 60)}` : `${minutes}:${pad(whole % 60)}`;
}
