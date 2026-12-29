import { AREA_FILTERS, areaFilterLabel, type AreaFilter } from '@scribe/shared/files';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { interpolate, LinearTransition, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { Gallery, GalleryPreview } from '@/components/areas/gallery';
import { SaveRow } from '@/components/areas/save-row';
import { Chip } from '@/components/chip';
import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Glass, useGlassMode } from '@/components/glass';
import { Icon } from '@/components/icon';
import { AreaMap } from '@/components/places/area-map';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { useDeleteSave } from '@/components/save/actions';
import { focusPosition, Picture } from '@/components/save/parts';
import { Segmented, type Segment } from '@/components/segmented';
import { Shimmer } from '@/components/shimmer';
import { closeOpenRow, rowPress, SwipeRow } from '@/components/swipe-row';
import { LargeTitle } from '@/components/text';
import { chipsFor } from '@/lib/ask-logic';
import { useFrame } from '@/lib/frame';
import { areaCards, areaHasPlaces, areaRows, filterRows, galleryRows, itemAreaIds, type ItemRow } from '@/lib/library-logic';
import { rowHint } from '@/lib/relations-logic';
import { useGoToAsk } from '@/lib/routes';
import { glass } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const HERO_HEIGHT = 300;
const SIDE = 20;
const NAV_HEIGHT = 106;
type Showing = 'list' | 'gallery' | 'map';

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

/** One Area (PRD 6.4): its cover, emoji and name, then its saves as a list with filters, as a gallery of pictures, or as their places on a map. */
export default function AreaDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { library, libraryReady, waiting, retry } = useCapture();
  const deleteSave = useDeleteSave();
  const [showing, setShowing] = useState<Showing>('list');
  const [filter, setFilter] = useState<AreaFilter>('all');
  const [preview, setPreview] = useState<string | null>(null);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const area = library.areas.find((entry) => entry.id === id);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/areas'));
  const ask = useAsk();
  const goToAsk = useGoToAsk();
  const liquidPill = useGlassMode() === 'liquid';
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

  const card = areaCards(library, waiting).find((entry) => entry.area.id === area.id);
  const rows = areaRows(library, area.id, waiting);
  const listed = filterRows(rows, filter);
  const pictures = galleryRows(rows);
  // The Map is offered when a save in the Area holds places (PRD 7.9).
  const hasPlaces = areaHasPlaces(library, area.id);
  const segments: Segment<Showing>[] = [
    { key: 'list', label: 'List', icon: 'list' },
    { key: 'gallery', label: 'Gallery', icon: 'grid' },
    ...(hasPlaces ? [{ key: 'map' as const, label: 'Map', icon: 'map' as const }] : []),
  ];
  // If the Area's last save with places goes while its map is open, the Area is shown as a list again.
  const view: Showing = showing === 'map' && !hasPlaces ? 'list' : showing;
  // The map takes the whole screen, with the back button and this switch over it.
  if (view === 'map') return <AreaMap area={area} segments={segments} showing={view} onShow={setShowing} onBack={back} />;
  const open = (item: ItemRow) => router.push({ pathname: '/areas/item/[id]', params: { id: item.id } });
  const previewed = preview ? library.items.find((item) => item.id === preview) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.FlatList
        data={view === 'list' ? listed : []}
        onScroll={onScroll}
        onScrollBeginDrag={closeOpenRow}
        scrollEventThrottle={16}
        keyExtractor={(row) => row.item.id}
        showsVerticalScrollIndicator={false}
        itemLayoutAnimation={reduceMotion ? undefined : LinearTransition.duration(280)}
        contentContainerStyle={{ paddingBottom: frame.bottom(190) }}
        ListHeaderComponent={
          <View style={{ marginBottom: 4 }}>
            <Animated.View style={[{ height: frame.top(HERO_HEIGHT), backgroundColor: colors.s1, alignItems: 'center', justifyContent: 'center', transformOrigin: 'bottom' }, stretch]}>
              {area.cover_path ? (
                <>
                  <Picture bucket="covers" path={area.cover_path} position={focusPosition(area.cover_focus)} style={StyleSheet.absoluteFill} />
                  {card?.painting ? <Shimmer style={[StyleSheet.absoluteFill, { opacity: 0.9 }]} /> : null}
                </>
              ) : card?.coverNote ? (
                <Text style={{ fontSize: 14, color: colors.t2 }}>{card.coverNote}</Text>
              ) : null}
            </Animated.View>
            <View style={{ paddingHorizontal: SIDE }}>
              <View style={{ width: 68, height: 68, borderRadius: 34, marginTop: -34, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 34 }}>{area.emoji}</Text>
              </View>
              <LargeTitle style={{ marginTop: 8, marginBottom: 3 }}>{area.name}</LargeTitle>
              <Text style={{ fontSize: 14, color: colors.t3 }}>{card?.countLabel}</Text>
            </View>
            <View style={{ marginTop: 16, marginHorizontal: SIDE }}>
              <Segmented segments={segments} value={view} onChange={setShowing} />
            </View>
            {view === 'list' ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 14, paddingHorizontal: SIDE, paddingBottom: 6 }}>
                {AREA_FILTERS.map((entry) => (
                  <Chip key={entry} label={areaFilterLabel(entry)} on={entry === filter} onPress={() => setFilter(entry)} testID={`filter-${entry}`} />
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          view === 'list' && libraryReady ? (
            <Text style={{ fontSize: 14.5, color: colors.t3, textAlign: 'center', paddingVertical: 30 }}>Nothing of this type here yet.</Text>
          ) : undefined
        }
        ListFooterComponent={view === 'gallery' ? <Gallery rows={pictures} onOpen={open} onPreview={(item) => setPreview(item.id)} /> : undefined}
        renderItem={({ item: row }) => (
          <SwipeRow label="Delete" enabled={row.kind === 'ready'} onAction={() => deleteSave(row.item.id)} testID={`swipe-${row.item.id}`}>
            <View style={{ paddingHorizontal: SIDE }}>
              <SaveRow
                row={row}
                onRetry={() => retry(row.item)}
                onOpen={row.kind === 'ready' ? rowPress(() => open(row.item)) : undefined}
                hint={row.kind === 'ready' ? rowHint(library, row.item.id, zone) : null}
              />
            </View>
          </SwipeRow>
        )}
      />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <NavBar title={area.name} height={frame.top(NAV_HEIGHT)} scrollY={scrollY} />
      {backButton}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: frame.bottom(97), alignItems: 'center' }}>
        <Press
          onPress={() => {
            ask.store.askAbout(chipsFor({ area }));
            goToAsk();
          }}
          flashRadius={22}
          ownFeedback={liquidPill}
          accessibilityRole="button"
          accessibilityLabel={`Ask about ${area.name}`}
          testID="ask-about-area">
          <Glass radius={22} interactive style={{ height: 44, paddingLeft: 14, paddingRight: 18, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="search" size={18} color={colors.t1} />
            <Text style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>Ask about {area.name}</Text>
          </Glass>
        </Press>
      </View>
      {previewed ? (
        <Portal>
          <GalleryPreview
            item={previewed}
            areas={library.areas.filter((entry) => itemAreaIds(library, previewed.id).includes(entry.id))}
            onClose={() => setPreview(null)}
            onOpen={() => {
              setPreview(null);
              open(previewed);
            }}
          />
        </Portal>
      ) : null}
    </View>
  );
}
