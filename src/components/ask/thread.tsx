import { useEffect, useImperativeHandle, useRef, type ComponentRef, type Ref } from 'react';
import { ScrollView, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { AnswerActions } from '@/components/ask/answer-actions';
import { AnswerCard } from '@/components/ask/cards/answer-card';
import { Rise } from '@/components/ask/cards/shell';
import { ErrorCard } from '@/components/ask/error-card';
import { Thinking } from '@/components/ask/thinking';
import { Shimmer } from '@/components/shimmer';
import type { AssistantTurn, Turn, UserTurn } from '@/lib/ask-logic';
import { useTheme } from '@/providers/theme';

const SIDE = 16;
/** Closer to the end than this, the thread keeps following the answer as it grows. */
const FOLLOW_WITHIN = 56;
/** Further from the end than this, the arrow back to the latest is offered. */
const AWAY_BEYOND = 160;

export type Original = { itemId: string; title: string; meta: string };
export type ThreadHandle = { toLatest: () => void };

function Question({ turn }: { turn: UserTurn }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignSelf: 'flex-end', alignItems: 'flex-end', maxWidth: 292, gap: 4 }}>
      <View
        style={{
          backgroundColor: colors.accent,
          paddingVertical: 10,
          paddingHorizontal: 15,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          borderBottomRightRadius: 6,
          borderBottomLeftRadius: 22,
          borderCurve: 'continuous',
        }}>
        <Text selectable style={{ fontSize: 16.5, fontWeight: '500', lineHeight: 22.3, color: colors.ink }}>
          {turn.text}
        </Text>
      </View>
      {turn.photo ? <Text style={{ fontSize: 13, color: colors.t3, marginRight: 4 }}>With a photo</Text> : null}
    </View>
  );
}

/** The save behind an answer, with the words to show under its original. */
function originalOf(turn: AssistantTurn): Original | null {
  if (!turn.originalItemId) return null;
  for (const block of turn.blocks) {
    if (block.kind !== 'card') continue;
    const card = block.card;
    if ((card.kind === 'save' || card.kind === 'places' || card.kind === 'checklist' || card.kind === 'media') && card.item_id === turn.originalItemId) {
      return { itemId: card.item_id, title: card.title, meta: 'meta' in card ? card.meta : '' };
    }
  }
  return null;
}

type AnswerProps = {
  turn: AssistantTurn;
  noted: boolean;
  onOpenSave: (itemId: string, view?: string) => void;
  onNotRight: (messageId: string) => void;
  /** What the person typed under "What was off?" for an answer. */
  onWhatWasOff: (messageId: string, note: string) => void;
  onRetry: () => void;
  onOriginal: (original: Original) => void;
};

function Answer({ turn, noted, onOpenSave, onNotRight, onWhatWasOff, onRetry, onOriginal }: AnswerProps) {
  const { colors } = useTheme();
  const live = turn.phase === 'thinking';
  const original = originalOf(turn);
  // An answer that failed before it began has no thinking to show.
  const showThinking = turn.phase !== 'error' || turn.steps.length > 0 || turn.blocks.length > 0;
  return (
    <View style={{ gap: 12, marginBottom: 8 }}>
      {showThinking ? <Thinking label={turn.thinkingLabel} steps={turn.steps} live={live} /> : null}
      {turn.blocks.map((block) =>
        block.kind === 'text' ? (
          <Text key={block.key} selectable style={{ fontSize: 17, lineHeight: 25.5, color: colors.t1 }}>
            {block.text.trim()}
          </Text>
        ) : (
          <AnswerCard key={block.key} card={block.card} onOpen={onOpenSave} />
        ),
      )}
      {turn.phase === 'error' ? <ErrorCard onRetry={onRetry} /> : null}
      {turn.showActions ? (
        <Rise>
          <AnswerActions copyText={turn.copyText} noted={noted} onNotRight={() => onNotRight(turn.id)} onWhatWasOff={(note) => onWhatWasOff(turn.id, note)} onOriginal={original ? () => onOriginal(original) : undefined} />
        </Rise>
      ) : null}
    </View>
  );
}

type ThreadProps = Omit<AnswerProps, 'turn' | 'noted'> & {
  ref?: Ref<ThreadHandle>;
  turns: Turn[];
  /** A past conversation is being read. */
  opening: boolean;
  /** Room for the top bar and for the composer, which float over the thread. */
  top: number;
  bottom: number;
  notRight: readonly string[];
  /** The person has scrolled away from the end of the thread. */
  onAway: (away: boolean) => void;
};

/** The conversation: questions on the right, answers across the width, newest at the bottom. */
export function Thread({ ref, turns, opening, top, bottom, notRight, onAway, ...actions }: ThreadProps) {
  const { reduceMotion } = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const following = useRef(false);
  const away = useRef(false);

  const toLatest = (animated: boolean) => {
    following.current = true;
    scroll.current?.scrollToEnd({ animated: animated && !reduceMotion });
  };
  useImperativeHandle(ref, () => ({ toLatest: () => toLatest(true) }));

  // A question just sent goes to the end of the thread, and the thread follows its answer.
  const last = turns.at(-1);
  const asked = last?.role === 'assistant' && last.phase === 'thinking' && last.steps.length === 0 ? last.id : null;
  useEffect(() => {
    if (!asked) return;
    following.current = true;
    const timer = setTimeout(() => scroll.current?.scrollToEnd({ animated: !reduceMotion }), 40);
    return () => clearTimeout(timer);
  }, [asked, reduceMotion]);

  // A past conversation opens where it was left, at its end.
  useEffect(() => {
    if (opening) following.current = true;
  }, [opening]);

  // The keyboard coming up shortens the thread; what was being read at the end stays in view.
  useEffect(() => {
    if (following.current) scroll.current?.scrollToEnd({ animated: !reduceMotion });
  }, [bottom, reduceMotion]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const gap = contentSize.height - contentOffset.y - layoutMeasurement.height;
    following.current = gap < FOLLOW_WITHIN;
    const isAway = gap > AWAY_BEYOND;
    if (isAway !== away.current) {
      away.current = isAway;
      onAway(isAway);
    }
  };

  return (
    <ScrollView
      ref={scroll}
      onScroll={onScroll}
      scrollEventThrottle={48}
      onContentSizeChange={() => {
        if (following.current) scroll.current?.scrollToEnd({ animated: false });
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingTop: top, paddingHorizontal: SIDE, paddingBottom: bottom, gap: 14 }}
      testID="thread">
      {opening ? (
        <View accessible accessibilityLabel="Opening the conversation" style={{ gap: 12 }}>
          <Shimmer style={{ alignSelf: 'flex-end', width: 190, height: 42, borderRadius: 21 }} />
          <Shimmer style={{ width: '92%', height: 16, borderRadius: 8 }} />
          <Shimmer style={{ width: '78%', height: 16, borderRadius: 8 }} />
          <Shimmer style={{ width: '100%', height: 120, borderRadius: 22 }} />
        </View>
      ) : null}
      {turns.map((turn) =>
        turn.role === 'user' ? <Question key={turn.id} turn={turn} /> : <Answer key={turn.id} turn={turn} noted={notRight.includes(turn.id)} {...actions} />,
      )}
    </ScrollView>
  );
}
