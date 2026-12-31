import { View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { MapNote, MapSegments } from '@/components/places/map-controls';
import { PlacesMap } from '@/components/places/places-map';
import { PrimaryButton } from '@/components/primary-button';
import type { Segment } from '@/components/segmented';
import { useFrame } from '@/lib/frame';
import type { AreaRow } from '@/lib/library-logic';
import { useLocatePlaces, usePlaces } from '@/lib/places';
import { placesInArea, placesSheet, savesInArea, shownPlaces } from '@/lib/places-logic';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

type AreaMapProps<T extends string> = {
  area: Pick<AreaRow, 'id' | 'name'>;
  /** The Area's List / Gallery / Map switch, which stays in reach over the map. */
  segments: readonly Segment<T>[];
  showing: T;
  onShow: (next: T) => void;
  onBack: () => void;
};

/**
 * An Area's map (PRD 7.9): every place of every save in the Area, with the list grouped by save.
 * It takes the whole screen; the back button and the switch float over it.
 */
export function AreaMap<T extends string>({ area, segments, showing, onShow, onBack }: AreaMapProps<T>) {
  const { colors } = useTheme();
  const frame = useFrame();
  const userId = useAuth().session?.user.id;
  const { library, libraryReady } = useCapture();
  const query = usePlaces(userId);
  const places = placesInArea(shownPlaces(query.data ?? [], library.items), library.links, area.id);
  const locating = useLocatePlaces(userId, places);
  // A place that came from several saves is listed under one of this Area's.
  const sheet = placesSheet(places, library.items, { kind: 'area', name: area.name, saveIds: savesInArea(library.links, area.id) });
  const failed = query.isError && query.data === undefined;

  // The controls lie over the map and under the sheet, as on the board.
  const controls = (
    <>
      {failed ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 40, right: 40, top: frame.top(330) }}>
          <MapNote action={<PrimaryButton label="Try again" tone="quiet" onPress={() => void query.refetch()} />}>Couldn’t load this Area’s places.</MapNote>
        </View>
      ) : null}
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Areas" onPress={onBack} testID="area-back" />
      </View>
      <View style={{ position: 'absolute', top: frame.top(54), left: 68, right: 16 }}>
        <MapSegments segments={segments} value={showing} onChange={onShow} />
      </View>
    </>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* The map opens on its places, so it waits for them: a camera that starts elsewhere and flies in reads as a mistake. */}
      {query.data === undefined || !libraryReady ? (
        <View testID="area-map" style={{ flex: 1 }}>
          {controls}
        </View>
      ) : (
        <PlacesMap testID="area-map" sheet={sheet} saves={library.items} areas={library.areas} links={library.links} areaId={area.id} locating={locating} coverTop={frame.top(110)} zoomOutTop={frame.top(110)} listKey={area.id} groupHint="Opens the save">
          {controls}
        </PlacesMap>
      )}
    </View>
  );
}
