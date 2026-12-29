import { describe, expect, it } from 'vitest';

import {
  applyChunk,
  checklistCount,
  chipsFor,
  composerAction,
  composerRows,
  showsNewChat,
  contextDoneLabel,
  hasChip,
  mediaClock,
  needsLocation,
  pillTitle,
  placeholderFor,
  readEvents,
  recentSaves,
  startersKey,
  stoppedMessage,
  threadView,
  toggleChip,
  type AskMessage,
} from '@/lib/ask-logic';
import type { Card, Chip } from '@scribe/shared/ask';

const save: Card = { kind: 'save', item_id: 'i1', title: 'Six counters worth the wait in Tokyo', meta: '✈️ Travel · Reel', type: 'reel', thumb_path: null };
const user = (id: string, text: string): AskMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const step = (id: string, label: string, detail: string | null = null) => ({ type: 'data-step', id, data: { icon: 'search', label, detail } });
const bot = (id: string, parts: AskMessage['parts']): AskMessage => ({ id, role: 'assistant', parts });

describe('the thread', () => {
  it('shows a thinking row as soon as a question is sent', () => {
    const turns = threadView([user('u1', 'where should I eat in Tokyo')], 'submitted');
    expect(turns).toHaveLength(2);
    expect(turns[0]).toEqual({ role: 'user', id: 'u1', text: 'where should I eat in Tokyo', photo: false });
    expect(turns[1]).toMatchObject({ role: 'assistant', phase: 'thinking', thinkingLabel: 'Thinking…', steps: [], blocks: [], showActions: false });
  });

  it('names the step it is on while thinking', () => {
    const turns = threadView([user('u1', 'q'), bot('a1', [step('s1', 'Searching your saves', '6 saves in Travel'), step('s2', 'Reading 4 reels')])], 'streaming');
    const turn = turns[1];
    expect(turn.role === 'assistant' && turn.phase).toBe('thinking');
    expect(turn.role === 'assistant' && turn.thinkingLabel).toBe('Reading 4 reels…');
    expect(turn.role === 'assistant' && turn.steps.map((entry) => entry.detail)).toEqual(['6 saves in Travel', null]);
  });

  it('switches to the answer when text arrives, and keeps the timeline', () => {
    const parts = [step('s1', 'Searching your saves'), { type: 'data-thought', data: { seconds: 6 } }, { type: 'text', text: 'You saved four reels' }];
    const turn = threadView([user('u1', 'q'), bot('a1', parts)], 'streaming')[1];
    expect(turn).toMatchObject({ phase: 'answering', thinkingLabel: 'Thought for 6 seconds', showActions: false });
    expect(turn.role === 'assistant' && turn.blocks).toEqual([{ kind: 'text', key: 'a1:2', text: 'You saved four reels' }]);
  });

  it('lays out text and cards in the order they arrived when done', () => {
    const parts = [
      step('s1', 'Searching your saves'),
      { type: 'data-thought', data: { seconds: 1 } },
      { type: 'text', text: 'Your rail pass PDF only covers the national pass.' },
      { type: 'data-card', id: 'c1', data: save },
      { type: 'data-card', id: 'c2', data: { kind: 'label', text: 'Not from your saves' } },
      { type: 'text', text: 'A prepaid transit card is usually cheaper.' },
    ];
    const turn = threadView([user('u1', 'q'), bot('a1', parts)], 'ready')[1];
    expect(turn).toMatchObject({ phase: 'done', thinkingLabel: 'Thought for 1 second', showActions: true, originalItemId: 'i1' });
    expect(turn.role === 'assistant' && turn.blocks.map((block) => block.kind)).toEqual(['text', 'card', 'card', 'text']);
    expect(turn.role === 'assistant' && turn.copyText).toBe('Your rail pass PDF only covers the national pass.\n\nA prepaid transit card is usually cheaper.');
  });

  it('keeps what was written when the answer is stopped', () => {
    const parts = [step('s1', 'Searching your saves'), { type: 'data-thought', data: { seconds: 2 } }, { type: 'text', text: 'You saved' }, { type: 'data-stopped', data: {} }];
    const turn = threadView([user('u1', 'q'), bot('a1', parts)], 'ready')[1];
    expect(turn).toMatchObject({ phase: 'stopped', showActions: true });
    // Stopped before anything was written: no actions under an empty answer.
    const early = threadView([user('u1', 'q'), bot('a1', [step('s1', 'Searching your saves'), { type: 'data-stopped', data: {} }])], 'ready')[1];
    expect(early).toMatchObject({ phase: 'stopped', showActions: false, thinkingLabel: 'Stopped' });
  });

  it('treats a stream that ended on the phone’s side as stopped', () => {
    const turn = threadView([user('u1', 'q'), bot('a1', [step('s1', 'Searching your saves')])], 'ready')[1];
    expect(turn).toMatchObject({ phase: 'stopped' });
  });

  it('shows the error card under the last question, with or without a partial answer', () => {
    const none = threadView([user('u1', 'q')], 'error');
    expect(none[1]).toMatchObject({ role: 'assistant', phase: 'error', showActions: false });
    const partial = threadView([user('u1', 'q'), bot('a1', [{ type: 'text', text: 'You saved' }])], 'error');
    expect(partial[1]).toMatchObject({ phase: 'error' });
    // An older answer is never the one in error.
    const older = threadView([user('u1', 'q'), bot('a1', [{ type: 'text', text: 'Done.' }]), user('u2', 'again')], 'error');
    expect(older.map((turn) => (turn.role === 'assistant' ? turn.phase : 'user'))).toEqual(['user', 'done', 'user', 'error']);
  });

  it('marks a question that carried a photo', () => {
    const message: AskMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'what is this?' }, { type: 'data-photo', data: {} }] };
    expect(threadView([message], 'ready')[0]).toMatchObject({ photo: true });
  });

  it('has no original to open when no save backs the answer', () => {
    const turn = threadView([user('u1', 'q'), bot('a1', [{ type: 'text', text: 'I couldn’t find that in your saves yet.' }])], 'ready')[1];
    expect(turn).toMatchObject({ originalItemId: null, showActions: true });
  });
});

