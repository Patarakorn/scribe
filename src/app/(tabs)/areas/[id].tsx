import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { SaveRow } from '@/components/areas/save-row';
import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { useGlassMode } from '@/components/glass';
import { PrimaryButton } from '@/components/primary-button';
import { LargeTitle } from '@/components/text';
import { useFrame } from '@/lib/frame';
import { areaRows, countLabel, coverNote } from '@/lib/library-logic';
import { glass } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const HERO_HEIGHT = 300;
const SIDE = 20;
const NAV_HEIGHT = 106;

/**
 * The bar that fades in once the name has scrolled away. It is drawn with the blur and gradient, not
 * Liquid Glass, because a native glass view cannot be faded.
 */
function NavBar({ title, height, scrollY }: { title: string; height: number; scrollY: SharedValue<number> }) {
  const { colors } = useTheme();
  const mode = useGlassMode();
  const fade = useAnimatedStyle(() => ({ opacity: interpolate(scrollY.get(), [200, 250], [0, 1], 'clamp') }));
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', top: 0, left: 0, right: 0, height, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 20 }, fade]}>
      {mode === 'solid' ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: glass.solid.regular, borderBottomWidth: glass.contrastOutline.width, borderBottomColor: glass.contrastOutline.color }]} />
      ) : (
        <>
          <BlurView tint="dark" intensity={40} style={StyleSheet.absoluteFill} />
          <LinearGradient colors={glass.regular.gradient} style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { boxShadow: `inset 0 -0.5px 0 ${glass.border}` }]} />
        </>
      )}
      <Text numberOfLines={1} style={{ maxWidth: '64%', fontSize: 17, fontWeight: '600', color: colors.t1 }}>
        {title}
      </Text>
    </Animated.View>
  );
}

/** One Area: its cover, emoji and name, and its saves, newest first (PRD 6.4). */
export default function AreaDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const frame = useFrame();
  const { library, libraryReady, waiting, retry } = useCapture();
  const area = library.areas.find((entry) => entry.id === id);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/areas'));
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  // Pulling down stretches the cover instead of showing a gap above it.
  const stretch = useAnimatedStyle(() => {
    const y = scrollY.get();
    return { transform: [{ scale: y < 0 ? 1 - y / HERO_HEIGHT : 1 }] };
  });

  const backButton = (
    <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
      <CircleButton icon="chevLeft" label="Back to Areas" onPress={back} testID="area-back" />
    </View>
  );

  if (!area) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        {libraryReady ? (
          <>
            <Text style={{ fontSize: 17, color: colors.t3 }}>This Area is no longer here.</Text>
            <PrimaryButton label="Back to Areas" tone="quiet" onPress={back} />
          </>
        ) : null}
        {backButton}
      </View>
    );
  }

  const rows = areaRows(library, area.id, waiting);
  const note = coverNote(rows.length);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.FlatList
        data={rows}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyExtractor={(row) => row.item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: frame.bottom(190) }}
        ListHeaderComponent={
          <View style={{ marginBottom: 4 }}>
            {/* The cover is painted from M2 on. */}
            <Animated.View style={[{ height: frame.top(HERO_HEIGHT), backgroundColor: colors.s1, alignItems: 'center', justifyContent: 'center', transformOrigin: 'bottom' }, stretch]}>
              {note ? <Text style={{ fontSize: 14, color: colors.t2 }}>{note}</Text> : null}
            </Animated.View>
            <View style={{ paddingHorizontal: SIDE }}>
              <View style={{ width: 68, height: 68, borderRadius: 34, marginTop: -34, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 34 }}>{area.emoji}</Text>
              </View>
              <LargeTitle style={{ marginTop: 8, marginBottom: 3 }}>{area.name}</LargeTitle>
              <Text style={{ fontSize: 14, color: colors.t3 }}>{countLabel(rows.length)}</Text>
            </View>
          </View>
        }
        renderItem={({ item: row }) => (
          <View style={{ paddingHorizontal: SIDE }}>
            <SaveRow row={row} onRetry={() => retry(row.item)} />
          </View>
        )}
      />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <NavBar title={area.name} height={frame.top(NAV_HEIGHT)} scrollY={scrollY} />
      {backButton}
    </View>
  );
}
