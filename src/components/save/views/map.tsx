import { localDate } from '@scribe/shared/dates';
import * as Haptics from 'expo-haptics';
import { Image, type ImageRef } from 'expo-image';
import { AppleMaps } from 'expo-maps';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Linking, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeInDown, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { SaveFooter } from '@/components/save/footer';
import { Label, tabular } from '@/components/save/parts';
import { PIN_PICTURES } from '@/components/save/views/pin-pictures';
import { rubberband } from '@/lib/drag-logic';
import { useFrame } from '@/lib/frame';
import { saveKey } from '@/lib/library';
import {
  approximateNote,
  countLabel,
  findInMapsUrl,
  fitCamera,
  focusCamera,
  lostPlaces,
  nearestSnap,
  pinsOf,
  placeMapsUrl,
  placeTimeLabel,
  sheetSnaps,
  type MapPlace,
  type Pin,
} from '@/lib/map-logic';
import { locateItemPlaces } from '@/lib/place-resolver';
import { queryClient } from '@/lib/query';
import { togglePlaceReminder } from '@/lib/save';
import { placeReminder, type SaveDetail } from '@/lib/save-logic';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const today = () => localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
/** The sheet settles like a drawer: quick, with a little give when a flick carried it. */
const SETTLE = { duration: 300, dampingRatio: 0.8 } as const;
/** Room under the sheet for its spring to pass its top height without showing the map below it. */
const SHEET_SLACK = 80;
/** How much of the map a place's card covers, for centring the chosen pin above it. */
const CARD_COVER = 330;
const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });

type Pictures = Record<string, ImageRef>;
const pictureKey = (pin: Pin, chosen: boolean) => `${pin.approximate ? 'hollow' : 'solid'}${chosen ? '-chosen' : ''}-${pin.number}`;

/** The drawn pin pictures the map needs, loaded once each. A pin past the last drawn number has none. */
function usePinPictures(pins: readonly Pin[]): Pictures {
  const [pictures, setPictures] = useState<Pictures>({});
  const wanted = pins.map((pin) => `${pin.approximate ? 'h' : 's'}${pin.number}`).join(',');
  useEffect(() => {
    let alive = true;
    const loading: Promise<[string, ImageRef] | null>[] = [];
    for (const pin of pins) {
      const drawn = PIN_PICTURES[pin.number - 1];
      if (!drawn) continue;
      for (const chosen of [false, true]) {
        const source = pin.approximate ? (chosen ? drawn.hollowChosen : drawn.hollow) : chosen ? drawn.solidChosen : drawn.solid;
        loading.push(
          Image.loadAsync(source)
            .then((picture) => [pictureKey(pin, chosen), picture] as [string, ImageRef])
            .catch(() => null),
        );
      }
    }
    void Promise.all(loading).then((loaded) => {
      if (alive) setPictures(Object.fromEntries(loaded.filter((entry): entry is [string, ImageRef] => entry !== null)));
    });
    return () => {
      alive = false;
    };
    // The pins are compared by what is drawn for them: their numbers and kinds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  return pictures;
}

/** The round number of a place in the list, drawn as its pin is: solid when found, hollow when approximate. */
function PinBadge({ number, approximate }: { number: number; approximate: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: approximate ? colors.bg : colors.accent,
        boxShadow: approximate ? `inset 0 0 0 2.5px ${colors.accent}, 0 4px 10px rgba(0,0,0,0.5)` : `0 0 0 2.5px ${colors.bg}, 0 4px 10px rgba(0,0,0,0.5)`,
      }}>
      <Text style={[tabular, { fontSize: 14, fontWeight: '700', color: approximate ? colors.accent : colors.ink }]}>{number}</Text>
    </View>
  );
}

type SheetProps = {
  itemId: string;
  pins: readonly Pin[];
  lost: readonly MapPlace[];
  /** Places are still being looked for. */
  locating: boolean;
  chosenId: string | null;
  hidden: boolean;
  onChoose: (id: string) => void;
};

/**
 * The Places sheet over the map: it rests at three heights, follows the finger between them, and
 * lists every place. At its full height the list scrolls; lower, a drag moves the sheet.
 */
