import { distanceLabel, type NearCard as NearCardData } from '@scribe/shared/ask';
import { AppleMaps } from 'expo-maps';
import { StyleSheet, Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { SaveLink } from '@/components/zoom-link';
import { useTheme } from '@/providers/theme';

const MAP_HEIGHT = 150;

/** A camera that holds every row: the middle of them, pulled back far enough for the widest pair. */
function cameraFor(rows: NearCardData['rows']) {
  const lats = rows.map((row) => row.lat);
  const lngs = rows.map((row) => row.lng);
  const latitude = (Math.min(...lats) + Math.max(...lats)) / 2;
  const longitude = (Math.min(...lngs) + Math.max(...lngs)) / 2;
  const span = Math.max(Math.max(...lats) - Math.min(...lats), (Math.max(...lngs) - Math.min(...lngs)) * Math.cos((latitude * Math.PI) / 180), 0.004);
  const zoom = Math.min(16, Math.max(3, Math.log2(360 / (span * 3.2))));
  return { coordinates: { latitude, longitude }, zoom };
}

/** Saved places near the phone: one map with numbered pins, then the same places as rows with their distance. */
export function NearCard({ card }: { card: NearCardData }) {
  const { colors } = useTheme();
  if (card.rows.length === 0) return null;
  return (
    <CardShell testID="card-near" style={{ overflow: 'hidden', paddingBottom: 4 }}>
      <View accessible accessibilityRole="image" accessibilityLabel={`Map of ${card.rows.length === 1 ? 'this place' : `these ${card.rows.length} places`}`} style={{ height: MAP_HEIGHT, backgroundColor: '#0f171d', marginBottom: 4 }}>
        {process.env.EXPO_OS === 'ios' ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <AppleMaps.View
              style={StyleSheet.absoluteFill}
              colorScheme={AppleMaps.MapColorScheme.DARK}
              cameraPosition={cameraFor(card.rows)}
              markers={card.rows.map((row, index) => ({ id: row.place_id, coordinates: { latitude: row.lat, longitude: row.lng }, monogram: String(index + 1), tintColor: colors.accent }))}
              uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
              properties={{ selectionEnabled: false, isMyLocationEnabled: true }}
            />
          </View>
        ) : null}
      </View>
      {card.rows.map((row, index) => {
        const distance = row.distance_m === undefined ? null : distanceLabel(row.distance_m);
        return (
          <SaveLink key={row.place_id} id={row.item_id}>
            <Press
              flashRadius={0}
              accessibilityRole="button"
              accessibilityLabel={[`${index + 1}. ${row.name}`, row.neighborhood, distance].filter(Boolean).join(', ')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6, paddingHorizontal: 16, minHeight: 54 }}>
              <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={[{ fontSize: 13, fontWeight: '700', color: colors.ink }, tabular]}>{index + 1}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
                  {row.name}
                </Text>
                {row.neighborhood ? (
                  <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
                    {row.neighborhood}
                  </Text>
                ) : null}
              </View>
              {distance ? <Text style={[{ fontSize: 14.5, fontWeight: '600', color: colors.t2 }, tabular]}>{distance}</Text> : null}
            </Press>
          </SaveLink>
        );
      })}
    </CardShell>
  );
}
