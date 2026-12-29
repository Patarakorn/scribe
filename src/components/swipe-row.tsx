import { useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { Press } from '@/components/press';
import { haptic } from '@/lib/haptics';
import { rowTap, type SwipeState } from '@/lib/swipe-logic';
import { useTheme } from '@/providers/theme';

const BUTTON_WIDTH = 90;
const BUTTON_GAP = 6;
const BUTTON_RADIUS = 14;

/** Only one row is open at a time: opening another, or scrolling, closes it. */
let openRow: SwipeableMethods | null = null;
export function closeOpenRow() {
  openRow?.close();
  openRow = null;
}

const swipe: SwipeState = { dragStartedAt: null, settledAt: 0, open: false };
const dragBegan = () => {
  swipe.dragStartedAt = Date.now();
};
const dragEnded = () => {
  swipe.dragStartedAt = null;
  swipe.settledAt = Date.now();
};

/**
 * The press for a row inside a SwipeRow. The row moves with the finger, so the end of a swipe
 * looks like a tap to the row; this lets only real taps through. A tap while a row is showing
 * its button closes that row.
 */
export function rowPress(action: () => void): () => void {
  return () => {
    if (rowOpens()) action();
  };
}

/** The same for a row that is a link: whether this press opens it. A tap on a row showing its button only closes it. */
export function rowOpens(): boolean {
  const tap = rowTap({ ...swipe, open: openRow !== null }, Date.now());
  if (tap === 'close') closeOpenRow();
  return tap === 'open';
}

type SwipeRowProps = {
  children: ReactNode;
  /** "Delete" on saves, "Remove" on list items. */
  label: string;
  onAction: () => void;
  /** Rows that cannot be removed yet (still being read) do not swipe. */
  enabled?: boolean;
  /** What the row sits on, so it covers the button until it is swiped. The page, unless the row is in a card. */
  surface?: string;
  testID?: string;
};

/**
 * A row that swipes left to a red button (PRD 6.4). The swipe only reveals the button; the tap on
 * it does the deleting, and Undo is offered afterwards. VoiceOver gets the same as a row action.
 */
export function SwipeRow({ children, label, onAction, enabled = true, surface, testID }: SwipeRowProps) {
  const { colors } = useTheme();
  const row = useRef<SwipeableMethods>(null);
  // The button sits behind the row until it is swiped; a screen reader uses the row's own action instead.
  const [open, setOpen] = useState(false);
  if (!enabled) return <View>{children}</View>;

  const act = () => {
    haptic('removed');
    row.current?.close();
    if (openRow === row.current) openRow = null;
    onAction();
  };

  return (
    <Swipeable
      ref={row}
      friction={1}
      rightThreshold={(BUTTON_WIDTH + BUTTON_GAP) / 2}
      overshootRight
      overshootFriction={8}
      onSwipeableOpenStartDrag={dragBegan}
      onSwipeableCloseStartDrag={dragBegan}
      onSwipeableWillOpen={() => {
        dragEnded();
        if (openRow && openRow !== row.current) openRow.close();
        openRow = row.current;
        setOpen(true);
      }}
      onSwipeableWillClose={dragEnded}
      onSwipeableClose={() => {
        if (openRow === row.current) openRow = null;
        setOpen(false);
      }}
      renderRightActions={() => (
        // Its own rounded shape a little apart from the row and from the screen's edge, so no corner is cut.
        <View style={{ width: BUTTON_WIDTH + BUTTON_GAP, paddingHorizontal: BUTTON_GAP, paddingVertical: 3 }}>
          <Press
            onPress={act}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityElementsHidden={!open}
            importantForAccessibility={open ? 'yes' : 'no-hide-descendants'}
            testID={testID ? `${testID}-action` : undefined}
            style={{ flex: 1, borderRadius: BUTTON_RADIUS, borderCurve: 'continuous', backgroundColor: colors.destructive, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: '#fff' }}>{label}</Text>
          </Press>
        </View>
      )}>
      <View
        accessibilityActions={[{ name: 'delete', label }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'delete') act();
        }}
        style={{ backgroundColor: surface ?? colors.bg }}>
        {children}
      </View>
    </Swipeable>
  );
}
