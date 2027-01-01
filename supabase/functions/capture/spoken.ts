// reminder_spoken (M18): the Reminder tile. What the person said (or typed instead) is read by the
// small model for every reminder in it; each becomes an open reminder of theirs at once, at a day
// and a time worked out where they are (reminder-draft.ts). Nothing is saved to the library.
//
// It counts against the day's capture limit, before the model is asked. The count goes back only
// when nothing was made because of a fault here (the model or the database); words in which no
// reminder was found still used the model, and stay counted.
//
// Nothing the person said is logged: log lines carry statuses and reasons only.
import type { CaptureSpokenReminders, SpokenReminder, SpokenRemindersResponse } from '../_shared/shared/capture.ts';
import { localDate } from '../_shared/shared/dates.ts';
import { fakeSpokenRemindersRaw } from '../_shared/shared/fake-ai.ts';
import { languageOf } from '../_shared/shared/language.ts';
import { MODELS } from '../_shared/shared/models.ts';
import { respondJson } from '../_shared/shared/openai.ts';
import { spokenRemindersPrompt } from '../_shared/shared/prompts.ts';
import { draftToRow, localTime, normalizeDrafts, SPOKEN_REMINDERS_JSON_SCHEMA } from '../_shared/shared/reminder-draft.ts';
import { CAPTURES_PER_DAY } from '../_shared/shared/usage.ts';
import type { Context } from './handler.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** The person is waiting on the sheet, so the model gets a little longer than triage, no more. */
const SPOKEN_TIMEOUT_MS = 8000;

function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export async function spokenReminders(context: Context, input: CaptureSpokenReminders): Promise<Response> {
  const { user, userId, server, settings, deps } = context;
  const profileResult = await user.select(`profiles?select=timezone,settings&id=eq.${userId}`);
  const profile = profileResult.rows[0] as { timezone?: string; settings?: { language?: unknown } | null } | undefined;
  // The phone says where it is, and that is kept, as a capture does.
  const zone = knownZone(input.timezone) ? input.timezone : typeof profile?.timezone === 'string' && knownZone(profile.timezone) ? profile.timezone : 'UTC';
  if (profile && profile.timezone !== zone) {
    const moved = await user.update(`profiles?id=eq.${userId}`, { timezone: zone });
    if (!moved.ok) console.error('could not keep the time zone', { status: moved.status });
  }
  const now = deps.now();
  const today = localDate(now, zone);

  const claim = await server.rpc('claim_capture', { p_user_id: userId, p_day: today, p_limit: CAPTURES_PER_DAY });
  if (!claim.ok) console.error('could not count the spoken reminder', { status: claim.status });
  else if (claim.data === false) return json({ error: 'limit', limit: 'captures' }, 429);
  const giveBack = async () => {
    if (!claim.ok) return;
    const released = await server.rpc('release_capture', { p_user_id: userId, p_day: today });
    if (!released.ok) console.error('could not give a count back', { status: released.status });
  };

  let raw: unknown;
  if (settings.ai.mode === 'fake') raw = fakeSpokenRemindersRaw({ text: input.text, today });
  else {
    const prompt = spokenRemindersPrompt({ text: input.text, today, time: localTime(now, zone), language: languageOf(profile?.settings) });
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), SPOKEN_TIMEOUT_MS);
    try {
      const answer = await respondJson(
        { apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: abort.signal },
        { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'spoken_reminders', schema: SPOKEN_REMINDERS_JSON_SCHEMA }, effort: 'none', maxOutputTokens: 600 },
      );
      raw = answer.json;
    } catch (error) {
      // AiError messages carry a status and an error code only, never the prompt or the answer.
      const reason = abort.signal.aborted ? 'timed out' : error instanceof Error && error.name === 'AiError' ? error.message : 'request failed';
      console.error('spoken reminders were not read', { reason: reason.slice(0, 200) });
      await giveBack();
      return json({ error: 'try again' }, 503);
    } finally {
      clearTimeout(timer);
    }
  }

  const drafts = normalizeDrafts(raw);
  if (drafts.length === 0) return json({ found: false, reminders: [] } satisfies SpokenRemindersResponse);

  const made: SpokenReminder[] = drafts.map((draft) => ({ id: deps.uuid(), ...draftToRow(draft, now, zone) }));
  const inserted = await user.insert(
    'reminders',
    made.map((row) => ({ ...row, user_id: userId, status: 'open', created_via: 'spoken' })),
  );
  if (!inserted.ok) {
    console.error('could not set the spoken reminders', { status: inserted.status, count: made.length });
    await giveBack();
    return json({ error: 'could not save' }, 500);
  }
  return json({ found: true, reminders: made } satisfies SpokenRemindersResponse);
}
