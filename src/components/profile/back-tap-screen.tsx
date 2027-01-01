import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { BACK_TAP, BACK_TAP_LINKS, type BackTapLink } from '@/lib/back-tap-guide';
import { useFrame } from '@/lib/frame';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const SIDE = 20;
const back = () => (router.canGoBack() ? router.back() : router.replace('/profile'));
const ICONS: Record<BackTapLink['key'], 'mic' | 'bell'> = { voice: 'mic', reminder: 'bell' };

/**
 * Back Tap shortcut (M18): how to make a Shortcut that starts a voice note, and bind it to a
 * double tap on the back of the phone. The links are copied from here, so nothing is typed.
 */
export function BackTapScreen() {
  const { colors } = useTheme();
  const frame = useFrame();
  const toast = useToast();

  const copy = (link: BackTapLink) => {
    void Clipboard.setStringAsync(link.url).then(
      () => toast.show({ text: BACK_TAP.copied }),
      () => toast.show({ text: 'Couldn’t copy the link. Try again.' }),
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="back-tap-view">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: frame.top(112), paddingHorizontal: SIDE, paddingBottom: frame.bottom(130) }}>
        <LargeTitle>{BACK_TAP.title}</LargeTitle>
        <Text style={{ fontSize: 15.5, lineHeight: 21, marginTop: 8, color: colors.t2 }}>{BACK_TAP.intro}</Text>

        <SectionTitle>Set it up</SectionTitle>
        <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 6 }}>
          {BACK_TAP.steps.map((step, index) => (
            <View key={step} accessible accessibilityLabel={`Step ${index + 1}. ${step}`} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, paddingLeft: 16, paddingRight: 14 }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, marginTop: -1, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.accent, fontVariant: ['tabular-nums'] }}>{index + 1}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 16, lineHeight: 21.5, color: colors.t1 }}>{step}</Text>
            </View>
          ))}
        </View>

        <SectionTitle>{BACK_TAP.linksTitle}</SectionTitle>
        <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
          {BACK_TAP_LINKS.map((link) => (
            <Press
              key={link.key}
              onPress={() => copy(link)}
              accessibilityRole="button"
              accessibilityLabel={`${BACK_TAP.copy}, ${link.label}`}
              accessibilityHint={link.caption}
              testID={link.testID}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 8, paddingLeft: 16, paddingRight: 14 }}>
              <Icon name={ICONS[link.key]} color={colors.t2} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 16, color: colors.t1 }}>{link.label}</Text>
                <Text numberOfLines={1} selectable style={{ fontSize: 13, color: colors.t3 }}>
                  {link.url}
                </Text>
              </View>
              <Icon name="copy" size={18} color={colors.accent} />
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.accent }}>{BACK_TAP.copy}</Text>
            </Press>
          ))}
        </View>
        <Caption style={{ fontSize: 13, lineHeight: 17, paddingHorizontal: 16, paddingTop: 8 }}>{BACK_TAP.linksCaption}</Caption>
        <Caption style={{ fontSize: 13, lineHeight: 17, paddingHorizontal: 16, paddingTop: 12 }}>{BACK_TAP.actionButton}</Caption>
      </ScrollView>
      <EdgeFade edge="top" height={frame.top(112)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Profile" onPress={back} testID="back-tap-back" />
      </View>
    </View>
  );
}
