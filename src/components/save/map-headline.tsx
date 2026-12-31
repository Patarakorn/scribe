import { View } from 'react-native';

import { Glass } from '@/components/glass';
import { Headline, useEditing } from '@/components/save/editing';
import { useFrame } from '@/lib/frame';
import { MAP_HEADLINE } from '@/lib/map-logic';

const TEXT = { fontSize: 20, lineHeight: MAP_HEADLINE.lineHeight, letterSpacing: -0.2 } as const;

/**
 * The save's headline on its map (M12): a glass chip under the bar, since a map has no page to
 * put it on. Pressed, it becomes a field, and the bar's Done saves it, as in every other view.
 */
export function MapHeadline({ title }: { title: string | null }) {
  const frame = useFrame();
  // The chip hugs the headline; as a field it takes the whole width, so there is room to type.
  const typing = useEditing().headline !== null;
  if (!title && !typing) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: frame.top(MAP_HEADLINE.top), left: 16, right: 16, alignItems: 'flex-start' }}>
      <Glass radius={16} style={{ maxWidth: '100%', alignSelf: typing ? 'stretch' : 'flex-start', paddingVertical: MAP_HEADLINE.padding, paddingHorizontal: 14 }}>
        <Headline title={title} textStyle={TEXT} lines={MAP_HEADLINE.lines} testID="map-headline" />
      </Glass>
    </View>
  );
}
