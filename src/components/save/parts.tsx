import { Image, type ImageContentPosition } from 'expo-image';
import { Text, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { useSignedUrl, type Bucket } from '@/lib/signed-url';
import { typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

/** The small line above a section or a headline, in sentence case. */
export function Label({ style, ...rest }: TextProps) {
  const { colors } = useTheme();
  return <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginBottom: 12 }, style]} {...rest} />;
}

/** A stored picture, shown through a short-lived link. A plain tile until it has loaded or when there is none. */
export function Picture({
  bucket,
  path,
  style,
  fit = 'cover',
  position,
  label,
}: {
  bucket: Bucket;
  path: string | null | undefined;
  style?: StyleProp<ViewStyle>;
  fit?: 'cover' | 'contain';
  position?: ImageContentPosition;
  label?: string;
}) {
  const { colors } = useTheme();
  const source = useSignedUrl(bucket, path);
  if (!source) return <View style={[{ backgroundColor: colors.s2 }, style]} />;
  return (
    <Image
      source={source}
      contentFit={fit}
      contentPosition={position}
      transition={150}
      accessibilityIgnoresInvertColors
      accessible={Boolean(label)}
      accessibilityLabel={label}
      style={[{ backgroundColor: colors.s2 }, style as never]}
    />
  );
}

/** "50% 35%" as a picture position: where the subject of a cover sits. */
export function focusPosition(focus: string | null | undefined): ImageContentPosition {
  const [left, top] = (focus ?? '').trim().split(/\s+/);
  const percent = (value: string | undefined) => (value && /^\d+(\.\d+)?%$/.test(value) ? (value as `${number}%`) : '50%');
  return { left: percent(left), top: percent(top) };
}

/** The small pill button on a glass bar or beside a headline: "Article", "Edit", "Done". */
export function PillButton({
  label,
  onPress,
  tone = 'glass',
  icon,
  inert = false,
  testID,
}: {
  label: string;
  onPress?: () => void;
  /** `glass` sits on a glass bar, `surface` on the page, `light` is the bright "Done". */
  tone?: 'glass' | 'surface' | 'light';
  icon?: IconName;
  /** Drawn as on the board but not built yet in this milestone. */
  inert?: boolean;
  testID?: string;
}) {
  const { colors } = useTheme();
  const background = tone === 'light' ? colors.t1 : tone === 'surface' ? colors.s2 : 'rgba(255,255,255,0.14)';
  const color = tone === 'light' ? colors.bg : colors.t1;
  return (
    <Press
      onPress={onPress}
      disabled={inert || !onPress}
      hitSlop={{ top: 5, bottom: 5 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inert || !onPress }}
      testID={testID}
      style={{ height: 34, paddingHorizontal: tone === 'light' ? 16 : 11, borderRadius: 17, backgroundColor: background, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {icon ? <Icon name={icon} small color={color} /> : null}
      <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color }}>
        {label}
      </Text>
    </Press>
  );
}

/** A full-width row in a dark glass menu: words on the left, an icon on the right. */
export function MenuRow({ label, icon, onPress, color, testID }: { label: string; icon: IconName; onPress: () => void; color?: string; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={{ minHeight: 46, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 14 }}>
      <Text style={{ fontSize: 16, color: color ?? colors.t1 }}>{label}</Text>
      <Icon name={icon} size={20} color={color ?? colors.t1} />
    </Press>
  );
}

export function Hairline({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 0.5, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: 6, marginHorizontal: 10 }, style]} />;
}

export const tabular: TextStyle = { fontVariant: ['tabular-nums'] };