describe('the title pill', () => {
  it('shows the conversation’s title, the first question until there is one, and nothing for a new thread', () => {
    expect(pillTitle('Eating in Tokyo', [user('u1', 'where should I eat in Tokyo')])).toBe('Eating in Tokyo');
    expect(pillTitle(null, [user('u1', 'where should I eat in Tokyo')])).toBe('where should I eat in Tokyo');
    expect(pillTitle(null, [])).toBeNull();
  });
});

describe('context chips', () => {
  const travel: Chip = { kind: 'area', id: 'a1', label: '✈️ Travel' };
  const fun: Chip = { kind: 'area', id: 'a2', label: '🎈 Fun' };
  const videos: Chip = { kind: 'type', group: 'videos', label: 'Videos' };
  const shots: Chip = { kind: 'type', group: 'screenshots', label: 'Screenshots' };
  const week: Chip = { kind: 'period', period: 'week', label: 'This week' };
  const month: Chip = { kind: 'period', period: 'month', label: 'This month' };
  const one: Chip = { kind: 'item', id: 'i1', label: 'Hot pot night' };
  const two: Chip = { kind: 'item', id: 'i2', label: 'Lecture 14' };
  const photo: Chip = { kind: 'photo', label: 'Photo, this question only' };

  it('allows several Areas', () => {
    expect(toggleChip(toggleChip([], travel), fun)).toEqual([travel, fun]);
    expect(toggleChip([travel, fun], travel)).toEqual([fun]);
  });

  it('allows one type, one period and one save at a time', () => {
    expect(toggleChip([travel, videos], shots)).toEqual([travel, shots]);
    expect(toggleChip([videos], videos)).toEqual([]);
    expect(toggleChip([week], month)).toEqual([month]);
    expect(toggleChip([one], two)).toEqual([two]);
    expect(toggleChip([one, photo], photo)).toEqual([one]);
  });

  it('knows which rows are ticked', () => {
    expect(hasChip([travel, week], travel)).toBe(true);
    expect(hasChip([travel, week], fun)).toBe(false);
    expect(hasChip([travel, week], month)).toBe(false);
  });

  it('words the field and the sheet’s button', () => {
    expect(placeholderFor([])).toBe('Ask anything you saved');
    expect(placeholderFor([travel])).toBe('Ask within this context');
    expect(contextDoneLabel(0)).toBe('Done');
    expect(contextDoneLabel(2)).toBe('Done, 2 added');
  });

  it('makes the chip for “Ask about” an Area or a save', () => {
    expect(chipsFor({ area: { id: 'a1', name: 'Travel', emoji: '✈️' } })).toEqual([travel]);
    expect(chipsFor({ item: { id: 'i1', title: 'Hot pot night' } })).toEqual([one]);
  });
});

