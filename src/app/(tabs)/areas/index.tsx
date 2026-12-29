import { router } from 'expo-router';
import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { AreaCard, COVER_HEIGHT } from '@/components/areas/area-card';
import { AreaMenu } from '@/components/areas/area-menu';
import { CircleButton } from '@/components/circle-button';
import { Portal } from '@/components/portal';
import { PrimaryButton } from '@/components/primary-button';
import { Screen, ScreenHeader } from '@/components/screen';
import { Shimmer } from '@/components/shimmer';
import { LargeTitle } from '@/components/text';
import { useFrame } from '@/lib/frame';
import { areaCards } from '@/lib/library-logic';
import { layout } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const GAP = 14;

/** The Areas tab (PRD 6.3): a grid of Areas, each with its cover. A long press opens an Area's menu. */
export default function Areas() {
  const { colors } = useTheme();
  const frame = useFrame();
  const window = useWindowDimensions();
  const { library, libraryReady, libraryFailed, reloadLibrary, waiting, openAreaForm } = useCapture();
  const [menu, setMenu] = useState<{ areaId: string; anchor: { x: number; y: number } } | null>(null);
  const cards = areaCards(library, waiting);
  const width = (window.width - layout.screen.side * 2 - GAP) / 2;
  const empty = libraryReady && cards.length === 0;
  const menuCard = menu ? cards.find((card) => card.area.id === menu.areaId) : undefined;

  const centred = { position: 'absolute' as const, left: 0, right: 0, top: frame.top(300), alignItems: 'center' as const, gap: 18 };

  return (
    <Screen
      overlay={
        libraryFailed ? (
          <View pointerEvents="box-none" style={centred}>
            <Text style={{ fontSize: 17, color: colors.t3 }}>Couldn’t load your Areas.</Text>
            <PrimaryButton label="Try again" tone="quiet" onPress={reloadLibrary} />
          </View>
        ) : empty ? (
          <View pointerEvents="box-none" style={centred}>
            <Text style={{ fontSize: 17, color: colors.t3 }}>Areas appear as you save.</Text>
            <PrimaryButton label="New Area" tone="quiet" icon="plus" onPress={() => openAreaForm()} testID="new-area-empty" />
          </View>
        ) : null
      }>
      <ScreenHeader
        title={<LargeTitle>Areas</LargeTitle>}
        actions={
          <>
            <CircleButton icon="map" label="Places on a map" onPress={() => router.push('/areas/places')} testID="places-button" />
            <CircleButton icon="plus" label="New Area" onPress={() => openAreaForm()} testID="new-area" />
          </>
        }
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP, marginTop: 6 }}>
        {libraryReady
          ? cards.map((card) => (
              <AreaCard
                key={card.area.id}
                card={card}
                width={width}
                onOpen={() => router.push({ pathname: '/areas/[id]', params: { id: card.area.id } })}
                onMenu={(anchor) => setMenu({ areaId: card.area.id, anchor })}
              />
            ))
          : libraryFailed
            ? null
            : // First load, with nothing kept on this phone yet.
              [0, 1, 2, 3].map((index) => <Shimmer key={index} style={{ width, height: COVER_HEIGHT + 78, borderRadius: layout.card.radius }} />)}
      </View>
      {menu && menuCard ? (
        <Portal>
          <AreaMenu key={menu.areaId} area={menuCard.area} anchor={menu.anchor} onClose={() => setMenu(null)} />
        </Portal>
      ) : null}
    </Screen>
  );
}
