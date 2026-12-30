import { Image, type ImageRef } from 'expo-image';
import type { AppleMaps } from 'expo-maps';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { CLUSTER_PICTURE_MORE, CLUSTER_PICTURES } from '@/components/save/views/pin-pictures';
import { PIN_STYLE, singlePins } from '@/lib/pin-logic';
import type { Palette } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

// What every map of places draws the same way (PRD 7.6 and 7.9, changed in M11): a place that
// stands alone is a native marker with its Area's emoji, muted when only its neighbourhood is
// known, and places too close to draw apart are one bubble with a count.
//
// This file and `lib/pin-logic.ts` are the only places a pin is built. The maps hand `mapPins` to
// the map and call `selectPin`; they do not know whether a pin is a marker or an annotation, so
// the fallback (`PIN_STYLE = 'annotation'` in pin-logic) changes nothing in them.

type Pictures = Record<string, ImageRef>;
type Annotation = AppleMaps.Annotation;
type Marker = AppleMaps.Marker;
type Single = { id: string; lat: number; lng: number; approximate: boolean };
type Bubble = { id: string; count: number; lat: number; lng: number };

const bubbleKey = (count: number) => `cluster-${count > CLUSTER_PICTURES.length + 1 ? 'more' : count}`;

/** The drawn picture for a bubble, when there is one. */
function sourceOf(key: string): number | undefined {
  const last = key.slice('cluster-'.length);
  return last === 'more' ? CLUSTER_PICTURE_MORE : CLUSTER_PICTURES[Number(last) - 2];
}

/** Pictures already loaded, kept while the app runs: a map that opens again draws its bubbles at once. */
const loaded = new Map<string, ImageRef>();

/** The pictures a map needs, loaded once each: a bubble for each count given. */
export function usePinPictures(bubbles: readonly number[]): Pictures {
  const [pictures, setPictures] = useState<Pictures>(() => Object.fromEntries(loaded));
  const wanted = bubbles.map(bubbleKey).join(',');
  useEffect(() => {
    let alive = true;
    const loading: Promise<void>[] = [];
    for (const key of new Set(wanted === '' ? [] : wanted.split(','))) {
      const source = loaded.has(key) ? undefined : sourceOf(key);
      if (source === undefined) continue;
      loading.push(
        Image.loadAsync(source)
          .then((picture) => void loaded.set(key, picture))
          .catch(() => undefined),
      );
    }
    if (loading.length === 0) return;
    void Promise.all(loading).then(() => {
      if (alive) setPictures(Object.fromEntries(loaded));
    });
    return () => {
      alive = false;
    };
  }, [wanted]);
  return pictures;
}

/** Several places too close to draw apart: one bubble with how many they are. */
function bubbleAnnotation(cluster: Bubble, pictures: Pictures, colors: Palette): Annotation {
  const picture = pictures[bubbleKey(cluster.count)];
  return {
    id: cluster.id,
    coordinates: { latitude: cluster.lat, longitude: cluster.lng },
    ...(picture ? { icon: picture } : { text: String(cluster.count), textColor: colors.ink, backgroundColor: colors.accent }),
  };
}

type MapPins = {
  /** The places drawn alone. */
  singles: readonly Single[];
  /** The bubbles, on a map that has them. */
  clusters?: readonly Bubble[];
  chosenId: string | null;
  /** The emoji of a place's Area, by the pin's id. */
  emojiOf: (id: string) => string;
  pictures?: Pictures;
  colors: Palette;
};

/** What a map is handed for its places: `<AppleMaps.View {...mapPins(…)} />`. */
export function mapPins({ singles, clusters = [], chosenId, emojiOf, pictures = {}, colors }: MapPins): { markers: Marker[]; annotations: Annotation[] } {
  const single = singlePins(singles, chosenId, emojiOf, colors);
  return { markers: single.markers, annotations: [...clusters.map((cluster) => bubbleAnnotation(cluster, pictures, colors)), ...single.annotations] };
}

type Selects = {
  selectMarker: (id?: string, options?: { zoom?: number; moveCamera?: boolean }) => void;
  selectAnnotation: (id?: string, options?: { zoom?: number; moveCamera?: boolean }) => void;
};

/**
 * Tells the map which place is chosen, or that none is. A marker is drawn chosen by the map
 * itself, so a place chosen from the list has to be handed to it; the camera is moved by the
 * caller, to where the place's card leaves room. With none chosen the map's own selection is
 * cleared: without that, a second tap on the same pin says nothing.
 */
export function selectPin(map: Selects | null, id: string | null) {
  if (!map) return;
  // Markers and annotations share one selection on the map, so clearing either clears it.
  if (id === null) map.selectAnnotation(undefined);
  else if (PIN_STYLE === 'marker') map.selectMarker(id, { moveCamera: false });
}

/** A place's emoji in the list, on a round badge: filled when the place was found, an outline when only its neighbourhood is known. */
export function PinBadge({ emoji, approximate }: { emoji: string; approximate: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: approximate ? 'transparent' : colors.control,
        boxShadow: approximate ? `inset 0 0 0 1.5px ${colors.t3}` : undefined,
      }}>
      {/* The name beside it is what is read out. */}
      <Text accessible={false} style={{ fontSize: 17 }}>
        {emoji}
      </Text>
    </View>
  );
}
