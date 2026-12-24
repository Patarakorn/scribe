import { Text, type TextProps } from 'react-native';

import { typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** The 34 pt bold title at the top of a screen. */
export function LargeTitle({ style, ...rest }: TextProps) {
  const { colors } = useTheme();
  return <Text accessibilityRole="header" style={[typography.largeTitle, { color: colors.t1 }, style]} {...rest} />;
}

/** A 20 pt bold heading above a card. */
export function SectionTitle({ style, ...rest }: TextProps) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[typography.section, { color: colors.t1, marginTop: 30, marginBottom: 10 }, style]}
      {...rest}
    />
  );
}

/** Quiet secondary text, 13 pt unless a size is given. */
export function Caption({ style, ...rest }: TextProps) {
  const { colors } = useTheme();
  return <Text style={[{ fontSize: typography.caption.fontSize, color: colors.t3 }, style]} {...rest} />;
}
