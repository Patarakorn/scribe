import { Text, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { Glass, useGlassMode } from '@/components/glass';
import { PrimaryButton } from '@/components/primary-button';
import { Screen } from '@/components/screen';
import { Switch } from '@/components/switch';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { ToastHost } from '@/components/toast';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** Only reachable in builds made with EXPO_PUBLIC_E2E=1. Shows the shared pieces on one screen for checks. */
export default function Gallery() {
  const { colors, contrast, reduceMotion, reduceTransparency, userContrast, setUserContrast } = useTheme();
  const mode = useGlassMode();
  const toast = useToast();
  return (
    <View style={{ flex: 1 }}>
      <Screen>
        <LargeTitle>Gallery</LargeTitle>
        <Caption testID="gallery-state" style={{ marginTop: 6 }}>
          {`glass ${mode} · contrast ${contrast} · reduce motion ${reduceMotion ? 'on' : 'off'} · reduce transparency ${reduceTransparency ? 'on' : 'off'}`}
        </Caption>

        <SectionTitle>Glass</SectionTitle>
        <View style={{ height: 150, borderRadius: 22, overflow: 'hidden', backgroundColor: colors.s2, justifyContent: 'center', padding: 16, gap: 12 }}>
          <View style={{ position: 'absolute', left: 30, top: 16, width: 120, height: 120, borderRadius: 60, backgroundColor: colors.accent }} />
          <View style={{ position: 'absolute', right: 30, top: 40, width: 90, height: 90, borderRadius: 45, backgroundColor: colors.red }} />
          <Glass radius={22} testID="glass-regular" style={{ height: 50, justifyContent: 'center', paddingHorizontal: 18 }}>
            <Text style={{ color: colors.t1, fontSize: 15, fontWeight: '600' }}>Regular glass</Text>
          </Glass>
          <Glass variant="dark" radius={22} testID="glass-dark" style={{ height: 50, justifyContent: 'center', paddingHorizontal: 18 }}>
            <Text style={{ color: colors.t1, fontSize: 15, fontWeight: '600' }}>Dark glass</Text>
          </Glass>
        </View>

        <SectionTitle>Controls</SectionTitle>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <CircleButton icon="plus" label="Sample button" onPress={() => toast.show({ text: 'Copied' })} testID="gallery-circle" />
          <Switch label="Increase contrast" value={userContrast} onChange={setUserContrast} testID="gallery-contrast" />
        </View>

        <SectionTitle>Toasts</SectionTitle>
        <View style={{ gap: 10 }}>
          <PrimaryButton label="Plain toast" onPress={() => toast.show({ text: 'Copied' })} testID="toast-plain" />
          <PrimaryButton
            label="Toast with one action"
            onPress={() => toast.show({ text: 'Completed', actions: [{ label: 'Undo', onPress: () => toast.show({ text: 'Marked as not done' }) }] })}
            testID="toast-undo"
          />
          <PrimaryButton
            label="Toast with two actions"
            tone="quiet"
            onPress={() =>
              toast.show({
                text: 'Added · Sat, Dec 26, 9:00 AM',
                sub: 'Scribe will remind you',
                actions: [
                  { label: 'Undo', onPress: () => toast.show({ text: 'Reminder removed' }) },
                  { label: 'View', onPress: () => undefined },
                ],
              })
            }
            testID="toast-two"
          />
        </View>
      </Screen>
      <ToastHost />
    </View>
  );
}
