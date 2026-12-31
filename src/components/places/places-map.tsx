import { AppleMaps } from 'expo-maps';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { mapPins, selectPin, usePinPictures } from '@/components/places/pins';
import { PlaceCard } from '@/components/places/place-card';
import { usePlaceEditor } from '@/components/places/place-edit';
import { PlacesSheet, type PlacesSheetHandle, type SheetGroup } from '@/components/places/places-sheet';
import { typeIcon } from '@/lib/capture-logic';
import { useFrame } from '@/lib/frame';
import { haptic } from '@/lib/haptics';
import type { AreaRow, ItemRow } from '@/lib/library-logic';
import { focusCamera, type Camera } from '@/lib/map-logic';
import { FADE_IN, FADE_OUT } from '@/lib/motion';
import { NO_AREA_EMOJI, onChosenBalloon, pinEmojis, tappedPin } from '@/lib/pin-logic';
import { toggleSavedPlaceReminder, usePlaceReminder } from '@/lib/places';
import { canZoomOut, clusterCamera, clusterPins, nearCamera, placesCamera, saveHeading, spanAt, zoomOutCamera, type At, type PlacePin, type PlacesSheet as SheetModel } from '@/lib/places-logic';
import { useOpenSave } from '@/lib/routes';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** How much of the map the sheet covers at its usual height, and a place's card when one is open. */
const SHEET_COVER = 330;
const CARD_COVER = 330;
/** With no place to look at, the map shows the world. */
const WORLD: Camera = { coordinates: { latitude: 20, longitude: 0 }, zoom: 1 };
/** How long after choosing a place the map is asked again to draw it chosen (see the effect below). */
const RESELECT_MS = 150;

type Save = Pick<ItemRow, 'id' | 'title' | 'type'>;

/**
 * A chosen place on a map of many saves: its card names every save it came from (the one it is
 * listed under first), and its reminder is kept on that save without the save's page.
 */
function SavedPlaceCard({ pin, saves, onClose, onMore }: { pin: PlacePin; saves: readonly Save[]; onClose: () => void; onMore: () => void }) {
  const toast = useToast();
  const openSave = useOpenSave();
  const reminder = usePlaceReminder(pin.item_id, pin.name);
  const from = [pin.item_id, ...pin.item_ids.filter((id) => id !== pin.item_id)].flatMap((id) => saves.find((save) => save.id === id) ?? []);
  const listed = from.find((save) => save.id === pin.item_id);
  const remind = () => {
    void toggleSavedPlaceReminder(pin.item_id, pin.name).then((result) => {
      if (!result.ok) toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      else if (result.set) toast.show({ text: result.label === 'Reminder set' ? 'Reminder set' : `Reminder set · ${result.label}` });
    });
  };
  return (
    <PlaceCard
      pin={pin}
      itemType={listed?.type ?? ''}
      reminder={reminder}
      onRemind={remind}
      onClose={onClose}
      onMore={onMore}
      // The video is on the save's article, under "Original", and plays there from this moment.
      time={{ label: (time) => time, hint: 'Opens the save and plays from here', onPress: (seconds) => openSave(pin.item_id, 'article', seconds) }}
      saves={from.map((save) => ({ title: saveHeading(save), icon: typeIcon(save.type), itemId: save.id }))}
    />
  );
}

