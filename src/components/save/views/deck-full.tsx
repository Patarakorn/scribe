import type { DeckPage } from '@scribe/shared/understand';
import { useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { CircleButton } from '@/components/circle-button';
import { SlidePicture } from '@/components/save/views/deck-pictures';
import { fullBox, slideRatio } from '@/lib/deck-logic';
import { useDragToDismiss } from '@/lib/drag-dismiss';
import { useFrame } from '@/lib/frame';
import type { Signed } from '@/lib/signed-url';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** The slide can be pinched up to three times its size, as on the board. */
const MAX_ZOOM = 3;
/** A pinch may go a little past either end while the fingers are down; it settles back when they lift. */
const OVER = 1.2;
const TWO_TAPS = 2.5;
const SETTLE = { duration: 300, dampingRatio: 1 } as const;
/** Room kept above and below a slide, for the close button: 116 pt on the board, which leaves a turned slide 620 pt. */
const CLEAR = 116;

type ZoomProps = {
  /** The slide as it sits on the screen, after it has been turned. */
  size: { width: number; height: number };
  screen: { width: number; height: number };
  zoomed: boolean;
  onZoom: (zoomed: boolean) => void;
  children: React.ReactNode;
};

/**
 * Pinch the slide larger, from its own size to three times it, and drag it while it is. Two taps
 * zoom in, and put it back. However it is dragged, it settles with the slide still covering the
 * screen, so it cannot be lost off an edge.
 */
function Zoom({ size, screen, zoomed, onZoom, children }: ZoomProps) {
  const scale = useSharedValue(1);
  const from = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);

  const reset = () => {
    'worklet';
    scale.set(withSpring(1, SETTLE));
    x.set(withSpring(0, SETTLE));
    y.set(withSpring(0, SETTLE));
    scheduleOnRN(onZoom, false);
  };
  /** Brings the slide back so that it covers the screen, or sits in its middle where it is smaller. */
  const settle = (to: number) => {
    'worklet';
    const roomX = Math.max(0, (size.width * to - screen.width) / 2);
    const roomY = Math.max(0, (size.height * to - screen.height) / 2);
    scale.set(withSpring(to, SETTLE));
    x.set(withSpring(Math.max(-roomX, Math.min(roomX, x.get())), SETTLE));
    y.set(withSpring(Math.max(-roomY, Math.min(roomY, y.get())), SETTLE));
  };

  const pinch = Gesture.Pinch()
    .onStart(() => {
      from.set(scale.get());
    })
    .onUpdate((event) => {
      scale.set(Math.max(1 / OVER, Math.min(MAX_ZOOM * OVER, from.get() * event.scale)));
    })
    .onEnd(() => {
      if (scale.get() <= 1.02) return reset();
      settle(Math.min(MAX_ZOOM, scale.get()));
      scheduleOnRN(onZoom, true);
    });
  const pan = Gesture.Pan()
    .enabled(zoomed)
    .minPointers(1)
    .onStart(() => {
      fromX.set(x.get());
      fromY.set(y.get());
    })
    .onUpdate((event) => {
      if (scale.get() <= 1) return;
      x.set(fromX.get() + event.translationX);
      y.set(fromY.get() + event.translationY);
    })
    .onEnd(() => {
      if (scale.get() > 1) settle(Math.min(MAX_ZOOM, scale.get()));
    });
  const twice = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.get() > 1) return reset();
      scale.set(withSpring(TWO_TAPS, SETTLE));
      scheduleOnRN(onZoom, true);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }] }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, twice)}>
      <Animated.View style={[StyleSheet.absoluteFill, style]}>{children}</Animated.View>
    </GestureDetector>
  );
}

type DeckFullProps = {
  page: DeckPage;
  /** Its place in the deck, from 1. */
  n: number;
  count: number;
  /** Its small picture, shown until the full one has arrived. */
  thumb: Signed | null;
  onClose: () => void;
};

/**
 * One slide, full screen on black (PRD 7.4). A wide slide is turned on its side so that it fills
 * the phone, to be read with the phone held sideways; an upright page stays upright. Pinch or tap
 * twice to zoom; the X closes it, and so does a swipe down while it is not zoomed.
 */
export function DeckFull({ page, n, count, thumb, onClose }: DeckFullProps) {
  const { reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const [zoomed, setZoomed] = useState(false);
  const dismiss = useDragToDismiss({ direction: 'down', onClose, enabled: !zoomed });
  // The black fades as the slide is pulled away, so the deck behind shows through.
  const backdrop = useAnimatedStyle(() => ({ opacity: 1 - Math.min(0.6, Math.max(0, dismiss.drag.get()) / 500) }));
  const content = useAnimatedStyle(() => ({ transform: [{ translateY: dismiss.drag.get() }] }));

  const box = fullBox(slideRatio(page), screen.width, screen.height, frame.top(CLEAR));
  const onScreen = box.turned ? { width: box.height, height: box.width } : { width: box.width, height: box.height };

  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
      exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      testID="deck-full"
      style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, backdrop]} />
      <GestureDetector gesture={dismiss.gesture}>
        <Animated.View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }, content]}>
          <Zoom size={onScreen} screen={{ width: screen.width, height: screen.height }} zoomed={zoomed} onZoom={setZoomed}>
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel={page.title ? `Slide ${n} of ${count}, ${page.title}` : `Slide ${n} of ${count}`}
              // Placed by hand: a turned slide is longer than the screen is wide, and it is turned about its own middle.
              style={{ position: 'absolute', left: (screen.width - box.width) / 2, top: (screen.height - box.height) / 2, width: box.width, height: box.height, transform: [{ rotate: box.turned ? '90deg' : '0deg' }] }}>
              <SlidePicture page={page} n={n} thumb={thumb} wanted fit="contain" style={{ width: box.width, height: box.height, backgroundColor: '#000' }} />
            </View>
          </Zoom>
        </Animated.View>
      </GestureDetector>
      {/* A dark disc under the glass: a zoomed slide is mostly white, and the X would be lost on it. */}
      <View style={{ position: 'absolute', top: frame.top(54), right: 16, borderRadius: layout.circleButton / 2, backgroundColor: 'rgba(0,0,0,0.55)' }}>
        <CircleButton icon="x" label="Close" color="#fff" onPress={onClose} testID="deck-full-close" />
      </View>
    </Animated.View>
  );
}
