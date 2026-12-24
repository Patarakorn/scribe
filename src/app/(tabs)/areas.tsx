import { Text, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { PrimaryButton } from '@/components/primary-button';
import { Screen, ScreenHeader } from '@/components/screen';
import { LargeTitle } from '@/components/text';
import { useFrame } from '@/lib/frame';
import { useTheme } from '@/providers/theme';

export default function Areas() {
  const { colors } = useTheme();
  const frame = useFrame();
  return (
    <Screen
      overlay={
        // Empty state from the board. Areas themselves arrive in M2; until then this is the whole screen.
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: frame.top(300), alignItems: 'center', gap: 18 }}>
          <Text style={{ fontSize: 17, color: colors.t3 }}>Areas appear as you save.</Text>
          <PrimaryButton label="New Area" tone="quiet" icon="plus" inert testID="new-area-empty" />
        </View>
      }>
      <ScreenHeader
        title={<LargeTitle>Areas</LargeTitle>}
        actions={
          <>
            <CircleButton icon="map" label="Places on a map" />
            <CircleButton icon="plus" label="New Area" />
          </>
        }
      />
    </Screen>
  );
}
