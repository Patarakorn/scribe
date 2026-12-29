import { Stack } from 'expo-router';

import { stackAnimation } from '@/lib/motion-logic';
import { useTheme } from '@/providers/theme';

/** Reminders, a list opened from it, and a save opened from a reminder's source. The tab bar stays in place over all three. */
export default function RemindersLayout() {
  const { colors, reduceMotion } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: stackAnimation(reduceMotion, 'default') }} />;
}
