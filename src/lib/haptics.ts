// The one place that talks to the Taptic Engine. Screens name what happened; which haptic that
// gives is decided in haptics-logic.ts.
import * as Haptics from 'expo-haptics';

import { hapticFor, type HapticEvent } from '@/lib/haptics-logic';

export type { HapticEvent } from '@/lib/haptics-logic';

export function haptic(event: HapticEvent): void {
  if (process.env.EXPO_OS !== 'ios') return;
  const kind = hapticFor(event);
  const sent =
    kind === 'light'
      ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      : kind === 'medium'
        ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        : kind === 'success'
          ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
          : kind === 'warning'
            ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
            : Haptics.selectionAsync();
  // A phone with haptics turned off answers with an error: there is nothing to do about it.
  sent.catch(() => undefined);
}
