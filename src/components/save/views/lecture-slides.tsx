import type { SlidesData } from '@scribe/shared/slides';
import { useMemo } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { DeckView } from '@/components/save/views/deck';
import type { AreaRow } from '@/lib/library-logic';
import { useSave } from '@/lib/save';
import { deckOf, type SaveDetail } from '@/lib/save-logic';
import { saidBySlide, transcriptLines } from '@/lib/transcript-logic';
import { useTheme } from '@/providers/theme';

type LectureSlidesProps = {
  /** The recording. */
  detail: SaveDetail;
  /** The deck it was recorded with, and which slide was up when. */
  slides: SlidesData;
  areas: readonly AreaRow[];
  /** Opens the transcript at a time. */
  onMoment: (seconds: number) => void;
  /** The slide to open on, when the tab was opened from a slide mark in the transcript. */
  startAt: number | null;
};

/**
 * The Slides tab of a lecture recorded with its slides attached (M14). The pages are the deck's
 * own (the deck is a save of its own, read here by its id); under each slide's note is what was
 * said while it was up. A slide that never came up shows its note alone.
 */
export function LectureSlides({ detail, slides, areas, onMoment, startAt }: LectureSlidesProps) {
  const { colors } = useTheme();
  const deck = useSave(slides.item_id);
  const data = deck.data ? deckOf(deck.data) : null;
  const lines = useMemo(() => transcriptLines(detail.item.raw_text), [detail.item.raw_text]);
  const said = useMemo(() => saidBySlide(slides.spans, lines), [slides.spans, lines]);

  if (!data) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }} testID="lecture-slides-waiting">
        {deck.isPending ? (
          <ActivityIndicator color={colors.t2} />
        ) : (
          <Text style={{ fontSize: 15.5, lineHeight: 23, textAlign: 'center', color: colors.t3 }}>Couldn’t open the slides.</Text>
        )}
      </View>
    );
  }
  return <DeckView detail={detail} data={data} areas={areas} said={said} onMoment={onMoment} startAt={startAt} />;
}
