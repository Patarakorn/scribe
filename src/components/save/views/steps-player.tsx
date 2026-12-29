import type { FollowAlongData } from '@scribe/shared/understand';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useReducer, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeIn, FadeInLeft, FadeInRight, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { CircleButton } from '@/components/circle-button';
import { Glass, useGlassMode } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Label, tabular } from '@/components/save/parts';
import { PlaybackProvider, Player, usePlayback } from '@/components/save/playback';
import { CLOCK_MS, ProgressBars, RestCard, RISE, SetDots, TimerButton } from '@/components/save/views/steps-controls';
import { FinishPage } from '@/components/save/views/steps-finish';
import { rubberband } from '@/lib/drag-logic';
import { tickIngredient } from '@/lib/follow';
import {
  canPrevious,
  due,
  elapsed,
  finishTitle,
  flatSteps,
  follow,
  kicker,
  mmss,
  nextLabel,
  progress,
  restView,
  setsOf,
  startFollow,
  swipeStep,
  timerView,
  watchLabel,
  type FlatStep,
  type FollowAction,
  type FollowState,
} from '@/lib/follow-logic';
import { serif } from '@/lib/fonts';
import { useFrame } from '@/lib/frame';
import { playerHeight } from '@/lib/player-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

type StepsPlayerProps = { detail: SaveDetail; data: FollowAlongData; startAt: number; onClose: () => void };

const SIDE = 24;
/** The boards' step change: the new step comes in from the side it lies on, 36 pt over 220 ms. */
const PUSH = { distance: 36, duration: 220 } as const;
const EASE = Easing.bezier(...motion.rise.bezier);
const PUSH_NEXT = FadeInRight.duration(PUSH.duration)
  .easing(EASE)
  .withInitialValues({ opacity: 0, transform: [{ translateX: PUSH.distance }] });
const PUSH_BACK = FadeInLeft.duration(PUSH.duration)
  .easing(EASE)
  .withInitialValues({ opacity: 0, transform: [{ translateX: -PUSH.distance }] });
/** A swipe that did not turn the page settles back without a bounce. */
const SETTLE = { duration: 300, dampingRatio: 1 } as const;
/** How far a page gives under the finger: a little towards a page that is there, hardly at all at either end. */
const GIVE = { open: 160, shut: 50 } as const;
/** The video docks under the close button. An upright one stays narrow, so the step beside it can still be read. */
const DOCK_TOP = 138;
const UPRIGHT = { width: 158, height: 280 } as const;
/** The time of a tap or of a look at the clock. Read in handlers and timers, never while drawing. */
const timeNow = () => Date.now();

