import * as Haptics from 'expo-haptics';
import { useEffect, useImperativeHandle, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Linking, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { PinBadge } from '@/components/places/pins';
import { Press } from '@/components/press';
import { Label, tabular } from '@/components/save/parts';
import { rubberband } from '@/lib/drag-logic';
import { useFrame } from '@/lib/frame';
import { countLabel, dragIsTheLists, findInMapsUrl, nearestSnap, sheetSnaps, type MapPlace, type Pin } from '@/lib/map-logic';
import { distanceLabel } from '@/lib/places-logic';
import { motion, typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** The sheet settles like a drawer: quick, with a little give when a flick carried it. */
const SETTLE = { duration: 300, dampingRatio: 0.8 } as const;
/** Room under the sheet for its spring to pass its top height without showing the map below it. */
const SHEET_SLACK = 80;
/** About how wide one character of a distance is, to keep a place's name clear of it. */
const DISTANCE_CHARACTER = 8.5;

/** A row of the list: a place's pin, and how far it is when the list is ordered by that. */
export type SheetRow = Pin & { km?: number | null };
/** Rows under one heading: a save's title on an Area's map, a city on Places. No heading on a save's own map. */
export type SheetGroup = { key: string; label: string | null; rows: readonly SheetRow[] };
/** What a screen can ask of the sheet. */
export type PlacesSheetHandle = { /** Back to its usual height, so the map shows. */ settle: () => void };

type SheetProps = {
  /** "Places" on a save's map, "Travel places", "All places", "Nearest first". */
  title: string;
  groups: readonly SheetGroup[];
  lost: readonly MapPlace[];
  /** Places are still being looked for. */
  locating: boolean;
  chosenId: string | null;
  hidden: boolean;
  onChoose: (id: string) => void;
  /** A heading that does something: opens its save, or shows its city on the map. */
  onOpenGroup?: (group: SheetGroup) => void;
  /** What VoiceOver says a heading does. */
  groupHint?: string;
  /** Each row shows how far its place is. */
  distances?: boolean;
  /** Changes when the list becomes another list (a filter, "Near me"): it then starts from its top. */
  listKey?: string;
  /** Under the list: a save's own map ends with the save's footer. */
  footer?: ReactNode;
  ref?: Ref<PlacesSheetHandle>;
};

/**
 * The Places sheet over a map: it rests at three heights, follows the finger between them, and
 * lists every place. At its full height the list scrolls; lower, a drag moves the sheet.
 */
export function PlacesSheet({ title, groups, lost, locating, chosenId, hidden, onChoose, onOpenGroup, groupHint, distances = false, listKey, footer, ref }: SheetProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const snaps = sheetSnaps(screen.height, insets.top);
  const [low, usual, full] = snaps;
  const height = useSharedValue(usual);
  const from = useSharedValue(usual);
  const listOffset = useSharedValue(0);
  const listHas = useSharedValue(false);
  /** Where the finger came down, from the sheet's top, and how tall the header is. */
  const touchY = useSharedValue(0);
  const headerHeight = useSharedValue(58);
  const [rest, setRest] = useState(usual);

  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  // Below its full height the list does not scroll, so it goes back to its first place.
  useEffect(() => {
    if (rest !== full) list.current?.scrollTo({ y: 0, animated: false });
  }, [rest, full]);
  // Another list starts from its top.
  useEffect(() => {
    list.current?.scrollTo({ y: 0, animated: false });
  }, [listKey]);

  const settled = (to: number) => {
    if (to !== rest && process.env.EXPO_OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRest(to);
  };
  const moveTo = (to: number) => {
    height.set(reduceMotion ? to : withSpring(to, { duration: 300, dampingRatio: 1 }));
    settled(to);
  };
  useImperativeHandle(ref, () => ({
    settle: () => {
      if (rest !== usual) moveTo(usual);
    },
  }));

  const native = Gesture.Native();
  const pan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetY([-10, 10])
    .failOffsetX([-16, 16])
    .simultaneousWithExternalGesture(native)
    .onBegin((event) => {
      touchY.set(event.y);
    })
    .onStart(() => {
      from.set(height.get());
      // At full height a drag that starts in a scrolled list belongs to the list; one on the header never does.
      listHas.set(dragIsTheLists({ atFull: height.get() >= full - 1, listOffset: listOffset.get(), touchY: touchY.get(), headerHeight: headerHeight.get() }));
    })
    .onUpdate((event) => {
      if (listHas.get()) return;
      const wanted = from.get() - event.translationY;
      // Past either end the sheet gives a little and no more.
      const held = wanted > full ? full + rubberband(wanted - full, 300) : wanted < low ? low + rubberband(wanted - low, 300) : wanted;
      if (!reduceMotion) height.set(held);
    })
    .onEnd((event) => {
      if (listHas.get()) return;
      const reached = Math.max(low, Math.min(full, from.get() - event.translationY));
      const to = nearestSnap(snaps, reached, -event.velocityY);
      height.set(reduceMotion ? to : withSpring(to, { ...SETTLE, velocity: -event.velocityY }));
      scheduleOnRN(settled, to);
    });

  // Moved by its place, not by a transform: iOS draws the tab bar's dimming inside the list, in the
  // list's own space, and knows nothing of a transform, so a shifted list kept the dimmed band where it was.
  const shape = useAnimatedStyle(() => ({ bottom: -SHEET_SLACK - (full - height.get()) }));
  const open = (url: string) => void Linking.openURL(url).catch(() => toast.show({ text: 'Couldn’t open Maps.' }));
  // The count is of what the map shows, as on the board; what could not be found is listed under its own heading.
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);

  const row = (pin: SheetRow) => {
    const far = distances ? distanceLabel(pin.km) : '';
    const place = (
      <Press
        key={pin.id}
        onPress={() => onChoose(pin.id)}
        accessibilityRole="button"
        accessibilityLabel={[`${pin.number}. ${pin.name}`, pin.neighborhood, pin.approximate ? 'approximate location' : null].filter(Boolean).join(', ')}
        testID={`place-row-${pin.number}`}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 8,
          paddingLeft: 12,
          // The distance is drawn over the row's right end, so the words stop short of it.
          paddingRight: far ? 24 + Math.ceil(far.length * DISTANCE_CHARACTER) : 12,
          minHeight: 62,
          borderRadius: 16,
          backgroundColor: pin.id === chosenId ? 'rgba(255,255,255,0.1)' : 'transparent',
        }}>
        <PinBadge number={pin.number} approximate={pin.approximate} />
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
            {pin.name}
          </Text>
          {pin.neighborhood ? (
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
              {pin.neighborhood}
            </Text>
          ) : null}
          {pin.note ? (
            <Text numberOfLines={1} style={{ fontSize: 13.5, color: colors.t2 }}>
              {pin.note}
            </Text>
          ) : null}
        </View>
      </Press>
    );
    if (!far) return place;
    // Beside the button, not inside it: a button is read as one thing, and the distance is read by itself.
    return (
      <View key={pin.id}>
        {place}
        <View pointerEvents="none" style={{ position: 'absolute', right: 12, top: 0, bottom: 0, justifyContent: 'center' }}>
          <Text style={[tabular, { fontSize: 14, fontWeight: '600', color: colors.t2 }]} testID={`place-distance-${pin.number}`}>
            {far}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={[{ position: 'absolute', left: 0, right: 0, bottom: -SHEET_SLACK, height: full + SHEET_SLACK, opacity: hidden ? 0 : 1, transitionProperty: 'opacity', transitionDuration: reduceMotion ? 0 : motion.fade.duration }, shape]}>
      <GestureDetector gesture={pan}>
        <View style={{ flex: 1 }}>
          <Glass variant="dark" radius={28} style={{ flex: 1, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }} testID="places-sheet">
            <Press
              onPress={() => moveTo(rest === full ? usual : full)}
              flashRadius={28}
              accessibilityRole="button"
              accessibilityLabel={`${title}, ${countLabel(total)}`}
              accessibilityHint={rest === full ? 'Makes the list smaller' : 'Shows the whole list'}
              testID="places-sheet-header"
              onLayout={(event) => headerHeight.set(event.nativeEvent.layout.height)}
              style={{ paddingTop: 8, paddingHorizontal: 20, paddingBottom: 6 }}>
              <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.32)', alignSelf: 'center', marginBottom: 10 }} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 18, fontWeight: '700', letterSpacing: -0.18, color: colors.t1 }}>
                  {title}
                </Text>
                <Text style={{ fontSize: 13, color: colors.t3 }} testID="places-count">
                  {countLabel(total)}
                </Text>
              </View>
            </Press>
            <GestureDetector gesture={native}>
              <ScrollView
                ref={list}
                scrollEnabled={rest === full}
                bounces={false}
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={(event) => listOffset.set(event.nativeEvent.contentOffset.y)}
                contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: frame.bottom(120) + SHEET_SLACK }}>
                {groups.map((group) => (
                  <View key={group.key}>
                    {group.label === null ? null : onOpenGroup ? (
                      <Press
                        onPress={() => onOpenGroup(group)}
                        accessibilityRole="button"
                        accessibilityLabel={group.label}
                        accessibilityHint={groupHint}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 14, paddingHorizontal: 12, paddingBottom: 4, minHeight: 44 }}>
                        <Text numberOfLines={1} style={[typography.label, { flex: 1, minWidth: 0, color: colors.t3 }]}>
                          {group.label}
                        </Text>
                        <Icon name="chevRight" small color={colors.t3} />
                      </Press>
                    ) : (
                      <Label numberOfLines={1} style={{ marginTop: 18, marginHorizontal: 12, marginBottom: 6 }}>
                        {group.label}
                      </Label>
                    )}
                    {group.rows.map(row)}
                  </View>
                ))}
                {lost.length > 0 ? (
                  <>
                    <Label style={{ marginTop: 18, marginHorizontal: 12, marginBottom: 6 }}>{locating ? 'Finding on the map…' : 'Not on the map yet'}</Label>
                    {lost.map((place) => (
                      <View key={place.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingLeft: 12, paddingRight: 6, minHeight: 62 }} testID={`place-lost-${place.ord}`}>
                        <View style={{ width: 30, height: 30, borderRadius: 15, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.t3 }} />
                        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
                            {place.name}
                          </Text>
                          {place.note || place.neighborhood ? (
                            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
                              {place.note ?? place.neighborhood}
                            </Text>
                          ) : null}
                        </View>
                        {locating ? null : (
                          <Press
                            onPress={() => open(findInMapsUrl(place))}
                            hitSlop={{ top: 5, bottom: 5 }}
                            accessibilityRole="link"
                            accessibilityLabel={`Find ${place.name} in Maps`}
                            style={{ height: 34, paddingHorizontal: 12, borderRadius: 17, backgroundColor: colors.control, justifyContent: 'center' }}>
                            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.t1 }}>Find in Maps</Text>
                          </Press>
                        )}
                      </View>
                    ))}
                  </>
                ) : null}
                {footer}
              </ScrollView>
            </GestureDetector>
          </Glass>
        </View>
      </GestureDetector>
    </Animated.View>
  );
}
