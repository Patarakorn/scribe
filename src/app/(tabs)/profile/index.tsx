import { FILE_KINDS, fileKindLabel, type FileKind } from '@scribe/shared/files';
import { router } from 'expo-router';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { Screen } from '@/components/screen';
import { Switch } from '@/components/switch';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { firstName, initial } from '@/lib/auth-logic';
import { fileCounts } from '@/lib/library-logic';
import { useCounts, useProfile } from '@/lib/profile';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const KIND_ICONS: Record<FileKind, IconName> = { images: 'photo', links: 'link', documents: 'file', recordings: 'wave', chats: 'chat', notes: 'note' };

export default function Profile() {
  const { session, signOut } = useAuth();
  const { colors, userContrast, systemContrast, setUserContrast } = useTheme();
  const userId = session?.user.id;
  const profile = useProfile(userId);
  const counts = useCounts(userId);
  const name = profile.data?.display_name?.trim() || firstName(null, session?.user.email);
  const { library, libraryReady } = useCapture();
  const files = fileCounts(library);

  return (
    <Screen>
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
      </View>
    </Screen>
  );
}
