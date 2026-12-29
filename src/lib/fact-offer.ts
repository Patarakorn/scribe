import type { CaptureCorrection, CorrectionResponse } from '@scribe/shared/capture';
import type { FactOffer } from '@scribe/shared/memory';

import { callCapture } from '@/lib/capture-api';
import { addMemory } from '@/lib/memory';
import type { ToastInput } from '@/lib/toast-logic';

// A fact from a correction (PRD 11). After the person says what was off about an answer, moves a
// save or changes how one is shown, Scribe may offer one line to remember. It is only ever an
// offer: nothing is kept until Remember is tapped, and an offer that is ignored is gone.

/** Long enough to read a line and decide. */
const OFFER_MS = 8000;

type Show = (toast: ToastInput) => void;
type Asked = Pick<CaptureCorrection, 'kind' | 'item_id' | 'message_id' | 'note' | 'context'>;

/** Asks whether the correction just made is worth one fact. Null when there is none, or when it cannot be asked. */
export async function factFor(correction: Asked): Promise<FactOffer | null> {
  const sent = await callCapture<CorrectionResponse>({ action: 'correction', ...correction });
  return sent.ok ? sent.data.offer : null;
}

/** Shows the offer. Remember keeps the fact, and says so with a way back. */
export function showFactOffer(userId: string, offer: FactOffer, show: Show): void {
  show({
    text: 'Remember this?',
    sub: `${offer.emoji} ${offer.text}`,
    subReads: true,
    durationMs: OFFER_MS,
    actions: [
      {
        label: 'Remember',
        onPress: () =>
          void addMemory(userId, 'fact', offer.text, { emoji: offer.emoji }).then((kept) => {
            if (!kept.ok) return show({ text: 'Couldn’t remember that. Try again.' });
            show({ text: 'Scribe will remember that', actions: [{ label: 'Undo', onPress: () => void kept.undo() }] });
          }),
      },
    ],
  });
}

/** After a correction: ask, and offer what comes back. Quiet when there is nothing to offer. */
export async function offerFactFrom(userId: string, correction: Asked, show: Show): Promise<void> {
  const offer = await factFor(correction);
  if (offer) showFactOffer(userId, offer, show);
}
