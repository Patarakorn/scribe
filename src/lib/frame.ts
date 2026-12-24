import { useSafeAreaInsets } from 'react-native-safe-area-context';

// The design is drawn on a 393 x 852 frame whose safe area is 59 pt at the top and 34 pt at the
// bottom. Positions measured from an edge on the boards move with the real safe area, so the
// layout keeps its relationship to the status bar and the home indicator on every iPhone.
const DESIGN_SAFE_TOP = 59;
const DESIGN_SAFE_BOTTOM = 34;
/** Phones without a home indicator keep at least this much room under floating controls. */
const MIN_BOTTOM_SHIFT = -14;

export function useFrame() {
  const insets = useSafeAreaInsets();
  const topShift = insets.top - DESIGN_SAFE_TOP;
  const bottomShift = Math.max(insets.bottom - DESIGN_SAFE_BOTTOM, MIN_BOTTOM_SHIFT);
  return {
    /** A distance from the top edge on the boards, as a distance from the top of this screen. */
    top: (designTop: number) => designTop + topShift,
    /** A distance from the bottom edge on the boards, as a distance from the bottom of this screen. */
    bottom: (designBottom: number) => designBottom + bottomShift,
  };
}
