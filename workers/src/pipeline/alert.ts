// The alert for a suggested reminder (PRD 6.9, Notifications · lock screen). After a save has
// been read, each of the person's phones is told once that Scribe found a date in it.
//
// It is sent only while the suggestion is still waiting and suggestions are switched on. The
// reminder is marked first, in one statement, so a stage that runs twice sends once; the mark
// comes off again if the push service could not be reached, so the next try can send.
// A send, or a try that failed, leaves a row in job_log (stage `alert`), which is where to look
// when a phone stayed quiet (docs/RELEASE.md). A save with nothing to announce leaves none.
import { localDate } from '@scribe/shared/dates';
import type { ItemType } from '@scribe/shared/items';
import { EXPO_PUSH_TOKEN, suggestionAlert, suggestionPush } from '@scribe/shared/push';

import type { Job } from './stages';
import type { PipelineDeps } from './types';

type Suggested = { id: string; title: string; due_date: string | null; due_time: string | null };

export async function alert(job: Job, deps: PipelineDeps): Promise<{ sent: number }> {
  const { db, push } = deps;
  if (!push) return { sent: 0 };
  const mine = { user_id: job.user_id };

  const reminders = await db.select<Suggested>('reminders', { ...mine, source_item_id: job.item_id, status: 'suggested', alerted_at: null, deleted_at: null }, { columns: 'id,title,due_date,due_time' });
  if (reminders.length === 0) return { sent: 0 };

  const [profile] = await db.select<{ timezone: string | null; settings: { suggestions_on?: boolean } | null }>('profiles', { id: job.user_id }, { columns: 'timezone,settings', limit: 1 });
  if (!profile || profile.settings?.suggestions_on === false) return { sent: 0 };

  const devices = await db.select<{ push_token: string | null }>('devices', mine, { columns: 'push_token' });
  const tokens = [...new Set(devices.map((device) => device.push_token).filter((token): token is string => typeof token === 'string' && EXPO_PUSH_TOKEN.test(token)))];
  if (tokens.length === 0) return { sent: 0 };

  const [item] = await db.select<{ type: ItemType; title: string | null }>('items', { id: job.item_id, ...mine, deleted_at: null }, { columns: 'type,title', limit: 1 });
  if (!item) return { sent: 0 };

  const now = deps.now();
  const started = Date.parse(now);
  const record = (outcome: { status: 'done' } | { status: 'failed'; error: string }) => {
    const finished = deps.now();
    return db.insert('job_log', { ...mine, item_id: job.item_id, stage: 'alert', ...outcome, duration_ms: Math.max(0, Date.parse(finished) - started), finished_at: finished });
  };
  const today = localDate(new Date(now), profile.timezone ?? 'UTC');
  let sent = 0;
  let tried = false;
  for (const reminder of reminders) {
    const one = { id: reminder.id, ...mine };
    if ((await db.update('reminders', { ...one, status: 'suggested', alerted_at: null }, { alerted_at: now })) !== 1) continue;
    const words = suggestionAlert({ title: reminder.title, dueDate: reminder.due_date, dueTime: reminder.due_time?.slice(0, 5) ?? null, itemType: item.type, itemTitle: item.title, today });
    let results;
    try {
      results = await push(suggestionPush(tokens, words, { reminderId: reminder.id, itemId: job.item_id }));
    } catch (error) {
      await db.update('reminders', one, { alerted_at: null });
      // The sender's errors name a status only, never what was sent.
      await record({ status: 'failed', error: (error instanceof Error ? error.message : 'push failed').slice(0, 200) }).catch(() => undefined);
      throw error;
    }
    tried = true;
    for (const result of results) {
      if (result.gone) await db.update('devices', { ...mine, push_token: result.token }, { push_token: null });
    }
    sent += results.filter((result) => result.ok).length;
  }
  if (tried) await record({ status: 'done' }).catch(() => undefined);
  return { sent };
}
