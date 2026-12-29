import { Stack } from 'expo-router';

import { stackAnimation } from '@/lib/motion-logic';
import { useTheme } from '@/providers/theme';

/** Areas, and the Area opened from it. The tab bar stays in place over both. */
export default function AreasLayout() {
  const { colors, reduceMotion } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: stackAnimation(reduceMotion, 'default') }} />;
}