/** A recipe's ingredients before the first step. A tick is the person's own and is kept with the save. */
function Ingredients({ itemId, data }: { itemId: string; data: FollowAlongData }) {
  const { colors } = useTheme();
  const toast = useToast();
  const line = kicker(data, -1);
  const tick = (index: number) =>
    void tickIngredient(itemId, index).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t keep that tick. Try again.' });
    });
  return (
    <View style={{ flex: 1, minHeight: 0, paddingTop: 22 }}>
      {line ? <Label style={{ marginBottom: 0 }}>{line}</Label> : null}
      <Text accessibilityRole="header" style={{ fontSize: 34, fontWeight: '700', letterSpacing: -0.68, color: colors.t1, marginTop: 8, marginBottom: 14 }}>
        Ingredients
      </Text>
      {/* The card is as tall as its rows, and scrolls inside itself when they do not fit. */}
      <View style={{ flexShrink: 1, backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', overflow: 'hidden' }}>
        <ScrollView showsVerticalScrollIndicator={false} alwaysBounceVertical={false} contentContainerStyle={{ paddingVertical: 4 }}>
          {data.ingredients.map((entry, index) => (
            <Press
              key={`${index}-${entry.text}`}
              onPress={() => tick(index)}
              haptic
              flashRadius={0}
              // A button that stays pressed, as on the boards: the screen tests read the tick as "selected".
              accessibilityRole="button"
              accessibilityLabel={entry.text}
              accessibilityState={{ selected: entry.done }}
              testID={`ingredient-${index}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 8, minHeight: 48 }}>
              <View
                style={{
                  width: layout.tick,
                  height: layout.tick,
                  borderRadius: layout.tick / 2,
                  borderWidth: 1.6,
                  borderColor: entry.done ? colors.accent : colors.t3,
                  backgroundColor: entry.done ? colors.accent : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {entry.done ? <Icon name="tick" small color={colors.ink} /> : null}
              </View>
              <Text style={{ flex: 1, fontSize: 16.5, color: entry.done ? colors.t3 : colors.t1 }}>{entry.text}</Text>
            </Press>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

type StepPageProps = {
  data: FollowAlongData;
  step: FlatStep;
  state: FollowState;
  now: number;
  /** Room kept free for the docked video: above the words for a wide one, beside them for an upright one. */
  above: number;
  beside: number;
  onWatch?: () => void;
  onDot: (dot: number) => void;
  onSkipRest: () => void;
  onTimer: () => void;
};

/** One step: what it is called and how to do it, and under that what there is to tick or to time. */
function StepPage({ data, step, state, now, above, beside, onWatch, onDot, onSkipRest, onTimer }: StepPageProps) {
  const { colors } = useTheme();
  const sets = setsOf(step);
  const rest = state.rest?.step === step.index ? restView(data, state, now) : null;
  const watch = watchLabel(step);
  return (
    <>
      {/* The words scroll when they are long, so the controls under them never leave the screen. */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 30 + above, paddingRight: beside, paddingBottom: 12 }} showsVerticalScrollIndicator={false} alwaysBounceVertical={false}>
        <Label style={{ marginBottom: 0 }}>{kicker(data, step.index)}</Label>
        <Text accessibilityRole="header" style={{ fontSize: 38, fontWeight: '700', letterSpacing: -0.95, lineHeight: 40.3, color: colors.t1, marginTop: 10, marginBottom: 14 }}>
          {step.name}
        </Text>
        {step.detail ? <Text style={{ fontFamily: serif.regular, fontSize: 22, lineHeight: 30.8, color: colors.t2 }}>{step.detail}</Text> : null}
        {watch && onWatch ? (
          <Press
            onPress={onWatch}
            haptic
            hitSlop={{ top: (layout.minTouch - layout.chip.height) / 2, bottom: (layout.minTouch - layout.chip.height) / 2 }}
            accessibilityRole="button"
            accessibilityLabel={watch}
            testID="steps-watch"
            style={{ alignSelf: 'flex-start', marginTop: 16, height: layout.chip.height, paddingHorizontal: layout.chip.paddingX, borderRadius: layout.chip.radius, backgroundColor: colors.s2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="play" small color={colors.t2} />
            <Text style={[tabular, { fontSize: 14, fontWeight: '500', color: colors.t2 }]}>{watch}</Text>
          </Press>
        ) : null}
      </ScrollView>
      {sets > 0 ? <SetDots total={sets} done={Math.min(sets, state.sets[step.index] ?? 0)} reps={step.reps} onDot={onDot} /> : null}
      {rest ? <RestCard left={rest.left} share={rest.share} onSkip={onSkipRest} /> : null}
      {step.duration_seconds ? (
        <View style={{ marginTop: sets > 0 ? 18 : 0 }}>
          <TimerButton view={timerView(step, state.timers[step.index], now)} onPress={onTimer} />
        </View>
      ) : null}
    </>
  );
}

function Following({ detail, data, startAt, onClose }: StepsPlayerProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const toast = useToast();
  const playback = usePlayback();
  const liquid = useGlassMode() === 'liquid';
  const { item } = detail;
  // A phone on a kitchen counter or a gym floor is read, not touched: it stays awake while this is open.
  useKeepAwake();

  // Set counts, timers and the clock last as long as the player is open; closing it lets them go.
  const [state, dispatch] = useReducer(
    (was: FollowState, action: FollowAction) => follow(data, was, action),
    null,
    () => startFollow(data, startAt, timeNow()),
  );
  // Everything that counts is read against this, a few times a second. Nothing counts ticks, so
  // time spent with the phone locked or the app put away is not lost.
  const [now, setNow] = useState(timeNow);
  /** The moment of a tap. The clock on screen is brought to it, so what the tap starts is shown from its first second. */
  const stamp = () => {
    const at = timeNow();
    setNow(at);
    return at;
  };

  const steps = flatSteps(data);
  // No step on the ingredients page and on the last one.
  const step: FlatStep | undefined = state.at >= 0 ? steps[state.at] : undefined;
  const finished = state.at >= steps.length;
  const counting = state.finishedAt === null;

  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNow(timeNow()), CLOCK_MS);
    return () => clearInterval(timer);
  }, [counting]);

  // A rest or a timer whose time is up says so once, in the hand, and is ended.
  useEffect(() => {
    const ended = due(state, now);
    if (!ended.rest && ended.timers.length === 0) return;
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(ended.timers.length > 0 ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success);
    if (ended.rest) AccessibilityInfo.announceForAccessibility('Rest is over');
    for (const index of ended.timers) {
      // A timer goes on while another step is read; when it ends there, it says which step it was for.
      const name = flatSteps(data)[index]?.name;
      if (index !== state.at && name) toast.show({ text: `Time is up · ${name}` });
      else AccessibilityInfo.announceForAccessibility('Time is up');
    }
    dispatch({ type: 'tick', now });
  }, [state, now, data, toast]);

  // Which side the next page comes in from: the side it lies on.
  const [shown, setShown] = useState<{ at: number; way: 1 | -1 }>({ at: state.at, way: 1 });
  if (shown.at !== state.at) setShown({ at: state.at, way: state.at > shown.at ? 1 : -1 });

  const drag = useSharedValue(0);
  const heading = step ? `${kicker(data, state.at)}. ${step.name}` : finished ? finishTitle(data.kind) : 'Ingredients';
  const { stop } = playback;
  useEffect(() => {
    // The new page starts where pages rest, and the video belonged to the step it was asked on.
    drag.set(0);
    stop();
    AccessibilityInfo.announceForAccessibility(heading);
  }, [state.at, heading, stop, drag]);

  const canNext = !finished;
  const canBack = canPrevious(data, state.at);
  const move = (way: 1 | -1) => {
    if (process.env.EXPO_OS === 'ios') {
      // Finishing is worth more than the tick of a page turning.
      if (way === 1 && state.at === steps.length - 1) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      else void Haptics.selectionAsync();
    }
    dispatch({ type: way === 1 ? 'next' : 'previous', now: stamp() });
  };

  // A swipe to the side turns the page. It gives way to anything that scrolls up and down.
  const pan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetX([-16, 16])
    .failOffsetY([-14, 14])
    .onUpdate((event) => {
      if (reduceMotion) return;
      const open = event.translationX < 0 ? canNext : canBack;
      drag.set(rubberband(event.translationX, open ? GIVE.open : GIVE.shut));
    })
    .onEnd((event) => {
      const way = swipeStep(event.translationX, event.velocityX);
      // The page stays under the finger until the next one arrives and takes its place.
      if (way !== 0 && (way === 1 ? canNext : canBack)) scheduleOnRN(move, way);
      else drag.set(withSpring(0, SETTLE));
    });
  const given = useAnimatedStyle(() => ({ transform: [{ translateX: drag.get() }] }));

  const hasVideo = (item.type === 'reel' || item.type === 'video') && Boolean(item.source_url);
  const upright = playback.media !== null && playback.media.kind !== 'youtube';
  const wide = screen.width - 32;
  const dock = upright ? UPRIGHT : { width: wide, height: playerHeight('youtube', wide) };
  const above = playback.active && !upright ? dock.height + 4 : 0;
  const beside = playback.active && upright ? dock.width + 12 - (SIDE - 16) : 0;

  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
      exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      testID="steps-player"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]}>
      <GestureDetector gesture={pan}>
        <View style={{ flex: 1, paddingTop: frame.top(62), paddingHorizontal: SIDE, paddingBottom: frame.bottom(34) }}>
          <ProgressBars bars={progress(data, state.at)} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginHorizontal: -8 }}>
            <CircleButton icon="x" label="Close" onPress={onClose} testID="steps-close" />
            <Text style={[tabular, { fontSize: 14, color: colors.t3 }]} testID="steps-clock">
              {mmss(elapsed(state, now))}
            </Text>
          </View>

          <Animated.View style={[{ flex: 1, minHeight: 0 }, given]}>
            {step ? (
              <Animated.View key={state.at} entering={reduceMotion ? undefined : shown.way > 0 ? PUSH_NEXT : PUSH_BACK} style={{ flex: 1, minHeight: 0 }}>
                <StepPage
                  data={data}
                  step={step}
                  state={state}
                  now={now}
                  above={above}
                  beside={beside}
                  onWatch={hasVideo && step.t_seconds !== null ? () => playback.playAt(step.t_seconds ?? 0) : undefined}
                  onDot={(dot) => dispatch({ type: 'set', dot, now: stamp() })}
                  onSkipRest={() => dispatch({ type: 'skipRest' })}
                  onTimer={() => dispatch({ type: 'timer', now: stamp() })}
                />
              </Animated.View>
            ) : (
              <Animated.View key={finished ? 'finish' : 'ingredients'} entering={reduceMotion ? undefined : RISE} style={{ flex: 1, minHeight: 0 }}>
                {finished ? <FinishPage detail={detail} data={data} state={state} now={now} onClose={onClose} /> : <Ingredients itemId={item.id} data={data} />}
              </Animated.View>
            )}
          </Animated.View>

          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
            {canBack ? (
              <Press onPress={() => move(-1)} flashRadius={25} ownFeedback={liquid} accessibilityRole="button" accessibilityLabel="Previous" testID="steps-prev">
                <Glass radius={25} interactive style={{ width: 50, height: 50, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="chevLeft" color={colors.t1} />
                </Glass>
              </Press>
            ) : null}
            <PrimaryButton label={nextLabel(data, state.at)} onPress={() => (finished ? onClose() : move(1))} style={{ flex: 1 }} testID="steps-next" />
          </View>
        </View>
      </GestureDetector>

      {playback.active ? (
        <Animated.View
          entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
          exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
          style={{ position: 'absolute', top: frame.top(DOCK_TOP), right: 16, ...dock, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: '#000', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }}
          testID="steps-dock">
          <Player style={{ flex: 1 }} />
          <Press
            onPress={stop}
            hitSlop={7}
            flashRadius={15}
            accessibilityRole="button"
            accessibilityLabel="Close video"
            testID="steps-watch-close"
            style={{ position: 'absolute', top: 6, left: 6, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" small color="#fff" />
          </Press>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

/**
 * One step a screen, full screen: sets, rests and timers, then what was done (PRD 7.3).
 *
 * The tab bar is drawn over every screen, so the player is drawn by the host that sits above it.
 * What is drawn there no longer sits inside the save's own providers, so the player brings its own
 * playback: the video a step asks for plays in the player's dock, and is gone when the player closes.
 */
export function StepsPlayer(props: StepsPlayerProps) {
  const { item } = props.detail;
  return (
    <Portal>
      <PlaybackProvider url={item.source_url} platform={item.source_platform} duration={item.duration_seconds}>
        <Following {...props} />
      </PlaybackProvider>
    </Portal>
  );
}
