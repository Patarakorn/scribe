import { Stack } from 'expo-router';

import { stackAnimation } from '@/lib/motion-logic';
import { useTheme } from '@/providers/theme';

/** Ask, and a save opened from an answer. Back returns to the conversation. */
export default function AskLayout() {
  const { colors, reduceMotion } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: stackAnimation(reduceMotion, 'default') }} />;
}