type PlacesMapProps = {
  testID: string;
  /** The list, and with it the pins: a pin's number is its row's. */
  sheet: SheetModel;
  /** The saves the places come from, to name them on a place's card. */
  saves: readonly Save[];
  /** The Areas and which saves are in them: a place's pin carries its Area's emoji. */
  areas: readonly Pick<AreaRow, 'id' | 'emoji' | 'sort' | 'created_at'>[];
  links: readonly { item_id: string; area_id: string }[];
  /** On one Area's map, the Area: a place in it carries its emoji whatever other Areas it is in. */
  areaId?: string | null;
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
 * A map of places from more than one save (PRD 7.9): an Area's map, and Places. One pin with its
 * Area's emoji for each real place (M11), one bubble with a count where pins would lie on top of
 * each other, the list in a sheet, and a place's card when one is chosen.
 */
export function PlacesMap({ testID, sheet, saves, areas, links, areaId = null, locating, coverTop, zoomOutTop, showsMe = false, near = null, listKey, groupHint, children }: PlacesMapProps) {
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
  const pictures = usePinPictures(drawn.clusters.map((cluster) => cluster.count));
  const emojis = pinEmojis(pins, links, areas, areaId);
  const emojiOf = (id: string) => emojis.get(id) ?? NO_AREA_EMOJI;

  // The map is told which place is chosen after it has been drawn alone: a place chosen from the
  // list may have been inside a bubble until now. A pin that was moved is chosen again where it is.
  const chosenSpot = chosen ? `${chosen.lat},${chosen.lng}` : null;
  useEffect(() => {
    const id = chosenSpot === null ? null : chosenId;
    selectPin(map.current, id);
    if (id === null) return;
    // Seen on the Mac (M11 V2): a place chosen from the list while it was inside a bubble reaches
    // the map as a marker in this same update, after the request above, and stayed small. So the
    // map is asked again once the marker is there. A second request for the same marker is harmless.
    const again = setTimeout(() => selectPin(map.current, id), RESELECT_MS);
    return () => clearTimeout(again);
  }, [chosenId, chosenSpot]);
  const far = canZoomOut(Math.log2(360 / span), fit);

  const choose = (id: string | null) => {
    setChosenId(id);
    const pin = id ? pins.find((entry) => entry.id === id) : null;
    if (pin) void map.current?.setCameraPosition(focusCamera(pin, view.current.zoom, size, { top: cover.top, bottom: CARD_COVER }));
    // The map keeps its own idea of what is selected; without clearing it, a second tap on the same pin says nothing.
    else selectPin(map.current, null);
  };
  const editor = usePlaceEditor({
    // A removed place's card closes with it.
    onRemoved: (place) => {
      if (place.id === chosenId) choose(null);
    },
    // A moved pin is followed, so the card stays over the place it is about.
    onMoved: (place, at) => {
      if (place.id === chosenId) void map.current?.setCameraPosition(focusCamera(at, view.current.zoom, size, { top: cover.top, bottom: CARD_COVER }));
    },
  });
  const tick = () => haptic('picked');
  const tapped = (id: string) => {
    const cluster = drawn.clusters.find((entry) => entry.id === id);
    if (!cluster) return choose(id);
    // A bubble opens: the camera goes in to where its places fit.
    tick();
    setChosenId(null);
    void map.current?.setCameraPosition(clusterCamera(cluster.members, view.current.zoom, size, cover));
    selectPin(map.current, null);
  };
  const zoomOut = () => {
    const next = zoomOutCamera(view.current, fit);
    if (!next) return;
    tick();
    setChosenId(null);
    selectPin(map.current, null);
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

  const lostPlace = (id: string) => sheet.lost.find((place) => place.id === id);

  return (
    <View style={StyleSheet.absoluteFill} testID={testID}>
      {process.env.EXPO_OS === 'ios' ? (
        <AppleMaps.View
          ref={map}
          style={StyleSheet.absoluteFill}
          colorScheme={AppleMaps.MapColorScheme.DARK}
          cameraPosition={start}
          {...mapPins({ singles: drawn.singles, clusters: drawn.clusters, chosenId, emojiOf, pictures, colors })}
          uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
          properties={{ selectionEnabled: false, isMyLocationEnabled: showsMe }}
          // A place that stands alone is a marker, a bubble an annotation. The map also reports a
          // marker it was told to select, which is not a tap, and names the first marker at that
          // spot, which may be another place (`tappedPin`).
          onMarkerClick={(event) => {
            const id = tappedPin(event, chosen);
            if (id) tapped(id);
          }}
          onAnnotationClick={(event) => {
            if (event.id) tapped(event.id);
          }}
          // A tap on the chosen place's balloon, above its small marker, is reported as a tap on the map.
          onMapClick={(event) => {
            if (!onChosenBalloon(event.coordinates, chosen, { longitudeDelta: span, width: size.width })) choose(null);
          }}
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
          entering={reduceMotion ? undefined : FADE_IN}
          exiting={reduceMotion ? undefined : FADE_OUT}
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
          emojiOf={emojiOf}
          onRemove={(row) => {
            const pin = pins.find((entry) => entry.id === row.id);
            if (pin) editor.remove(pin);
          }}
          onEditLost={(place) => {
            const lost = lostPlace(place.id);
            if (lost) editor.edit(lost);
          }}
          onRemoveLost={(place) => {
            const lost = lostPlace(place.id);
            if (lost) editor.remove(lost);
          }}
          onOpenGroup={openGroup}
          groupHint={groupHint}
          distances={near !== null}
          listKey={listKey}
        />
      ) : null}
      {chosen ? <SavedPlaceCard key={chosen.id} pin={chosen} saves={saves} onClose={() => choose(null)} onMore={() => editor.edit(chosen)} /> : null}
      {editor.sheet}
    </View>
  );
}