describe('the composer', () => {
  it('sends, stops or waits', () => {
    expect(composerAction({ text: '  ', busy: false })).toBe('idle');
    expect(composerAction({ text: 'hi', busy: false })).toBe('send');
    expect(composerAction({ text: 'hi', busy: true })).toBe('stop');
    expect(composerAction({ text: '', busy: true })).toBe('stop');
  });

  it('asks for location only when the question is about nearby places', () => {
    for (const text of ['sushi near me', 'Anything NEARBY?', 'coffee around here', 'what’s the closest place I saved', 'places close to me']) expect(needsLocation(text), text).toBe(true);
    for (const text of ['where should I eat in Tokyo', 'my PM interview guide', 'nearly done?']) expect(needsLocation(text), text).toBe(false);
  });
});

describe('cards', () => {
  it('counts a checklist', () => {
    expect(checklistCount([{ done: true }, { done: false }, { done: true }])).toBe('2 of 3');
    expect(checklistCount([])).toBe('0 of 0');
  });

  it('writes a time in a video', () => {
    expect(mediaClock(134)).toBe('2:14');
    expect(mediaClock(12)).toBe('0:12');
    expect(mediaClock(3725)).toBe('1:02:05');
  });
});

describe('reading the answer as it arrives', () => {
  it('splits the bytes into whole lines and keeps the unfinished tail', () => {
    const first = readEvents('data: {"type":"start","messageId":"a1"}\n\ndata: {"type":"text-st');
    expect(first.chunks).toEqual([{ type: 'start', messageId: 'a1' }]);
    expect(first.done).toBe(false);
    const second = readEvents(`${first.rest}art","id":"t1"}\n\ndata: [DONE]\n\n`);
    expect(second.chunks).toEqual([{ type: 'text-start', id: 't1' }]);
    expect(second.done).toBe(true);
    expect(readEvents(': keep-alive\ndata: not json\n').chunks).toEqual([]);
  });

  it('builds the message chunk by chunk', () => {
    const chunks = [
      { type: 'start', messageId: 'a1' },
      { type: 'data-step', id: 's1', data: { icon: 'search', label: 'Searching your saves', detail: null } },
      { type: 'data-step', id: 's1', data: { icon: 'search', label: 'Searching your saves', detail: '6 saves' } },
      { type: 'data-thought', data: { seconds: 2 } },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'You saved ' },
      { type: 'text-delta', id: 't1', delta: 'four reels.' },
      { type: 'text-end', id: 't1' },
      { type: 'data-card', id: 'c1', data: save },
      { type: 'finish' },
    ];
    let message: AskMessage | null = null;
    for (const chunk of chunks) message = applyChunk(message, chunk, 'fallback');
    expect(message).toEqual({
      id: 'a1',
      role: 'assistant',
      parts: [
        { type: 'data-step', id: 's1', data: { icon: 'search', label: 'Searching your saves', detail: '6 saves' } },
        { type: 'data-thought', id: undefined, data: { seconds: 2 } },
        { type: 'text', id: 't1', text: 'You saved four reels.' },
        { type: 'data-card', id: 'c1', data: save },
      ],
    });
    const turn = threadView([user('u1', 'q'), message as unknown as AskMessage], 'ready')[1];
    expect(turn).toMatchObject({ phase: 'done', thinkingLabel: 'Thought for 2 seconds', originalItemId: 'i1' });
    expect(turn.role === 'assistant' && turn.steps).toEqual([{ icon: 'search', label: 'Searching your saves', detail: '6 saves' }]);
  });

  it('marks an answer the person stopped, once', () => {
    const partial: AskMessage = { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'You saved' }] };
    const stopped = stoppedMessage(partial, 'x');
    expect(stopped.parts.at(-1)).toEqual({ type: 'data-stopped', data: {} });
    expect(stoppedMessage(stopped, 'x')).toBe(stopped);
    expect(stoppedMessage(null, 'x')).toEqual({ id: 'x', role: 'assistant', parts: [{ type: 'data-stopped', data: {} }] });
  });
});

