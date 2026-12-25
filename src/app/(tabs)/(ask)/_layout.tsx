import { Stack } from 'expo-router';

import { useTheme } from '@/providers/theme';

/** Ask, and a save opened from an answer. Back returns to the conversation. */
export default function AskLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
