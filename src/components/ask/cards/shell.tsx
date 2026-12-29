import type { ReactNode } from 'react';
import { Text, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { RISE } from '@/lib/motion';
import { typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';


/** A piece of an answer arrives by rising 10 pt into place. With Reduce Motion it is simply there. */
export function Rise({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { reduceMotion } = useTheme();
  return (
    <Animated.View entering={reduceMotion ? undefined : RISE} style={style} testID={testID}>
      {children}
    </Animated.View>
  );
}

/** The surface every card of an answer sits on. */
export function CardShell({ children, style, testID }: { children: ReactNode; style?: StyleProp<ViewStyle>; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Rise testID={testID} style={[{ backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous' }, style]}>
      {children}
    </Rise>
  );
}

/** "From these reels", "Not from your saves", "From the web": where the part of the answer under it comes from. */
export function SourceLabel({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <Rise style={{ marginTop: 8, marginBottom: -4, marginLeft: 2 }}>
      <Text accessibilityRole="header" style={[typography.label, { color: colors.t3 }]}>
        {text}
      </Text>
    </Rise>
  );
}
