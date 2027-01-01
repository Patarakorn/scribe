import { FILE_KINDS, fileKindLabel, type FileKind } from '@scribe/shared/files';
import { languageLabel } from '@scribe/shared/language';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActionSheetIOS, Linking, Text, TextInput, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { LanguageSheet } from '@/components/profile/language-sheet';
import { Facts, Goals } from '@/components/profile/memory-sections';
import { Portal } from '@/components/portal';
import { Screen } from '@/components/screen';
import { Switch } from '@/components/switch';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { BACK_TAP } from '@/lib/back-tap-guide';
import { alertPermission, answerSuggestionForTest, sendSampleAlert } from '@/lib/alerts';
import { cleanName, firstName, initial, NAME_MAX } from '@/lib/auth-logic';
import { E2E } from '@/lib/env';
import { fileCounts } from '@/lib/library-logic';
import { applyKeepAudio, removeAvatar, saveName, uploadAvatar, useCounts, useProfile, useSetSettings, type ProfileSettings } from '@/lib/profile';
import { languageSetting } from '@/lib/profile-logic';
import { useSignedUrl } from '@/lib/signed-url';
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
  const picture = useSignedUrl('derived', profile.data?.avatar_path);
  // The name being typed, or null while it is only shown.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const language = languageSetting(settings);

  /** `typed` is what the field holds as editing ends: the state can be a keystroke behind it. */
  const finishName = (typed: string) => {
    setNameDraft(null);
    if (!userId) return;
    const next = cleanName(typed);
    // An emptied field goes back to the name made from the email address.
    if (next === (profile.data?.display_name?.trim() || null) || (next === name && !profile.data?.display_name)) return;
    void saveName(userId, next).then((ok) => !ok && toast.show({ text: 'Couldn’t save your name. Try again.' }));
  };
  const choosePicture = async () => {
    if (!userId) return;
    try {
      // iOS shows its own square crop after the pick.
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 1 });
      if (picked.canceled || !picked.assets[0]) return;
      if (!(await uploadAvatar(userId, picked.assets[0].uri))) toast.show({ text: 'Couldn’t use that picture. Try again.' });
    } catch {
      toast.show({ text: 'Couldn’t open Photos. Try again.' });
    }
  };
  const onPicture = () => {
    if (!profile.data?.avatar_path) return void choosePicture();
    ActionSheetIOS.showActionSheetWithOptions({ options: ['Choose a photo', 'Remove photo', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2, userInterfaceStyle: 'dark' }, (index) => {
      if (index === 0) void choosePicture();
      if (index === 1 && userId) void removeAvatar(userId).then((ok) => !ok && toast.show({ text: 'Couldn’t remove the picture. Try again.' }));
    });
  };
  /** Recordings already made follow the switch, so what it says is true of all of them. */
  const setKeepAudio = (keep: boolean) => {
    setSettings({ keep_audio: keep });
    void applyKeepAudio(keep).then((ok) => {
      if (!ok) return toast.show({ text: 'Couldn’t change your recordings. Try again.' });
      if (!keep) toast.show({ text: 'Audio now goes after 7 days', sub: 'Counted from today for recordings you have' });
    });
  };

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
        <Press
          onPress={onPicture}
          accessibilityRole="button"
          accessibilityLabel={profile.data?.avatar_path ? 'Your picture' : 'Add your picture'}
          accessibilityHint="Chooses a photo for your profile"
          testID="profile-picture"
          style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {picture ? (
            <Image source={picture} contentFit="cover" transition={150} accessibilityIgnoresInvertColors style={{ width: 60, height: 60 }} />
          ) : (
            <Text style={{ fontSize: 24, fontWeight: '600', color: colors.t1 }}>{profile.isPending || profile.data?.avatar_path ? '' : initial(name)}</Text>
          )}
        </Press>
        <View style={{ flex: 1, minWidth: 0 }}>
          {nameDraft === null ? (
            // The name is changed where it is read: a tap turns it into a field.
            <Press onPress={() => setNameDraft(name)} disabled={profile.isPending} accessibilityRole="button" accessibilityLabel={name} accessibilityHint="Changes your name" testID="profile-name" style={{ alignSelf: 'flex-start', minHeight: 28, justifyContent: 'center' }}>
              <Text numberOfLines={1} style={{ fontSize: 20, fontWeight: '600', color: colors.t1 }}>
                {profile.isPending ? ' ' : name}
              </Text>
            </Press>
          ) : (
            <TextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              onEndEditing={(event) => finishName(event.nativeEvent.text)}
              autoFocus
              maxLength={NAME_MAX}
              autoCapitalize="words"
              autoCorrect={false}
              returnKeyType="done"
              keyboardAppearance="dark"
              selectionColor={colors.accent}
              placeholder="Your name"
              placeholderTextColor={colors.t3}
              accessibilityLabel="Your name"
              testID="profile-name-input"
              style={{ minHeight: 28, padding: 0, fontSize: 20, fontWeight: '600', color: colors.t1 }}
            />
          )}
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

      {/* A recording's audio is kept with its transcript unless this is turned off (M10). */}
      <SectionTitle>Recordings</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 54, paddingLeft: 16, paddingRight: 14 }}>
          <Text style={{ flex: 1, fontSize: 16, lineHeight: 20, color: colors.t1 }}>Keep original audio</Text>
          <Switch label="Keep original audio" value={settings?.keep_audio !== false} onChange={setKeepAudio} testID="keep-audio" />
        </View>
      </View>
      <Caption style={{ fontSize: 13, lineHeight: 17, paddingHorizontal: 16, paddingTop: 8 }}>
        {settings?.keep_audio === false ? 'Audio is deleted 7 days after a recording ends. The transcript is always kept.' : 'You can play a recording back and transcribe it again at any time.'}
      </Caption>

      {/* M17: one language for everything Scribe writes, chosen here. */}
      <SectionTitle>Writing</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        <Press
          onPress={() => setChoosingLanguage(true)}
          accessibilityRole="button"
          accessibilityLabel={`Language, ${languageLabel(language)}`}
          testID="profile-language"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingLeft: 16, paddingRight: 12 }}>
          <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>Language</Text>
          <Text style={{ fontSize: 15, color: colors.t3 }}>{languageLabel(language)}</Text>
          <Icon name="chevRight" size={18} color={colors.t3} />
        </Press>
      </View>
      <Caption style={{ fontSize: 13, lineHeight: 17, paddingHorizontal: 16, paddingTop: 8 }}>The language Scribe writes titles, summaries, reminders and answers in.</Caption>

      {/* M18: the Shortcut that starts a voice note from a double tap on the back of the phone. */}
      <SectionTitle>Shortcuts</SectionTitle>
      <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
        <Press
          onPress={() => router.push('/profile/back-tap')}
          accessibilityRole="button"
          accessibilityLabel={BACK_TAP.row}
          accessibilityHint="Shows how to start a voice note from the back of your iPhone"
          testID="profile-back-tap"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingLeft: 16, paddingRight: 12 }}>
          <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>{BACK_TAP.row}</Text>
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
      <Portal>
        <LanguageSheet
          open={choosingLanguage}
          value={language}
          onPick={(code) => {
            setChoosingLanguage(false);
            if (code !== language) setSettings({ language: code });
          }}
          onClose={() => setChoosingLanguage(false)}
        />
      </Portal>
    </Screen>
  );
}
