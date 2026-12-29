import { describe, expect, it } from 'vitest';

import { executionName, JOB_VERSION, parseJobMessage } from '../src/jobs';
import { EXPO_PUSH_TOKEN, SUGGESTION_ACTIONS, SUGGESTION_CATEGORY, suggestionAlert, suggestionPush } from '../src/push';
import { CAPTURES_PER_DAY, limitMessage, LIMIT_RESETS, msUntilLocalMidnight, RECORDING_DAY_STOP, RECORDING_SECONDS_PER_DAY } from '../src/usage';

const USER = 'a0000001-0000-4000-8000-000000000000';
const JOB = 'c0000001-0000-4000-8000-000000000000';
const REMINDER = 'd0000001-0000-4000-8000-000000000000';
const ITEM = 'e0000001-0000-4000-8000-000000000000';

describe('daily limits (PRD 14)', () => {
  it('are the numbers the PRD starts with', () => {
    expect(CAPTURES_PER_DAY).toBe(100);
    expect(RECORDING_SECONDS_PER_DAY).toBe(8 * 60 * 60);
  });

  it('words the capture limit as the board does', () => {
    expect(limitMessage('captures')).toEqual({ text: 'That’s today’s limit for captures.', sub: 'It resets at midnight.' });
    expect(LIMIT_RESETS).toBe('It resets at midnight.');
  });

  it('words the limits that are not drawn in the same pattern', () => {
    expect(limitMessage('questions')).toEqual({ text: 'That’s today’s limit for questions.', sub: LIMIT_RESETS });
    expect(limitMessage('recording')).toEqual({ text: 'That’s today’s limit for recording.', sub: LIMIT_RESETS });
    expect(RECORDING_DAY_STOP).toBe('Stopped at 8 hours, today’s limit for recording.');
  });

  it('knows how long until midnight where the person is', () => {
    // 11:30 PM in New York on Dec 29 (UTC-5).
    expect(msUntilLocalMidnight(new Date('2026-12-30T04:30:00Z'), 'America/New_York')).toBe(30 * 60 * 1000);
    // 9:00 AM in Tokyo (UTC+9): fifteen hours left.
    expect(msUntilLocalMidnight(new Date('2026-12-30T00:00:00Z'), 'Asia/Tokyo')).toBe(15 * 60 * 60 * 1000);
    // An unknown zone is read as UTC, like every other date here.
    expect(msUntilLocalMidnight(new Date('2026-12-30T23:00:00Z'), 'Nowhere/Land')).toBe(60 * 60 * 1000);
  });
});

describe('the alert for a suggested reminder (Notifications · lock screen)', () => {
  const base = { title: 'Hot pot Saturday', dueDate: '2027-01-02', dueTime: '09:00', itemType: 'note' as const, itemTitle: 'Hot pot Saturday', today: '2026-12-29' };

  it('reads as the board does for a typed note', () => {
    expect(suggestionAlert(base)).toEqual({
      title: 'Remind you Saturday morning?',
      body: 'Scribe found a date in the note you typed, “Hot pot Saturday.”',
    });
  });

  it('names the part of the day, or leaves it out without a time', () => {
    expect(suggestionAlert({ ...base, dueTime: '14:00' }).title).toBe('Remind you Saturday afternoon?');
    expect(suggestionAlert({ ...base, dueTime: '20:00' }).title).toBe('Remind you Saturday night?');
    expect(suggestionAlert({ ...base, dueTime: null }).title).toBe('Remind you Saturday?');
    expect(suggestionAlert({ ...base, dueDate: '2026-12-29', dueTime: '20:00' }).title).toBe('Remind you tonight?');
    expect(suggestionAlert({ ...base, dueDate: '2026-12-29', dueTime: '09:00' }).title).toBe('Remind you this morning?');
    expect(suggestionAlert({ ...base, dueDate: '2026-12-30', dueTime: '09:00' }).title).toBe('Remind you tomorrow morning?');
    expect(suggestionAlert({ ...base, dueDate: '2027-02-14', dueTime: null }).title).toBe('Remind you Feb 14?');
    expect(suggestionAlert({ ...base, dueDate: null, dueTime: null }).title).toBe('Add a reminder?');
  });

  it('names where the save came from', () => {
    expect(suggestionAlert({ ...base, itemType: 'screenshot', itemTitle: 'Hot pot night' }).body).toBe('Scribe found a date in the screenshot you saved, “Hot pot night.”');
    expect(suggestionAlert({ ...base, itemType: 'reel', itemTitle: 'Push day, 25 minutes' }).body).toBe('Scribe found a date in the video you saved, “Push day, 25 minutes.”');
    expect(suggestionAlert({ ...base, itemType: 'chat', itemTitle: 'Trip plan' }).body).toBe('Scribe found a date in the AI chat you saved, “Trip plan.”');
    expect(suggestionAlert({ ...base, itemType: 'recording', itemTitle: 'Lecture 15' }).body).toBe('Scribe found a date in your recording, “Lecture 15.”');
  });

  it('does not double the full stop, and falls back to the reminder’s title', () => {
    expect(suggestionAlert({ ...base, itemTitle: 'Call the ryokan.' }).body).toBe('Scribe found a date in the note you typed, “Call the ryokan.”');
    expect(suggestionAlert({ ...base, itemTitle: 'Is Saturday free?' }).body).toBe('Scribe found a date in the note you typed, “Is Saturday free?”');
    expect(suggestionAlert({ ...base, itemTitle: null }).body).toBe('Scribe found a date in the note you typed, “Hot pot Saturday.”');
  });

  it('builds one message per phone, with the category the app registers', () => {
    const tokens = ['ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]', 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]'];
    const messages = suggestionPush(tokens, suggestionAlert(base), { reminderId: REMINDER, itemId: ITEM });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({
      to: tokens[0],
      title: 'Remind you Saturday morning?',
      body: 'Scribe found a date in the note you typed, “Hot pot Saturday.”',
      sound: 'default',
      categoryId: SUGGESTION_CATEGORY,
      data: { kind: 'suggestion', reminderId: REMINDER, itemId: ITEM },
    });
    expect(SUGGESTION_CATEGORY).toBe('suggestion');
    expect(SUGGESTION_ACTIONS).toEqual({ add: { id: 'add', label: 'Add reminder' }, dismiss: { id: 'dismiss', label: 'Not now' } });
  });

  it('knows an Expo push token from anything else', () => {
    expect(EXPO_PUSH_TOKEN.test('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
    expect(EXPO_PUSH_TOKEN.test('ExpoPushToken[xxxxxxxxxxxxxxxxxxxxxx]')).toBe(true);
    expect(EXPO_PUSH_TOKEN.test('a1b2c3')).toBe(false);
    expect(EXPO_PUSH_TOKEN.test('ExponentPushToken[]')).toBe(false);
  });
});

describe('the account job', () => {
  const body = { v: JOB_VERSION, kind: 'account', job_id: JOB, user_id: USER, requested_at: '2026-12-29T20:00:00.000Z' };

  it('parses, and names its execution after the job', () => {
    const parsed = parseJobMessage(JSON.stringify(body));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(executionName(parsed.message)).toBe(`account-${JOB}`);
  });

  it('needs the moment the person asked, so Undo can stop it', () => {
    const { requested_at: _gone, ...rest } = body;
    expect(parseJobMessage(JSON.stringify(rest)).ok).toBe(false);
  });
});
