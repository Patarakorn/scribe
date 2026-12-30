import { localDate } from '@scribe/shared/dates';
import { AppleMaps } from 'expo-maps';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { EdgeFade } from '@/components/edge-fade';
import { pinAnnotation, usePinPictures } from '@/components/places/pins';
import { PlaceCard } from '@/components/places/place-card';
import { PlacesSheet } from '@/components/places/places-sheet';
import { MapHeadline } from '@/components/save/map-headline';
import { SaveFooter } from '@/components/save/footer';
import { useFrame } from '@/lib/frame';
import { saveKey } from '@/lib/library';
import { fitCamera, focusCamera, lostPlaces, pinsOf, type Pin } from '@/lib/map-logic';
import { locateItemPlaces } from '@/lib/place-resolver';
import { queryClient } from '@/lib/query';
import { togglePlaceReminder } from '@/lib/save';
import { placeReminder, type SaveDetail } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const today = () => localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
/** How much of the map a place's card covers, for centring the chosen pin above it. */
const CARD_COVER = 330;

/** A chosen place of this save: its card, with the reminder kept on the opened save. */
function SavePlaceCard({ detail, pin, onClose, onPlayAt }: { detail: SaveDetail; pin: Pin; onClose: () => void; onPlayAt: (seconds: number) => void }) {
  const toast = useToast();
  const { item } = detail;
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
      time={{ label: (time) => `Play from ${time}`, onPress: onPlayAt }}
    />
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

  const annotations = pins.map((pin) => pinAnnotation(pin, pin.id === chosenId, pictures, colors));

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
      <MapHeadline title={item.title} />
      <PlacesSheet
        title="Places"
        groups={[{ key: 'save', label: null, rows: pins }]}
        lost={lost}
        locating={locating}
        chosenId={chosenId}
        hidden={chosen !== null}
        onChoose={choose}
        footer={
          <View style={{ paddingHorizontal: 12 }}>
            <SaveFooter itemId={item.id} side={20} />
          </View>
        }
      />
      {chosen ? <SavePlaceCard key={chosen.id} detail={detail} pin={chosen} onClose={() => choose(null)} onPlayAt={onPlayAt} /> : null}
    </View>
  );
}
