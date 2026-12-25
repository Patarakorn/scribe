import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { PrimaryButton } from '@/components/primary-button';
import { Sheet, SheetButton } from '@/components/sheet';
import { useTheme } from '@/providers/theme';

type PermissionSheetProps = {
  open: boolean;
  icon: IconName;
  title: string;
  line: string;
  onContinue: () => void;
  onClose: () => void;
};

/** Shown once before a system permission prompt: what Scribe is about to ask for, and why (PRD 6.12). */
export function PermissionSheet({ open, icon, title, line, onContinue, onClose }: PermissionSheetProps) {
  const { colors } = useTheme();
  return (
    <Sheet open={open} onClose={onClose} testID="permission-sheet" style={{ paddingTop: 22, paddingHorizontal: 18, paddingBottom: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ width: 54, height: 54, borderRadius: 17, borderCurve: 'continuous', backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={27} color={colors.accent} />
        </View>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1 }}>
            {title}
          </Text>
          <Text style={{ fontSize: 15.5, lineHeight: 21, color: colors.t2, marginTop: 2 }}>{line}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <SheetButton label="Not now" width={120} onPress={onClose} testID="permission-not-now" />
        <PrimaryButton label="Continue" onPress={onContinue} style={{ flex: 1 }} testID="permission-continue" />
      </View>
    </Sheet>
  );
}
