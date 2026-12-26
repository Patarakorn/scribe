import { createContext, use, useEffect, type ComponentProps } from 'react';
import { ScrollView, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { followDrag, shouldDismiss } from '@/lib/drag-logic';
import { useTheme } from '@/providers/theme';

/** Snapping back after a drag that did not close, carrying the finger's speed (the sheet spring from the motion guide). */
const SNAP_BACK = { duration: 300, dampingRatio: 0.8 } as const;

/** A list inside a draggable surface: the drag waits while the list is scrolled down, and takes over at its top. */
export type ScrollLink = {
  /** The list's own scrolling, recognised at the same time as the drag. */
  native: ReturnType<typeof Gesture.Native>;
  offset: SharedValue<number>;
  /** The surface closes downwards, so the list hands over at its top. */
  down: boolean;
};

type Options = {
  /** Which way closes it: down for sheets, viewers and toasts, left for the drawer. */
  direction: 'down' | 'left';
  onClose: () => void;
  /** Each time the surface opens again it starts from where it rests. */
  open?: boolean;
  enabled?: boolean;
  closeAt?: number;
  flick?: number;
};

/**
 * Drag a surface away. It follows the finger 1:1 (and resists the other way), closes past a
 * distance or on a flick, and otherwise springs back with the finger's speed. With Reduce Motion
 * it does not move under the finger; the same drag still closes it, and it fades as it always does.
 *
 * `drag` is in screen points along the axis (down positive, left negative): add it to the
 * surface's own transform. Wrap the surface in a `GestureDetector` with `gesture`. A list inside
 * goes in `DismissScrollView`, under `<DismissScroll value={scroll}>`.
 */
export function useDragToDismiss({ direction, onClose, open, enabled = true, closeAt, flick }: Options) {
  const { reduceMotion } = useTheme();
  const drag = useSharedValue(0);
  const offset = useSharedValue(0);
  // The drag that starts while the list is scrolled down belongs to the list.
  const blocked = useSharedValue(false);
  const down = direction === 'down';
  const sign = down ? 1 : -1;

  useEffect(() => {
    if (open) drag.set(0);
  }, [open, drag]);

  const native = Gesture.Native();
  const pan = Gesture.Pan().enabled(enabled).maxPointers(1).simultaneousWithExternalGesture(native);
  if (down) pan.activeOffsetY(10).failOffsetX([-16, 16]);
  else pan.activeOffsetX(-12).failOffsetY([-14, 14]);
  pan
    .onStart(() => {
      blocked.set(down && offset.get() > 1);
    })
    .onUpdate((event) => {
      if (blocked.get()) return;
      if (down && offset.get() > 1) {
        // The finger went back up and the list took it.
        drag.set(0);
        return;
      }
      const along = down ? event.translationY : -event.translationX;
      drag.set(reduceMotion ? 0 : sign * followDrag(along));
    })
    .onEnd((event) => {
      if (blocked.get() || (down && offset.get() > 1)) return;
      const along = down ? event.translationY : -event.translationX;
      const speed = down ? event.velocityY : -event.velocityX;
      if (shouldDismiss(along, speed, { closeAt, flick })) scheduleOnRN(onClose);
      else drag.set(withSpring(0, { ...SNAP_BACK, velocity: sign * speed }));
    });

  const scroll: ScrollLink = { native, offset, down };
  return { gesture: pan, drag, scroll };
}

/** Handed down by a draggable surface to the list inside it. */
export const DismissScroll = createContext<ScrollLink | null>(null);

/**
 * A ScrollView that shares the finger with the surface it sits in. Inside a sheet it does not
 * bounce at its top: pulling down there moves the sheet instead.
 */
export function DismissScrollView({ onScroll, ...props }: ComponentProps<typeof ScrollView>) {
  const link = use(DismissScroll);
  const list = (
    <ScrollView
      {...props}
      bounces={link?.down ? false : props.bounces}
      scrollEventThrottle={16}
      onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
        link?.offset.set(event.nativeEvent.contentOffset.y);
        onScroll?.(event);
      }}
    />
  );
  return link ? <GestureDetector gesture={link.native}>{list}</GestureDetector> : list;
}
