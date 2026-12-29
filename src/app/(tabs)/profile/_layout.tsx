import { Stack } from 'expo-router';

import { useTheme } from '@/providers/theme';

/** Profile, with Files, a goal and a save opened from it. The tab bar stays in place over all of them. */
export default function ProfileLayout() {
  const { colors } = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
