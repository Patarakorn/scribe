import { router } from 'expo-router';
import { Text, useWindowDimensions, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Screen, ScreenHeader } from '@/components/screen';
import { Shimmer } from '@/components/shimmer';
import { LargeTitle } from '@/components/text';
import { useFrame } from '@/lib/frame';
import { areaCards, type AreaCard } from '@/lib/library-logic';
import { layout } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const GAP = 14;
const COVER_HEIGHT = 112;

function Card({ card, width }: { card: AreaCard; width: number }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={() => router.push({ pathname: '/areas/[id]', params: { id: card.area.id } })}
      accessibilityRole="button"
      accessibilityLabel={card.area.name}
      accessibilityValue={{ text: card.countLabel }}
      style={{ width, borderRadius: layout.card.radius, borderCurve: 'continuous', backgroundColor: colors.s1, overflow: 'hidden' }}>
      {/* Covers are painted from M2 on. Until then the cover is a plain fill, with a note while the Area is empty. */}
      <View style={{ height: COVER_HEIGHT, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingBottom: 16 }}>
        {card.coverNote ? <Text style={{ fontSize: 12.5, color: colors.t2, textAlign: 'center' }}>{card.coverNote}</Text> : null}
      </View>
      <View style={{ position: 'absolute', left: 12, top: COVER_HEIGHT - 22, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.s1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 22 }}>{card.area.emoji}</Text>
      </View>
      <View style={{ paddingTop: 28, paddingHorizontal: 14, paddingBottom: 14, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: '600', color: colors.t1 }}>
          {card.area.name}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
          {card.countLabel}
        </Text>
      </View>
    </Press>
  );
}

export default function Areas() {
  const { colors } = useTheme();
  const frame = useFrame();
  const window = useWindowDimensions();
  const { library, libraryReady, libraryFailed, reloadLibrary, waiting, openAreaForm } = useCapture();
  const cards = areaCards(library, waiting);
  const width = (window.width - layout.screen.side * 2 - GAP) / 2;
  const empty = libraryReady && cards.length === 0;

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
            <CircleButton icon="map" label="Places on a map" />
            <CircleButton icon="plus" label="New Area" onPress={() => openAreaForm()} testID="new-area" />
          </>
        }
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP, marginTop: 6 }}>
        {libraryReady
          ? cards.map((card) => <Card key={card.area.id} card={card} width={width} />)
          : libraryFailed
            ? null
            : // First load, with nothing kept on this phone yet.
              [0, 1, 2, 3].map((index) => <Shimmer key={index} style={{ width, height: COVER_HEIGHT + 78, borderRadius: layout.card.radius }} />)}
      </View>
    </Screen>
  );
}
