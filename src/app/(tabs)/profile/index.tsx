import { FILE_KINDS, fileKindLabel, type FileKind } from '@scribe/shared/files';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { Facts, Goals } from '@/components/profile/memory-sections';
import { Screen } from '@/components/screen';
import { Switch } from '@/components/switch';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { alertPermission, answerSuggestionForTest, sendSampleAlert } from '@/lib/alerts';
import { firstName, initial } from '@/lib/auth-logic';
import { E2E } from '@/lib/env';
import { fileCounts } from '@/lib/library-logic';
import { useCounts, useProfile, useSetSettings, type ProfileSettings } from '@/lib/profile';
import { suggestionCards } from '@/lib/reminders-logic';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const KIND_ICONS: Record<FileKind, IconName> = { images: 'photo', links: 'link', documents: 'file', recordings: 'wave', chats: 'chat', notes: 'note' };

export default function Profile() {
  const { session, signOut, leave } = useAuth();
  const [leavingNow, setLeavingNow] = useState(false);
  const { colors, userContrast, systemContrast, setUserContrast } = useTheme();
  const userId = session?.user.id;
  const profile = useProfile(userId);
  const counts = useCounts(userId);
  const name = profile.data?.display_name?.trim() || firstName(null, session?.user.email);
  const { library, libraryReady } = useCapture();
  const files = fileCounts(library);
  const settings = profile.data?.settings;
  const { mutate: setSettings } = useSetSettings(userId);
  const { askForAlerts, rows: reminders, today } = useRemindersApi();
  const toast = useToast();

  /** iOS has alerts turned off for Scribe, so only the Settings app can turn them on. */
  const alertsBlocked = () => toast.show({ text: 'Notifications are off for Scribe', actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });
  /** Asks first if the phone has not been asked yet. False means no alert can be shown. */
  const allowed = async () => {
    if (await askForAlerts()) return true;
    if ((await alertPermission()) === 'denied') alertsBlocked();
    return false;
  };
  const setAlerts = (value: boolean) => {
    setSettings({ alerts_on: value });
    if (value) void allowed();
  };
  const showSample = async () => {
    if (!(await allowed())) return;
    if (await sendSampleAlert()) toast.show({ text: 'A sample alert is on its way' });
    else toast.show({ text: 'Couldn’t send the sample. Try again.' });
  };
  /** Delete account and data: on to sign-in, where the Undo is. Only a failure is said here. */
  const deleteAccount = async () => {
    if (leavingNow) return;
    setLeavingNow(true);
    const message = await leave();
    if (message) {
      setLeavingNow(false);
      toast.show({ text: message });
    }
  };
  /**
   * Test builds only: answers the alert for the first suggested reminder as iOS would after a tap
   * on one of its buttons, or on the alert itself. A screen test cannot send a simulator a push.
   */
  const answerAlert = (tapped: 'add' | 'dismiss' | 'open') => {
    const [card] = suggestionCards(reminders, Object.fromEntries(library.items.map((item) => [item.id, item])), today);
    if (card) answerSuggestionForTest(card.id, card.itemId, tapped);
    else if (tapped === 'open') answerSuggestionForTest('00000000-0000-4000-8000-000000000000', null, tapped);
  };
  const switches: { key: keyof ProfileSettings; label: string; testID: string; onChange: (value: boolean) => void }[] = [
    { key: 'alerts_on', label: 'Alert me when a reminder is due', testID: 'alerts-on', onChange: setAlerts },
    { key: 'suggestions_on', label: 'Suggest reminders from captures', testID: 'suggestions-on', onChange: (value) => setSettings({ suggestions_on: value }) },
  ];

  return (
    <Screen keyboard>
      <LargeTitle style={{ marginTop: 8, marginBottom: 20 }}>Profile</LargeTitle>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View
          accessibilityElementsHidden
          style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 24, fontWeight: '600', color: colors.t1 }}>{profile.isPending ? '' : initial(name)}</Text>
        </View>
        <View>
          <Text selectable testID="profile-name" style={{ fontSize: 20, fontWeight: '600', color: colors.t1 }}>
            {profile.isPending ? ' ' : name}
          </Text>
          <Caption style={{ fontSize: 14 }}>{counts.data ? `${counts.data.saves} saves · ${counts.data.areas} Areas` : ' '}</Caption>
        </View>
      </View>

      {/* What Scribe uses to file, write and answer for this person (PRD 11). Both lists are theirs to change. */}
      <Facts />
      <Goals />

      {/* Everything that was saved, by kind (PRD 6.11). Each row opens Files on that kind. */}
      <SectionTitle>Files</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        {FILE_KINDS.map((kind) => (
          <Press
            key={kind}
            onPress={() => router.push({ pathname: '/profile/files', params: { kind } })}
            accessibilityRole="button"
            accessibilityLabel={`${fileKindLabel(kind)}, ${files[kind]}`}
            testID={`files-${kind}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingLeft: 16, paddingRight: 12 }}>
            <Icon name={KIND_ICONS[kind]} color={colors.t2} />
            <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>{fileKindLabel(kind)}</Text>
            <Text style={{ fontSize: 15, color: colors.t3, fontVariant: ['tabular-nums'] }}>{libraryReady ? files[kind] : ''}</Text>
            <Icon name="chevRight" size={18} color={colors.t3} />
          </Press>
        ))}
      </View>

      {/* What Scribe may tell the person, and when (PRD 6.11). Both are on until turned off. */}
      <SectionTitle>Notifications</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        {switches.map((row) => (
          <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingLeft: 16, paddingRight: 14 }}>
            <Text style={{ flex: 1, fontSize: 16, lineHeight: 20, color: colors.t1 }}>{row.label}</Text>
            <Switch label={row.label} value={settings?.[row.key] !== false} onChange={row.onChange} testID={row.testID} />
          </View>
        ))}
        <Press
          onPress={() => void showSample()}
          accessibilityRole="button"
          testID="alerts-sample"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingLeft: 16, paddingRight: 12 }}>
          <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>See how they look</Text>
          <Icon name="chevRight" size={18} color={colors.t3} />
        </Press>
      </View>

      <SectionTitle>Account</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingLeft: 16, paddingRight: 14 }}>
          <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>Increase contrast</Text>
          {/* When iOS itself asks for more contrast the app already follows it, so the switch shows on. */}
          <Switch
            label="Increase contrast"
            value={userContrast || systemContrast}
            onChange={setUserContrast}
            testID="increase-contrast"
          />
        </View>
        <Press
          onPress={signOut}
          accessibilityRole="button"
          testID="sign-out"
          style={{ minHeight: 54, paddingHorizontal: 16, justifyContent: 'center' }}>
          <Text style={{ fontSize: 16, color: colors.t1 }}>Sign out</Text>
        </Press>
        <Press
          onPress={() => void deleteAccount()}
          accessibilityRole="button"
          testID="delete-account"
          style={{ minHeight: 54, paddingHorizontal: 16, justifyContent: 'center' }}>
          <Text style={{ fontSize: 16, color: colors.red }}>Delete account and data</Text>
        </Press>
      </View>

      {E2E ? (
        <View style={{ flexDirection: 'row', gap: 16, marginTop: 14, paddingHorizontal: 16 }}>
          {(['add', 'dismiss', 'open'] as const).map((tapped) => (
            <Press key={tapped} onPress={() => answerAlert(tapped)} accessibilityRole="button" testID={`e2e-alert-${tapped}`} style={{ minHeight: layout.minTouch, justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, color: colors.t3 }}>Test: alert {tapped}</Text>
            </Press>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}
