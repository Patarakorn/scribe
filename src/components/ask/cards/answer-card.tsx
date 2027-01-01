import type { Card } from '@scribe/shared/ask';

import { ChecklistCard } from '@/components/ask/cards/checklist-card';
import { EditCard } from '@/components/ask/cards/edit-card';
import { MediaCard } from '@/components/ask/cards/media-card';
import { NearCard } from '@/components/ask/cards/near-card';
import { PlacesCard } from '@/components/ask/cards/places-card';
import { ReminderCard } from '@/components/ask/cards/reminder-card';
import { SaveCard } from '@/components/ask/cards/save-card';
import { SourceLabel } from '@/components/ask/cards/shell';
import { WebCard } from '@/components/ask/cards/web-card';

/** One card of an answer, by its kind. A kind this version does not know is left out. */
export function AnswerCard({ card, onOpen }: { card: Card; onOpen: (itemId: string, view?: string) => void }) {
  switch (card.kind) {
    case 'label':
      return <SourceLabel text={card.text} />;
    case 'save':
      return <SaveCard card={card} />;
    case 'places':
      return <PlacesCard card={card} />;
    case 'checklist':
      return <ChecklistCard card={card} />;
    case 'media':
      return <MediaCard card={card} onOpen={onOpen} />;
    case 'reminder':
      return <ReminderCard card={card} />;
    case 'web':
      return <WebCard card={card} />;
    case 'near':
      return <NearCard card={card} />;
    case 'edit':
      return <EditCard card={card} />;
    default:
      return null;
  }
}
