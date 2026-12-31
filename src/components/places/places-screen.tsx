import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { MapChip, MapNote, MapTitle, NearMeButton } from '@/components/places/map-controls';
import { PlacesMap } from '@/components/places/places-map';
import { Portal } from '@/components/portal';
import { PrimaryButton } from '@/components/primary-button';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { useFrame } from '@/lib/frame';
import { locationAccess, requestLocation, whereAmI } from '@/lib/location';
import { useLocatePlaces, usePlaces } from '@/lib/places';
import { areaFilters, placesInArea, placesSheet, shownPlaces, type At } from '@/lib/places-logic';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/**
 * Places (PRD 7.9): every saved place on one map, whatever Area its save is in. The list is
 * grouped by city; "Near me" orders it by distance and centres the map on the person; the chips
 * keep only one Area's places.
 */
export function PlacesScreen() {
  const { colors } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const userId = useAuth().session?.user.id;
  const { library, libraryReady } = useCapture();
  const query = usePlaces(userId);
  const [filter, setFilter] = useState<string | null>(null);
  /** Where the person is, while "Near me" is on. Kept only here, and only until the screen closes. */
  const [near, setNear] = useState<At | null>(null);
  /** Scribe may know where the person is, so the map draws their dot. */
  const [mayLocate, setMayLocate] = useState(false);
  /** Scribe is saying why it wants the location, before iOS asks. */
  const [asking, setAsking] = useState(false);
  const [finding, setFinding] = useState(false);

  const all = shownPlaces(query.data ?? [], library.items);
  const areas = areaFilters(library.areas, library.links, all);
  // An Area whose last place went away takes its chip with it; the map then shows everything again.
  const chosen = filter !== null && areas.some((area) => area.id === filter) ? filter : null;
  const places = placesInArea(all, library.links, chosen);
  const locating = useLocatePlaces(userId, all);
  const sheet = placesSheet(places, library.items, near ? { kind: 'near', here: near } : { kind: 'all' });
  const loaded = query.data !== undefined && libraryReady;
  const failed = query.isError && query.data === undefined;

  // Access given earlier shows the dot straight away. Nothing is asked for until "Near me".
  useEffect(() => {
    void locationAccess().then((access) => setMayLocate(access === 'granted'));
  }, []);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/areas'));
  const off = () => toast.show({ text: 'Location is off for Scribe', actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });
  const findMe = async () => {
    setFinding(true);
    const here = await whereAmI(true);
    setFinding(false);
    if (!here) return toast.show({ text: 'Couldn’t find where you are. Try again.' });
    setMayLocate(true);
    setNear({ lat: here.lat, lng: here.lng });
  };
  // Another filter starts from the whole list again: "Near me" is for the places on screen when it was asked for.
  const pick = (areaId: string | null) => {
    setFilter(areaId);
    setNear(null);
  };
  const nearMe = async () => {
    if (near) return setNear(null);
    if (finding) return;
    const access = await locationAccess();
    // The first time, Scribe says why before iOS asks.
    if (access === 'ask') return setAsking(true);
    // Turned off before: the list stays as it is, and the way back is one tap.
    if (access === 'denied') return off();
    await findMe();
  };

  // The controls lie over the map and under the sheet, as on the board.
  const controls = (
    <>
      {failed ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 40, right: 40, top: frame.top(330) }}>
          <MapNote action={<PrimaryButton label="Try again" tone="quiet" onPress={() => void query.refetch()} />}>Couldn’t load your places.</MapNote>
        </View>
      ) : loaded && all.length === 0 ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 40, right: 40, top: frame.top(330) }}>
          <MapNote testID="places-empty">Places you save will show up here.</MapNote>
        </View>
      ) : null}
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Areas" onPress={back} testID="places-back" />
      </View>
      <View style={{ position: 'absolute', top: frame.top(54), left: 68 }}>
        <MapTitle>Places</MapTitle>
      </View>
      <View style={{ position: 'absolute', top: frame.top(54), right: 16 }}>
        <NearMeButton on={near !== null || finding} busy={finding} onPress={() => void nearMe()} />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ position: 'absolute', top: frame.top(103), left: 0, right: 0, flexGrow: 0 }}
        // Room above and below the chips for their touch area and their shadow, and no more: the map under the row cannot be moved.
        contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingTop: 5, paddingBottom: 12 }}>
        <MapChip label="All" on={chosen === null} onPress={() => pick(null)} testID="places-filter-all" />
        {areas.map((area) => (
          <MapChip key={area.id} label={`${area.emoji} ${area.name}`.trim()} name={area.name} on={chosen === area.id} onPress={() => pick(area.id)} testID={`places-filter-${area.id}`} />
        ))}
      </ScrollView>
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* The map opens on its places, so it waits for them: a camera that starts elsewhere and flies in reads as a mistake. */}
      {!loaded ? (
        <View testID="places-screen" style={{ flex: 1 }}>
          {controls}
        </View>
      ) : (
        <PlacesMap
          testID="places-screen"
          sheet={sheet}
          saves={library.items}
          areas={library.areas}
          links={library.links}
          areaId={chosen}
          locating={locating}
          coverTop={frame.top(150)}
          zoomOutTop={frame.top(156)}
          showsMe={mayLocate}
          near={near}
          listKey={`${chosen ?? 'all'}|${near ? 'near' : 'cities'}`}
          groupHint="Shows these places on the map">
          {controls}
        </PlacesMap>
      )}
      <Portal>
        <PermissionSheet
          open={asking}
          icon="loc"
          title="Location"
          line="To answer with places near you."
          // "Not now": the list stays as it is.
          onClose={() => setAsking(false)}
          onContinue={() => {
            setAsking(false);
            void requestLocation().then((given) => (given ? findMe() : off()));
          }}
        />
      </Portal>
    </View>
  );
}
