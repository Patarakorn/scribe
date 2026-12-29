import { Image, type ImageRef } from 'expo-image';
import type { AppleMaps } from 'expo-maps';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { tabular } from '@/components/save/parts';
import { CLUSTER_PICTURE_MORE, CLUSTER_PICTURES, PIN_PICTURES } from '@/components/save/views/pin-pictures';
import type { Pin } from '@/lib/map-logic';
import type { Palette } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

// What every map of places draws the same way (PRD 7.6 and 7.9): the numbered pin, solid when the
// place was found and hollow when only its neighbourhood is known, and the bubble with a count.

type Pictures = Record<string, ImageRef>;
type Annotation = AppleMaps.Annotation;
type Drawn = Pick<Pin, 'number' | 'approximate'>;

const pinKey = (pin: Drawn, chosen: boolean) => `${pin.approximate ? 'hollow' : 'solid'}${chosen ? '-chosen' : ''}-${pin.number}`;
const bubbleKey = (count: number) => `cluster-${count > CLUSTER_PICTURES.length + 1 ? 'more' : count}`;

/** The drawn picture for a key, when there is one: pins and bubbles past the last drawn number have none. */
function sourceOf(key: string): number | undefined {
  const [kind, ...rest] = key.split('-');
  const last = rest[rest.length - 1];
  if (kind === 'cluster') return last === 'more' ? CLUSTER_PICTURE_MORE : CLUSTER_PICTURES[Number(last) - 2];
  const drawn = PIN_PICTURES[Number(last) - 1];
  if (!drawn) return undefined;
  const chosen = rest[0] === 'chosen';
  return kind === 'hollow' ? (chosen ? drawn.hollowChosen : drawn.hollow) : chosen ? drawn.solidChosen : drawn.solid;
}

/** Pictures already loaded, kept while the app runs: a map that opens again draws its pins at once. */
const loaded = new Map<string, ImageRef>();

/**
 * The pictures a map needs, loaded once each: every pin as it usually is and as the chosen one,
 * and a bubble for each count given.
 */
export function usePinPictures(pins: readonly Drawn[], bubbles: readonly number[] = []): Pictures {
  const [pictures, setPictures] = useState<Pictures>(() => Object.fromEntries(loaded));
  const wanted = [...pins.flatMap((pin) => [pinKey(pin, false), pinKey(pin, true)]), ...bubbles.map(bubbleKey)].join(',');
  useEffect(() => {
    let alive = true;
    const loading: Promise<void>[] = [];
    for (const key of new Set(wanted.split(','))) {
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

/** One place's pin on the map. A pin past the last drawn number is a plain numbered square. */
export function pinAnnotation(pin: Pin, chosen: boolean, pictures: Pictures, colors: Palette): Annotation {
  const picture = pictures[pinKey(pin, chosen)];
  return {
    id: pin.id,
    coordinates: { latitude: pin.lat, longitude: pin.lng },
    ...(picture ? { icon: picture } : { text: String(pin.number), textColor: pin.approximate ? colors.accent : colors.ink, backgroundColor: pin.approximate ? colors.bg : colors.accent }),
  };
}

/** Several places too close to draw apart: one bubble with how many they are. */
export function bubbleAnnotation(cluster: { id: string; count: number; lat: number; lng: number }, pictures: Pictures, colors: Palette): Annotation {
  const picture = pictures[bubbleKey(cluster.count)];
  return {
    id: cluster.id,
    coordinates: { latitude: cluster.lat, longitude: cluster.lng },
    ...(picture ? { icon: picture } : { text: String(cluster.count), textColor: colors.ink, backgroundColor: colors.accent }),
  };
}

/** The round number of a place in the list, drawn as its pin is: solid when found, hollow when approximate. */
export function PinBadge({ number, approximate }: { number: number; approximate: boolean }) {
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
