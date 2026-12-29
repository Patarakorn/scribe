// Sending alerts to phones through the Expo push service (PRD 6.9). One request carries up to a
// hundred messages and answers with a ticket for each, in the same order.
//
// Nothing a person saved is logged here, and an error names the status only: the service's
// answer can quote the message.
import type { SuggestionPush } from '@scribe/shared/push';

export type PushMessage = SuggestionPush;
/** `gone` is true when the service says this phone no longer takes alerts, so its token is forgotten. */
export type PushResult = { token: string; ok: boolean; gone: boolean };
export type PushSender = (messages: PushMessage[]) => Promise<PushResult[]>;

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const BATCH = 100;

type Ticket = { status?: string; details?: { error?: string } };

/** `accessToken` is only needed once "enhanced push security" is switched on for the Expo project. */
export function createExpoPush(fetchImpl: typeof fetch = fetch, accessToken?: string): PushSender {
  return async (messages) => {
    const results: PushResult[] = [];
    for (let at = 0; at < messages.length; at += BATCH) {
      const batch = messages.slice(at, at + BATCH);
      const response = await fetchImpl(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
        body: JSON.stringify(batch),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`push failed with ${response.status}`);
      }
      const answer = (await response.json()) as { data?: Ticket[] | Ticket };
      const tickets = Array.isArray(answer.data) ? answer.data : answer.data ? [answer.data] : [];
      batch.forEach((message, index) => {
        const ticket = tickets[index];
        results.push({ token: message.to, ok: ticket?.status === 'ok', gone: ticket?.details?.error === 'DeviceNotRegistered' });
      });
    }
    return results;
  };
}
