import { localDate } from '@scribe/shared/dates';
import { AppleMaps } from 'expo-maps';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { EdgeFade } from '@/components/edge-fade';
import { mapPins, selectPin } from '@/components/places/pins';
import { PlaceCard } from '@/components/places/place-card';
import { usePlaceEditor } from '@/components/places/place-edit';
import { PlacesSheet } from '@/components/places/places-sheet';
import { MapHeadline } from '@/components/save/map-headline';
import { SaveFooter } from '@/components/save/footer';
import { typeIcon } from '@/lib/capture-logic';
import { useFrame } from '@/lib/frame';
import { saveKey } from '@/lib/library';
import { fitCamera, focusCamera, lostPlaces, pinsOf, saveMapCoverTop, type Pin } from '@/lib/map-logic';
import { onChosenBalloon, placeEmoji, tappedPin } from '@/lib/pin-logic';
import { locateItemPlaces } from '@/lib/place-resolver';
import { usePlaces } from '@/lib/places';
import { mergeKey, saveHeading, shownPlaces } from '@/lib/places-logic';
import { queryClient } from '@/lib/query';
import { togglePlaceReminder } from '@/lib/save';
import { placeReminder, type SaveDetail } from '@/lib/save-logic';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const today = () => localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
/** How much of the map a place's card covers, for centring the chosen pin above it. */
const CARD_COVER = 330;

/**
 * A chosen place of this save: its card, with the reminder kept on the opened save. When other
 * saves name the same place, the card lists them (M11).
 */
function SavePlaceCard({ detail, pin, onClose, onMore, onPlayAt }: { detail: SaveDetail; pin: Pin; onClose: () => void; onMore: () => void; onPlayAt: (seconds: number) => void }) {
  const toast = useToast();
  const { item } = detail;
  const userId = useAuth().session?.user.id;
  const { library } = useCapture();
  const everyPlace = usePlaces(userId).data;
  const others = [...new Set(shownPlaces(everyPlace ?? [], library.items).flatMap((place) => (mergeKey(place) === pin.merge_id && place.item_id !== item.id ? [place.item_id] : [])))]
    .flatMap((id) => library.items.find((save) => save.id === id) ?? [])
    .sort((a, b) => b.captured_at.localeCompare(a.captured_at));
  const remind = () => {
    void togglePlaceReminder(item.id, pin.name, today()).then((result) => {
      if (!result.ok) toast.show({ text: 'Couldn’t change the reminder. Try again.' });
      else if (result.set) toast.show({ text: result.label === 'Reminder set' ? 'Reminder set' : `Reminder set · ${result.label}` });
    });
  };
  return (
    <PlaceCard
      pin={pin}
      itemType={item.type}
      reminder={placeReminder(detail, pin.name, today())}
      onRemind={remind}
      onClose={onClose}
      onMore={onMore}
      time={{ label: (time) => `Play from ${time}`, onPress: onPlayAt }}
      saves={others.map((save) => ({ title: saveHeading(save), icon: typeIcon(save.type), itemId: save.id }))}
    />
  );
}

/**
 * A save's places on a map (PRD 7.6): a pin with its Area's emoji for each one that could be
 * found, muted when only its neighbourhood is known, with the list of them in a sheet. Choosing a
 * place shows its card; a place can be renamed, moved or removed from there and from the list (M11).
 */
export function MapView({ detail, onPlayAt }: { detail: SaveDetail; onPlayAt: (seconds: number) => void }) {
  const { colors } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const { item, places } = detail;
  const pins = useMemo(() => pinsOf(places), [places]);
  const lost = useMemo(() => lostPlaces(places), [places]);
  // Every pin of a save carries the same emoji: its first Area's, in Areas order.
  const { library } = useCapture();
  const emoji = placeEmoji([item.id], library.links, library.areas);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = pins.find((pin) => pin.id === chosenId) ?? null;
  const map = useRef<ComponentRef<typeof AppleMaps.View>>(null);
  const zoom = useRef(0);
  /** Degrees of longitude across the map, as it last said. */
  const across = useRef(0);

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

  // The headline's chip sits under the bar (M12): the pins are fitted below it, not under it.
  const cover = { top: frame.top(saveMapCoverTop(Boolean(item.title))), bottom: 330 };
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
    else selectPin(map.current, null);
  };
  // The map is told which place is chosen (one chosen from the list is not yet), and again when its pin was moved.
  const chosenSpot = chosen ? `${chosen.lat},${chosen.lng}` : null;
  useEffect(() => {
    selectPin(map.current, chosenSpot === null ? null : chosenId);
  }, [chosenId, chosenSpot]);

  const editor = usePlaceEditor({
    itemId: item.id,
    onRemoved: (place) => {
      if (place.id === chosenId) choose(null);
    },
    onMoved: (place, at) => {
      if (place.id === chosenId) void map.current?.setCameraPosition(focusCamera(at, zoom.current || fit?.zoom || 14, size, { top: cover.top, bottom: CARD_COVER }));
    },
  });

  return (
    <View style={StyleSheet.absoluteFill} testID="map-view">
      {process.env.EXPO_OS === 'ios' ? (
        <AppleMaps.View
          ref={map}
          style={StyleSheet.absoluteFill}
          colorScheme={AppleMaps.MapColorScheme.DARK}
          cameraPosition={start ?? undefined}
          {...mapPins({ singles: pins, chosenId, emojiOf: () => emoji, colors })}
          uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
          properties={{ selectionEnabled: false }}
          // The map also reports a marker it was told to select, which is not a tap, and names the
          // first marker at that spot: two places of one neighbourhood share it (`tappedPin`).
          onMarkerClick={(event) => {
            const id = tappedPin(event, chosen);
            if (id) choose(id);
          }}
          onAnnotationClick={(event) => {
            if (event.id) choose(event.id);
          }}
          // A tap on the chosen place's balloon, above its small marker, is reported as a tap on the map.
          onMapClick={(event) => {
            if (!onChosenBalloon(event.coordinates, chosen, { longitudeDelta: across.current, width: size.width })) choose(null);
          }}
          onCameraMove={(event) => {
            zoom.current = event.zoom;
            across.current = event.longitudeDelta;
          }}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.s1 }]} />
      )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: 0.85 }]}>
        <EdgeFade edge="top" height={frame.top(110)} />
      </View>
      <MapHeadline title={item.title} />
      <PlacesSheet
        title="Places"
        groups={[{ key: 'save', label: null, rows: pins }]}
        lost={lost}
        locating={locating}
        chosenId={chosenId}
        hidden={chosen !== null}
        onChoose={choose}
        emojiOf={() => emoji}
        onRemove={(row) => editor.remove(row)}
        onEditLost={(place) => editor.edit(place)}
        onRemoveLost={(place) => editor.remove(place)}
        footer={
          <View style={{ paddingHorizontal: 12 }}>
            <SaveFooter itemId={item.id} side={20} />
          </View>
        }
      />
      {chosen ? <SavePlaceCard key={chosen.id} detail={detail} pin={chosen} onClose={() => choose(null)} onMore={() => editor.edit(chosen)} onPlayAt={onPlayAt} /> : null}
      {editor.sheet}
    </View>
  );
}
