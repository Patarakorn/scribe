// Combining and linking saves (PRD 10.4): what the model's answer may turn into, and the words
// the proposal card, the pager and the source line use.
import { describe, expect, it } from 'vitest';

import {
  combinedRawText,
  combinedSourceLine,
  combineTitle,
  LINKED_CHAT_HEADING,
  linkedChatLabel,
  linkTitle,
  linkTitleFromChat,
  normalizeRelate,
  pageLabel,
  pagerLabel,
  type RelateSave,
} from '../src/relate';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const save = (n: number, over: Partial<RelateSave> = {}): RelateSave => ({ id: id(n), type: 'document', title: `Save ${n}`, dek: null, captured_at: `2026-12-0${n}T15:00:00.000Z`, ...over });

describe('normalizeRelate', () => {
  const current = save(3, { title: 'PM interview handwritten page', type: 'photo' });
  const candidates = [save(1, { title: 'PM Interview Guide' }), save(2, { title: 'PM interview class notes' }), save(4, { type: 'chat', title: 'Five stories' })];

  it('maps the keys the model was shown back to saves', () => {
    const plan = normalizeRelate({ combine: ['s1', 's2'], combine_reason: ' Same topic as your class notes and handwritten page ', link: null, link_reason: null }, current, candidates);
    expect(plan).toEqual({ combine: { ids: [id(1), id(2)], reason: 'Same topic as your class notes and handwritten page' }, link: null });
  });

  it('drops keys it was never shown, repeats and anything that is not a key', () => {
    const plan = normalizeRelate({ combine: ['s1', 's1', 's9', 'a1', 7, id(2)], combine_reason: 'x', link: 's7', link_reason: 'y' }, current, candidates);
    expect(plan.combine?.ids).toEqual([id(1)]);
    expect(plan.link).toBeNull();
  });

  it('never combines an AI chat: a chat is linked', () => {
    const plan = normalizeRelate({ combine: ['s1', 's3'], combine_reason: 'Same topic', link: null, link_reason: null }, current, candidates);
    expect(plan.combine?.ids).toEqual([id(1)]);
    const fromChat = normalizeRelate({ combine: ['s1'], combine_reason: 'Same topic', link: null, link_reason: null }, save(5, { type: 'chat' }), candidates);
    expect(fromChat.combine).toBeNull();
  });

  it('links only a chat with a save that is not a chat', () => {
    expect(normalizeRelate({ combine: [], combine_reason: null, link: 's3', link_reason: 'You asked about this the day after' }, current, candidates).link).toEqual({
      id: id(4),
      reason: 'You asked about this the day after',
    });
    // Two saves that are not chats cannot be linked.
    expect(normalizeRelate({ combine: [], combine_reason: null, link: 's1', link_reason: 'x' }, current, candidates).link).toBeNull();
    // Seen from the chat's side, the other save is the one that is not a chat.
    const chat = save(5, { type: 'chat' });
    expect(normalizeRelate({ combine: [], combine_reason: null, link: 's1', link_reason: 'x' }, chat, candidates).link?.id).toBe(id(1));
    expect(normalizeRelate({ combine: [], combine_reason: null, link: 's3', link_reason: 'x' }, chat, candidates).link).toBeNull();
  });

  it('gives a plain reason when the model gave none, and keeps a long one short', () => {
    const plan = normalizeRelate({ combine: ['s1'], combine_reason: '', link: 's3', link_reason: 'y'.repeat(400) }, current, candidates);
    expect(plan.combine?.reason).toBe('About the same thing');
    expect(plan.link?.reason.length).toBeLessThanOrEqual(140);
  });

  it('answers nothing for an answer that is not usable', () => {
    for (const raw of [null, 'combine', [], { combine: 's1' }]) expect(normalizeRelate(raw, current, candidates)).toEqual({ combine: null, link: null });
  });
});

describe('the words on the card', () => {
  it('counts the other saves', () => {
    expect(combineTitle(2)).toBe('Combine with 2 related saves?');
    expect(combineTitle(1)).toBe('Combine with 1 related save?');
  });

  it('names the chat by the day it was saved, in the person’s time zone', () => {
    expect(linkTitle('2026-12-16T15:00:00.000Z', 'America/New_York')).toBe('Link the AI chat from Dec 16?');
    expect(linkTitle('2026-12-17T03:30:00.000Z', 'America/New_York')).toBe('Link the AI chat from Dec 16?');
    expect(linkedChatLabel('2026-12-16T15:00:00.000Z', 'America/New_York')).toBe('Linked AI chat, Dec 16');
  });

  it('names the other save when the card is on the chat', () => {
    expect(linkTitleFromChat('What an agent harness actually does')).toBe('Link this chat to “What an agent harness actually does”?');
    expect(linkTitleFromChat(null)).toBe('Link this chat to a related save?');
    expect(linkTitleFromChat('x'.repeat(90)).length).toBeLessThanOrEqual(80);
  });

  it('heads the section a linked chat adds', () => {
    expect(LINKED_CHAT_HEADING).toBe('From your AI chat');
  });
});

describe('a combined guide', () => {
  it('labels each source by what it is', () => {
    expect(pageLabel({ type: 'document', original_mime: 'application/pdf', title: 'Class notes, week 9' })).toBe('PDF: Class notes, week 9');
    expect(pageLabel({ type: 'document', original_mime: null, title: 'PM Interview Guide' })).toBe('Doc: PM Interview Guide');
    expect(pageLabel({ type: 'photo', original_mime: 'image/jpeg', title: 'Handwritten page' })).toBe('Photo: Handwritten page');
    expect(pageLabel({ type: 'screenshot', original_mime: 'image/jpeg', title: null })).toBe('Screenshot');
    expect(pageLabel({ type: 'note', original_mime: null, title: 'x'.repeat(80) }).length).toBeLessThanOrEqual(56);
  });

  it('shows where the pager is', () => {
    expect(pagerLabel('Doc: PM Interview Guide', 0, 3)).toBe('Doc: PM Interview Guide · 1 of 3');
  });

  it('says how many sources and when they were saved', () => {
    const days = ['2026-12-03T15:00:00.000Z', '2026-11-20T15:00:00.000Z', '2026-11-28T15:00:00.000Z'];
    expect(combinedSourceLine(days, 'America/New_York')).toBe('From 3 sources, saved Nov 20 to Dec 3');
    expect(combinedSourceLine(['2026-12-03T15:00:00.000Z', '2026-12-03T18:00:00.000Z'], 'America/New_York')).toBe('From 2 sources, saved Dec 3');
  });

  it('keeps every source’s words, each under its label', () => {
    const text = combinedRawText([
      { label: 'Doc: PM Interview Guide', text: 'Frameworks first.' },
      { label: 'Photo: Handwritten page', text: '  The metric tree.  ' },
      { label: 'Note', text: null },
    ]);
    expect(text).toBe('Source 1 of 3. Doc: PM Interview Guide\nFrameworks first.\n\nSource 2 of 3. Photo: Handwritten page\nThe metric tree.\n\nSource 3 of 3. Note\n(nothing to read)');
  });
});
