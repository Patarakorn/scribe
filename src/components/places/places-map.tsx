import * as Haptics from 'expo-haptics';
import { AppleMaps } from 'expo-maps';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { bubbleAnnotation, pinAnnotation, usePinPictures } from '@/components/places/pins';
import { PlaceCard } from '@/components/places/place-card';
import { PlacesSheet, type PlacesSheetHandle, type SheetGroup } from '@/components/places/places-sheet';
import { typeIcon } from '@/lib/capture-logic';
import { useFrame } from '@/lib/frame';
import type { ItemRow } from '@/lib/library-logic';
import { focusCamera, type Camera } from '@/lib/map-logic';
import { toggleSavedPlaceReminder, usePlaceReminder } from '@/lib/places';
import { canZoomOut, clusterCamera, clusterPins, nearCamera, placesCamera, saveHeading, spanAt, zoomOutCamera, type At, type PlacePin, type PlacesSheet as SheetModel } from '@/lib/places-logic';
import { useOpenSave } from '@/lib/routes';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** How much of the map the sheet covers at its usual height, and a place's card when one is open. */
const SHEET_COVER = 330;
const CARD_COVER = 330;
/** With no place to look at, the map shows the world. */
const WORLD: Camera = { coordinates: { latitude: 20, longitude: 0 }, zoom: 1 };

type Save = Pick<ItemRow, 'id' | 'title' | 'type'>;

/** A chosen place on a map of many saves: its card names the save, and its reminder is kept without the save's page. */
function SavedPlaceCard({ pin, save, onClose }: { pin: PlacePin; save: Save | undefined; onClose: () => void }) {
  const toast = useToast();
  const openSave = useOpenSave();
  const reminder = usePlaceReminder(pin.item_id, pin.name);
  const remind = () => {
    void toggleSavedPlaceReminder(pin.item_id, pin.name).then((result) => {
      if (!result.ok) toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      else if (result.set) toast.show({ text: result.label === 'Reminder set' ? 'Reminder set' : `Reminder set · ${result.label}` });
    });
  };
  return (
    <PlaceCard
      pin={pin}
      itemType={save?.type ?? ''}
      reminder={reminder}
      onRemind={remind}
      onClose={onClose}
      // The video is on the save's article, under "Original", and plays there from this moment.
      time={{ label: (time) => time, hint: 'Opens the save and plays from here', onPress: (seconds) => openSave(pin.item_id, 'article', seconds) }}
      save={save ? { title: saveHeading(save), icon: typeIcon(save.type), onOpen: () => openSave(pin.item_id) } : undefined}
    />
  );
}

type PlacesMapProps = {
  testID: string;
  /** The list, and with it the pins: a pin's number is its row's. */
  sheet: SheetModel;
  /** The saves the places come from, to name one on a place's card. */
  saves: readonly Save[];
  /** Places are still being looked for. */
  locating: boolean;
  /** How far down the controls at the top reach; the pins are fitted below them. */
  coverTop: number;
  /** Where the zoom-out button sits, from the top. */
  zoomOutTop: number;
  /** The person's own dot is drawn. Only once Scribe may know where they are. */
  showsMe?: boolean;
  /** "Near me" is on: the map is centred here. */
  near?: At | null;
  /** Changes when the list becomes another list. */
  listKey: string;
  /** What VoiceOver says a heading in the list does. */
  groupHint: string;
  /** The controls over the map, and what is said when there is nothing on it. */
  children?: ReactNode;
};

/**
 * A map of places from more than one save (PRD 7.9): an Area's map, and Places. A numbered pin
 * for each place, one bubble with a count where pins would lie on top of each other, the list in
 * a sheet, and a place's card when one is chosen.
 */
