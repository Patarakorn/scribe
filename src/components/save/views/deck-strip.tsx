import type { DeckPage } from '@scribe/shared/understand';
import { useEffect } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, FadeIn, FadeOut, useAnimatedReaction, useAnimatedStyle, useSharedValue, withDecay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Glass } from '@/components/glass';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { thumbOf, ThumbPicture, type ThumbLinks } from '@/components/save/views/deck-pictures';
import { BUBBLE, bubbleLeft, coastVelocity, fitBox, maxTravel, offsetAt, SCRUB_AFTER, slideAt, slideRatio, snapTravel, STRIP, stripContentWidth, stripOf, stripTravel, stripWindow, thumbX, travelFromDrag } from '@/lib/deck-logic';
import { useFrame } from '@/lib/frame';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** The strip floats 12 pt in from each side, 98 pt up from the foot of the board, above the page's own bar. */
const SIDE = 12;
const BOTTOM = 98;
const RADIUS = 20;
/** The strip slides to the current thumbnail in 200 ms, easing out. */
const SETTLE = { duration: 200, easing: Easing.bezier(0.23, 1, 0.32, 1) } as const;
const THUMB_TOP = (STRIP.height - STRIP.thumbHeight) / 2;
/** What the finger is doing to the strip. */
const IDLE = 0;
const DRAGGING = 1;
const COASTING = 2;
/** A touch has stopped a coast and has not moved yet. */
const CAUGHT = 3;

type DeckStripProps = {
  pages: readonly DeckPage[];
  /** The slide that is open, from 1. 0 on the Summary. */
  current: number;
  /** The slide the strip is on while it is scrubbed. */
  scrub: number | null;
  thumbs: ThumbLinks;
  /** A thumbnail was tapped. */
  onJump: (n: number) => void;
  /** The scrub came onto another slide. */
  onScrub: (n: number) => void;
  /** The scrub is over, resting on this slide. */
  onScrubEnd: (n: number) => void;
};

/**
 * The strip of thumbnails over the foot of a deck (PRD 7.4), a filmstrip with the open slide in
 * its middle. A tap on a thumbnail opens its slide. A drag scrubs: the strip moves with the finger,
 * a slide for every 50 pt, later slides to the left, and a preview of the slide it is on shows
 * above the count. Let go while moving and the strip coasts on, slowing to rest on a slide; a touch
 * stops it. With Reduce Motion it does not coast.
 *
 * One shared value, the strip's travel, drives where the strip is and which slide is open, on the
 * UI thread: a scrub never waits for React, which hears only when the slide changes. Only the
 * thumbnails near the current one are mounted.
 */