function PlacesSheet({ itemId, pins, lost, locating, chosenId, hidden, onChoose }: SheetProps) {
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
  const [rest, setRest] = useState(usual);

  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  // Below its full height the list does not scroll, so it goes back to its first place.
  useEffect(() => {
    if (rest !== full) list.current?.scrollTo({ y: 0, animated: false });
  }, [rest, full]);

  const settled = (to: number) => {
    if (to !== rest && process.env.EXPO_OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRest(to);
  };
  const moveTo = (to: number) => {
    height.set(reduceMotion ? to : withSpring(to, { duration: 300, dampingRatio: 1 }));
    settled(to);
  };

  const native = Gesture.Native();
  const pan = Gesture.Pan()
    .maxPointers(1)
    .activeOffsetY([-10, 10])
    .failOffsetX([-16, 16])
    .simultaneousWithExternalGesture(native)
    .onStart(() => {
      from.set(height.get());
      // At full height a drag that starts in a scrolled list belongs to the list.
      listHas.set(height.get() >= full - 1 && listOffset.get() > 1);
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
  const total = pins.length;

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
              accessibilityLabel={`Places, ${countLabel(total)}`}
              accessibilityHint={rest === full ? 'Makes the list smaller' : 'Shows the whole list'}
              testID="places-sheet-header"
              style={{ paddingTop: 8, paddingHorizontal: 20, paddingBottom: 6 }}>
              <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.32)', alignSelf: 'center', marginBottom: 10 }} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <Text style={{ fontSize: 18, fontWeight: '700', letterSpacing: -0.18, color: colors.t1 }}>Places</Text>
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
                {pins.map((pin) => (
                  <Press
                    key={pin.id}
                    onPress={() => onChoose(pin.id)}
                    accessibilityRole="button"
                    accessibilityLabel={[`${pin.number}. ${pin.name}`, pin.neighborhood, pin.approximate ? 'approximate location' : null].filter(Boolean).join(', ')}
                    testID={`place-row-${pin.number}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 12, minHeight: 62, borderRadius: 16, backgroundColor: pin.id === chosenId ? 'rgba(255,255,255,0.1)' : 'transparent' }}>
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
                <View style={{ paddingHorizontal: 12 }}>
                  <SaveFooter itemId={itemId} side={20} />
                </View>
              </ScrollView>
            </GestureDetector>
          </Glass>
        </View>
      </GestureDetector>
    </Animated.View>
  );
}

type CardProps = { detail: SaveDetail; pin: Pin; onClose: () => void; onPlayAt: (seconds: number) => void };

/** One chosen place: what the save says about it, when the video names it, and the ways on from here. */
function PlaceCard({ detail, pin, onClose, onPlayAt }: CardProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const { item } = detail;
  const time = placeTimeLabel(pin.t_seconds, item.type);
  const reminder = placeReminder(detail, pin.name, today());
  const remind = () => {
    void togglePlaceReminder(item.id, pin.name, today()).then((result) => {
      if (!result.ok) toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      else if (result.set) toast.show({ text: result.label === 'Reminder set' ? 'Reminder set' : `Reminder set · ${result.label}` });
    });
  };
  return (
    <Animated.View
      entering={reduceMotion ? undefined : RISE}
      exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
      style={{ position: 'absolute', left: 10, right: 10, bottom: frame.bottom(98) }}>
      <Glass variant="dark" radius={28} style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 14 }} testID="place-card">
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '700', letterSpacing: -0.21, lineHeight: 25.2, color: colors.t1 }} testID="place-card-name">
              {pin.name}
            </Text>
            {pin.neighborhood ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 }}>
                <Icon name="pin" size={13} color={colors.t3} />
                <Text style={{ flex: 1, fontSize: 13, color: colors.t3 }}>{pin.neighborhood}</Text>
              </View>
            ) : null}
          </View>
          <Press onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" testID="place-card-close" style={{ width: 44, height: 44, marginTop: -8, marginRight: -8, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" color={colors.t2} />
          </Press>
        </View>
        {pin.note ? <Text style={{ marginTop: 10, fontSize: 15.5, lineHeight: 22.5, color: colors.t2 }}>{pin.note}</Text> : null}
        {pin.approximate ? <Text style={{ marginTop: 8, fontSize: 13, color: colors.t3 }}>{approximateNote(item.type)}</Text> : null}
        {time && pin.t_seconds !== null ? (
          <Press
            haptic
            onPress={() => onPlayAt(pin.t_seconds ?? 0)}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="button"
            accessibilityLabel={`Play from ${time}`}
            testID="place-card-time"
            style={{ alignSelf: 'flex-start', marginTop: 12, height: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: colors.control, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="play" small color={colors.t1} />
            <Text style={[tabular, { fontSize: 14, fontWeight: '500', color: colors.t1 }]}>{time}</Text>
          </Press>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          <Press
            onPress={() => void Linking.openURL(placeMapsUrl(pin)).catch(() => toast.show({ text: 'Couldn’t open Maps.' }))}
            accessibilityRole="link"
            accessibilityLabel="Open in Maps"
            testID="place-card-maps"
            style={{ flex: 1, height: 46, borderRadius: 23, backgroundColor: colors.t1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.bg }}>Open in Maps</Text>
          </Press>
          <Press
            haptic
            onPress={remind}
            accessibilityRole="button"
            accessibilityLabel={reminder.set ? `Reminder set, ${reminder.label}` : 'Remind me'}
            accessibilityHint={reminder.set ? 'Takes the reminder away' : undefined}
            testID="place-card-remind"
            style={{ flex: 1, height: 46, borderRadius: 23, backgroundColor: colors.control, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Icon name={reminder.set ? 'tick' : 'bell'} small color={colors.t1} />
            <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
              {reminder.label}
            </Text>
          </Press>
        </View>
      </Glass>
    </Animated.View>
  );
}

/**
 * A save's places on a map (PRD 7.6): a numbered pin for each one that could be found, hollow when
 * only its neighbourhood is known, with the list of them in a sheet. Choosing a place shows its card.
 */
export function MapView({ detail, onPlayAt }: { detail: SaveDetail; onPlayAt: (seconds: number) => void }) {
  const { colors } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const { item, places } = detail;
  const pins = useMemo(() => pinsOf(places), [places]);
  const lost = useMemo(() => lostPlaces(places), [places]);
  const pictures = usePinPictures(pins);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = pins.find((pin) => pin.id === chosenId) ?? null;
  const map = useRef<ComponentRef<typeof AppleMaps.View>>(null);
  const zoom = useRef(0);

  // Places that have never been looked for are found now, once, and the save is read again.
  const waiting = places.some((place) => place.geocode_status === 'pending');
  const [locating, setLocating] = useState(waiting);
  const asked = useRef(false);
  useEffect(() => {
    if (!waiting || asked.current) return;
    asked.current = true;
    void locateItemPlaces(item.id)
      .then(() => queryClient.invalidateQueries({ queryKey: saveKey(item.id) }))
      .finally(() => setLocating(false));
  }, [waiting, item.id]);

  const cover = { top: frame.top(116), bottom: 330 };
  const size = { width: screen.width, height: screen.height };
  const fit = fitCamera(pins, size, cover);
  // The map starts on the pins it has. Pins that are found later bring the camera to them.
  const [start] = useState(fit);
  const shown = useRef(pins.length);
  useEffect(() => {
    if (pins.length === shown.current) return;
    shown.current = pins.length;
    if (fit) void map.current?.setCameraPosition(fit);
  }, [pins.length, fit]);

  const choose = (id: string | null) => {
    setChosenId(id);
    const pin = id ? pins.find((entry) => entry.id === id) : null;
    if (pin) void map.current?.setCameraPosition(focusCamera(pin, zoom.current || fit?.zoom || 14, size, { top: cover.top, bottom: CARD_COVER }));
    // The map keeps its own idea of what is selected; without clearing it, a second tap on the same pin says nothing.
    else map.current?.selectAnnotation(undefined);
  };

  const annotations = pins.map((pin) => {
    const picture = pictures[pictureKey(pin, pin.id === chosenId)];
    return {
      id: pin.id,
      coordinates: { latitude: pin.lat, longitude: pin.lng },
      // A pin past the last drawn number is a plain numbered square.
      ...(picture ? { icon: picture } : { text: String(pin.number), textColor: pin.approximate ? colors.accent : colors.ink, backgroundColor: pin.approximate ? colors.bg : colors.accent }),
    };
  });

  return (
    <View style={StyleSheet.absoluteFill} testID="map-view">
      {process.env.EXPO_OS === 'ios' ? (
        <AppleMaps.View
          ref={map}
          style={StyleSheet.absoluteFill}
          colorScheme={AppleMaps.MapColorScheme.DARK}
          cameraPosition={start ?? undefined}
          annotations={annotations}
          uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
          properties={{ selectionEnabled: false }}
          onAnnotationClick={(event) => {
            if (event.id) choose(event.id);
          }}
          onMapClick={() => choose(null)}
          onCameraMove={(event) => {
            zoom.current = event.zoom;
          }}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.s1 }]} />
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: 0.85 }]}>
        <EdgeFade edge="top" height={frame.top(110)} />
      </View>
      <PlacesSheet itemId={item.id} pins={pins} lost={lost} locating={locating} chosenId={chosenId} hidden={chosen !== null} onChoose={choose} />
      {chosen ? <PlaceCard key={chosen.id} detail={detail} pin={chosen} onClose={() => choose(null)} onPlayAt={onPlayAt} /> : null}
    </View>
  );
}