export function PlacesMap({ testID, sheet, saves, locating, coverTop, zoomOutTop, showsMe = false, near = null, listKey, groupHint, children }: PlacesMapProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const openSave = useOpenSave();
  const { pins } = sheet;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = pins.find((pin) => pin.id === chosenId) ?? null;
  const map = useRef<ComponentRef<typeof AppleMaps.View>>(null);
  const list = useRef<PlacesSheetHandle>(null);

  const cover = { top: coverTop, bottom: SHEET_COVER };
  const size = { width: screen.width, height: screen.height };
  const fit = placesCamera(pins, size, cover);
  const wanted = near ? nearCamera(near, pins, size, cover) : fit;
  const [start] = useState(wanted ?? WORLD);
  /** Where the map is looking, as it last said. */
  const view = useRef(start);

  // The camera follows what is shown: another filter, "Near me" on or off, or places that were found.
  const showing = `${near ? `${near.lat},${near.lng}` : ''}|${pins
    .map((pin) => pin.id)
    .sort()
    .join(',')}`;
  const shown = useRef(showing);
  useEffect(() => {
    if (showing === shown.current) return;
    shown.current = showing;
    // Not while a place's card is open: the map stays on the place the person is reading about.
    if (wanted && chosenId === null) void map.current?.setCameraPosition(wanted);
  }, [showing, wanted, chosenId]);

  // Which pins become one bubble depends only on how far in the map is, so it is worked out again
  // when that changes and not while the map is only moved.
  const [span, setSpan] = useState(() => spanAt(start.zoom));
  const drawn = clusterPins(pins, { width: size.width, longitudeDelta: span }, chosen?.id ?? null);
  const pictures = usePinPictures(
    pins,
    drawn.clusters.map((cluster) => cluster.count),
  );
  const far = canZoomOut(Math.log2(360 / span), fit);

  const choose = (id: string | null) => {
    setChosenId(id);
    const pin = id ? pins.find((entry) => entry.id === id) : null;
    if (pin) void map.current?.setCameraPosition(focusCamera(pin, view.current.zoom, size, { top: cover.top, bottom: CARD_COVER }));
    // The map keeps its own idea of what is selected; without clearing it, a second tap on the same pin says nothing.
    else map.current?.selectAnnotation(undefined);
  };
  const tick = () => {
    if (process.env.EXPO_OS === 'ios') void Haptics.selectionAsync();
  };
  const tapped = (id: string) => {
    const cluster = drawn.clusters.find((entry) => entry.id === id);
    if (!cluster) return choose(id);
    // A bubble opens: the camera goes in to where its places fit.
    tick();
    setChosenId(null);
    void map.current?.setCameraPosition(clusterCamera(cluster.members, view.current.zoom, size, cover));
    map.current?.selectAnnotation(undefined);
  };
  const zoomOut = () => {
    const next = zoomOutCamera(view.current, fit);
    if (!next) return;
    tick();
    setChosenId(null);
    map.current?.selectAnnotation(undefined);
    void map.current?.setCameraPosition(next);
  };
  const openGroup = (group: SheetGroup) => {
    const found = sheet.groups.find((entry) => entry.key === group.key);
    if (!found) return;
    // A save's heading opens the save. A city's shows the city: the sheet steps down so the map is seen.
    if (found.itemId) return openSave(found.itemId);
    const camera = placesCamera(found.rows, size, cover);
    if (camera) void map.current?.setCameraPosition(camera);
    list.current?.settle();
  };

  // The chosen pin is drawn last, so it lies on top of its neighbours.
  const annotations = [
    ...drawn.clusters.map((cluster) => bubbleAnnotation(cluster, pictures, colors)),
    ...drawn.singles.filter((pin) => pin.id !== chosenId).map((pin) => pinAnnotation(pin, false, pictures, colors)),
    ...(chosen ? [pinAnnotation(chosen, true, pictures, colors)] : []),
  ];

  return (
    <View style={StyleSheet.absoluteFill} testID={testID}>
      {process.env.EXPO_OS === 'ios' ? (
        <AppleMaps.View
          ref={map}
          style={StyleSheet.absoluteFill}
          colorScheme={AppleMaps.MapColorScheme.DARK}
          cameraPosition={start}
          annotations={annotations}
          uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
          properties={{ selectionEnabled: false, isMyLocationEnabled: showsMe }}
          onAnnotationClick={(event) => {
            if (event.id) tapped(event.id);
          }}
          onMapClick={() => choose(null)}
          onCameraMove={(event) => {
            const { latitude, longitude } = event.coordinates;
            if (typeof latitude === 'number' && typeof longitude === 'number') view.current = { coordinates: { latitude, longitude }, zoom: event.zoom };
            const across = event.longitudeDelta;
            // A change too small to move a pin by a point is not worth drawing the map again.
            if (across > 0 && Number.isFinite(across)) setSpan((before) => (Math.abs(Math.log2(across / before)) > 0.02 ? across : before));
          }}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.s1 }]} />
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: 0.85 }]}>
        <EdgeFade edge="top" height={frame.top(110)} />
      </View>
      {far ? (
        <Animated.View
          entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
          exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
          style={{ position: 'absolute', right: 16, top: zoomOutTop }}>
          <CircleButton icon="minus" label="Zoom out" onPress={zoomOut} testID="map-zoom-out" />
        </Animated.View>
      ) : null}
      {children}
      {pins.length + sheet.lost.length > 0 ? (
        <PlacesSheet
          ref={list}
          title={sheet.title}
          groups={sheet.groups}
          lost={sheet.lost}
          locating={locating}
          chosenId={chosenId}
          hidden={chosen !== null}
          onChoose={choose}
          onOpenGroup={openGroup}
          groupHint={groupHint}
          distances={near !== null}
          listKey={listKey}
        />
      ) : null}
      {chosen ? <SavedPlaceCard key={chosen.id} pin={chosen} save={saves.find((save) => save.id === chosen.item_id)} onClose={() => choose(null)} /> : null}
    </View>
  );
}
