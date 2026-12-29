import { Stack } from 'expo-router';

import { stackAnimation } from '@/lib/motion-logic';
import { useTheme } from '@/providers/theme';

/** Profile, with Files, a goal and a save opened from it. The tab bar stays in place over all of them. */
export default function ProfileLayout() {
  const { colors, reduceMotion } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: stackAnimation(reduceMotion, 'default') }} />;
}