export function DeckStrip({ pages, current, scrub, thumbs, onJump, onScrub, onScrubEnd }: DeckStripProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screenWidth = useWindowDimensions().width;
  const count = pages.length;
  const strip = stripOf(screenWidth - SIDE * 2, count);
  const scrubbing = scrub !== null;
  const marked = scrub ?? current;

  const rest = stripTravel(Math.min(current, count));
  const travel = useSharedValue(rest);
  const from = useSharedValue(rest);
  const phase = useSharedValue(IDLE);
  /** The touch that is down stopped a coast: it is not also a tap on the thumbnail it landed on. */
  const stopping = useSharedValue(false);

  // When the page is turned some other way, the strip follows it. A scrub has the strip until it ends.
  useEffect(() => {
    if (scrubbing) return;
    travel.set(reduceMotion ? rest : withTiming(rest, SETTLE));
  }, [rest, scrubbing, reduceMotion, travel]);

  /** The scrub ends: the strip comes to rest on the nearest slide, and React is told which. */
  const finish = () => {
    'worklet';
    phase.set(IDLE);
    const end = snapTravel(travel.get(), strip);
    travel.set(reduceMotion ? end : withTiming(end, SETTLE));
    scheduleOnRN(onScrubEnd, slideAt(end, strip));
  };

  const pan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetX([-SCRUB_AFTER, SCRUB_AFTER])
    .failOffsetY([-16, 16])
    .onBegin(() => {
      // A new touch stops a coasting strip where it is.
      stopping.set(phase.get() === COASTING);
      if (phase.get() !== COASTING) return;
      cancelAnimation(travel);
      phase.set(CAUGHT);
    })
    .onStart(() => {
      cancelAnimation(travel);
      from.set(travel.get());
      phase.set(DRAGGING);
    })
    .onUpdate((event) => {
      travel.set(travelFromDrag(from.get(), event.translationX, strip));
    })
    .onEnd((event) => {
      if (phase.get() !== DRAGGING) return;
      const velocity = coastVelocity(event.velocityX, reduceMotion);
      if (velocity === 0) return finish();
      phase.set(COASTING);
      travel.set(
        withDecay({ velocity, clamp: [0, maxTravel(strip)] }, (finished) => {
          // A coast that was caught by a touch is ended by that touch.
          if (finished && phase.get() === COASTING) finish();
        }),
      );
    })
    .onFinalize(() => {
      // The touch that caught the strip lifted without dragging it.
      if (phase.get() === CAUGHT) finish();
    });

  // React hears about a scrub only when it comes onto another slide, not on every frame.
  useAnimatedReaction(
    () => (phase.get() === IDLE ? 0 : slideAt(travel.get(), strip)),
    (now, before) => {
      if (now > 0 && now !== before) scheduleOnRN(onScrub, now);
    },
  );

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -offsetAt(travel.get(), strip) }] }));

  const shown = stripWindow(marked, count);
  const numbers = Array.from({ length: Math.max(0, shown.to - shown.from + 1) }, (_, index) => shown.from + index);
  const previewed = scrub === null ? undefined : pages[scrub - 1];

  return (
    <>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', left: bubbleLeft(screenWidth), bottom: frame.bottom(BUBBLE.bottom), width: BUBBLE.width }}>
        {previewed ? (
          <Animated.View
            entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
            exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
            style={{ borderRadius: 10, borderCurve: 'continuous', boxShadow: '0 12px 30px rgba(0,0,0,0.6)' }}>
            <View style={{ borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.s2 }}>
              <ThumbPicture source={thumbOf(thumbs, previewed)} style={{ width: BUBBLE.width, height: fitBox(slideRatio(previewed), BUBBLE.width, 126).height }} />
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, paddingVertical: 7, paddingHorizontal: 10 }}>
                <Text style={[tabular, { fontSize: 12.5, fontWeight: '600', color: colors.t1 }]}>{scrub}</Text>
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: colors.t2 }}>
                  {previewed.title}
                </Text>
              </View>
            </View>
          </Animated.View>
        ) : null}
      </View>

      <View style={{ position: 'absolute', left: SIDE, right: SIDE, bottom: frame.bottom(BOTTOM) }}>
        <Glass radius={RADIUS} style={{ height: STRIP.height }} testID="deck-strip">
          <GestureDetector gesture={pan}>
            <View collapsable={false} style={{ flex: 1, borderRadius: RADIUS, borderCurve: 'continuous', overflow: 'hidden' }}>
              <Animated.View style={[{ width: stripContentWidth(strip), height: STRIP.height }, rowStyle]}>
                {numbers.map((n) => {
                  const page = pages[n - 1];
                  const on = n === marked;
                  return (
                    <Press
                      key={n}
                      onPress={() => {
                        if (!stopping.get()) onJump(n);
                      }}
                      // The thumbnail is 46 by 30; its touch area is the whole height of the strip and reaches its neighbours.
                      hitSlop={{ top: THUMB_TOP, bottom: THUMB_TOP, left: STRIP.gap / 2, right: STRIP.gap / 2 }}
                      accessibilityRole="button"
                      accessibilityLabel={page.title ? `Slide ${n}, ${page.title}` : `Slide ${n}`}
                      accessibilityState={{ selected: on }}
                      testID={`deck-thumb-${n}`}
                      style={{
                        position: 'absolute',
                        left: thumbX(n),
                        top: THUMB_TOP,
                        width: STRIP.thumb,
                        height: STRIP.thumbHeight,
                        borderRadius: 5,
                        opacity: on ? 1 : 0.55,
                        boxShadow: on ? `0 0 0 2px ${colors.accent}` : undefined,
                      }}>
                      <ThumbPicture source={thumbOf(thumbs, page)} style={{ width: STRIP.thumb, height: STRIP.thumbHeight, borderRadius: 5 }} />
                    </Press>
                  );
                })}
              </Animated.View>
            </View>
          </GestureDetector>
        </Glass>
      </View>
    </>
  );
}