describe('starter questions', () => {
  const item = (id: string, status: string, captured_at: string) => ({ id, status, captured_at });

  it('are not asked for while no save has been read', () => {
    expect(startersKey([])).toBeNull();
    expect(startersKey([item('a', 'processing', '2026-12-20T10:00:00Z'), item('b', 'failed', '2026-12-19T10:00:00Z')])).toBeNull();
  });

  it('are asked for again when the newest read save changes', () => {
    const first = startersKey([item('a', 'processing', '2026-12-21T10:00:00Z'), item('b', 'ready', '2026-12-19T10:00:00Z')]);
    expect(first).toBe('b');
    // The save that was being read is ready now: the answer from before is out of date.
    expect(startersKey([item('a', 'ready', '2026-12-21T10:00:00Z'), item('b', 'ready', '2026-12-19T10:00:00Z')])).toBe('a');
    // Order in the list does not matter, and a deleted newest save falls back to the one before.
    expect(startersKey([item('b', 'ready', '2026-12-19T10:00:00Z'), item('a', 'ready', '2026-12-21T10:00:00Z')])).toBe('a');
    expect(startersKey([item('b', 'ready', '2026-12-19T10:00:00Z')])).toBe('b');
  });
});

describe('the saves offered in Add context', () => {
  const item = (id: string, status: string, captured_at: string, title: string | null = id) => ({ id, status, captured_at, title });

  it('are the newest read saves, wherever they sit in the list', () => {
    // A save made in this session is added at the end of the cached library.
    const items = [item('lecture', 'ready', '2026-12-25T18:15:00Z'), item('concert', 'ready', '2026-12-19T03:00:00Z'), item('note', 'ready', '2026-12-25T18:22:00Z')];
    expect(recentSaves(items, 2).map((save) => save.id)).toEqual(['note', 'lecture']);
  });

  it('leave out a save that is still being read or has no title', () => {
    const items = [item('reading', 'processing', '2026-12-26T10:00:00Z'), item('untitled', 'ready', '2026-12-26T09:00:00Z', null), item('ready', 'ready', '2026-12-20T09:00:00Z')];
    expect(recentSaves(items, 2).map((save) => save.id)).toEqual(['ready']);
  });
});

describe('the composer on two rows (M10)', () => {
  const ONE_LINE = 44;
  it('stays on one row while the question fits a line', () => {
    expect(composerRows('one', ONE_LINE, 'short')).toBe('one');
  });
  it('gives the question the full width once it wraps', () => {
    expect(composerRows('one', ONE_LINE + 22, 'a question long enough to wrap onto a second line')).toBe('two');
  });
  it('stays on two rows while there is text, so the wider field cannot flip it back', () => {
    expect(composerRows('two', ONE_LINE, 'a question long enough to wrap')).toBe('two');
  });
  it('goes back to one row when the field is emptied, whatever height was last measured', () => {
    expect(composerRows('two', ONE_LINE + 44, '')).toBe('one');
    expect(composerRows('two', ONE_LINE + 44, '   ')).toBe('one');
  });
});

describe('the new-chat button (M10)', () => {
  it('is not there on an empty Ask', () => {
    expect(showsNewChat({ hasThread: false, draft: '', chips: 0 })).toBe(false);
  });
  it('is there in a conversation, and when something is typed or attached', () => {
    expect(showsNewChat({ hasThread: true, draft: '', chips: 0 })).toBe(true);
    expect(showsNewChat({ hasThread: false, draft: 'where', chips: 0 })).toBe(true);
    expect(showsNewChat({ hasThread: false, draft: '', chips: 1 })).toBe(true);
  });
});
