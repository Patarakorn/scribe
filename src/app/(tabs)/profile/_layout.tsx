import { Stack } from 'expo-router';

import { useTheme } from '@/providers/theme';

/** Profile, and Files opened from it. The tab bar stays in place over both. */
export default function ProfileLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
