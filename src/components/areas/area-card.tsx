import { useRef, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Press } from '@/components/press';
import { focusPosition, Picture } from '@/components/save/parts';
import { Shimmer } from '@/components/shimmer';
import { ZoomLink } from '@/components/zoom-link';
import { haptic } from '@/lib/haptics';
import type { AreaCard as Card } from '@/lib/library-logic';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

export const COVER_HEIGHT = 112;
export const LONG_PRESS_MS = 460;

/** `areaTestID('Fun')` is `area-fun`. */
export const areaTestID = (name: string) => `area-${name.trim().toLowerCase().replace(/\s+/g, '-')}`;

/**
 * One Area on the grid (PRD 6.3): its cover, emoji, name and count. A cover that is not painted
 * yet is a plain tile that says so; a cover being painted again shimmers.
 */
export function AreaCard({ card, width, onMenu }: { card: Card; width: number; onMenu: (frame: { x: number; y: number }) => void }) {
  const { colors } = useTheme();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { area } = card;
  return (
    <ZoomLink href={{ pathname: '/areas/[id]', params: { id: area.id } }}>
      <Press
        // Press types its ref as the component; at run time it is the element, which can be measured.
        ref={ref as never}
        delayLongPress={LONG_PRESS_MS}
        onLongPress={() => {
          haptic('held');
          ref.current?.measureInWindow((x, y) => onMenu({ x, y }));
        }}
        accessibilityRole="button"
        accessibilityLabel={area.name}
        accessibilityValue={{ text: card.countLabel }}
        accessibilityHint="Opens the Area. Touch and hold for more."
        accessibilityActions={[{ name: 'menu', label: 'Edit Area' }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'menu') ref.current?.measureInWindow((x, y) => onMenu({ x, y }));
        }}
        testID={areaTestID(area.name)}
        style={{ width, borderRadius: layout.card.radius, borderCurve: 'continuous', backgroundColor: colors.s1, overflow: 'hidden' }}>
        {area.cover_path ? (
          <View style={{ height: COVER_HEIGHT }}>
            <Picture bucket="covers" path={area.cover_path} position={focusPosition(area.cover_focus)} style={StyleSheet.absoluteFill} />
            {card.painting ? <Shimmer style={[StyleSheet.absoluteFill, { opacity: 0.9 }]} /> : null}
          </View>
        ) : (
          <View style={{ height: COVER_HEIGHT, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingBottom: 16 }}>
            {card.coverNote ? <Text style={{ fontSize: 12.5, lineHeight: 16, color: colors.t2, textAlign: 'center' }}>{card.coverNote}</Text> : null}
          </View>
        )}
        <View style={{ position: 'absolute', left: 12, top: COVER_HEIGHT - 22, width: 44, height: 44, borderRadius: 22, backgroundColor: colors.s1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 22 }}>{area.emoji}</Text>
        </View>
        <View style={{ paddingTop: 28, paddingHorizontal: 14, paddingBottom: 14, gap: 1 }}>
          <Text numberOfLines={1} style={{ fontSize: 17, fontWeight: '600', color: colors.t1 }}>
            {area.name}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {card.countLabel}
          </Text>
        </View>
      </Press>
    </ZoomLink>
  );
}
