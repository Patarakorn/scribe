import { Text } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PillButton } from '@/components/save/parts';
import { useFrame } from '@/lib/frame';
import { transition } from '@/lib/motion';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type GlassBarProps = {
  title: string;
  shown: boolean;
  /** The other way to show this save, e.g. "List" from the article and "Article" from the list. */
  other?: { label: string; onPress: () => void };
  onShare: () => void;
  /** While the headline is being edited the bar holds only "Done". */
  onDone?: () => void;
  /** "Ask about this": opens Ask with this save as the context. */
  onAsk: () => void;
};

/**
 * The glass bar beside the Back button on an opened save (PRD 6.5): its title, the button to its
 * other view, Share, and "Ask about this". It is drawn with the blur so that it can fade.
 */
export function GlassBar({ title, shown, other, onShare, onDone, onAsk }: GlassBarProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  return (
    <Animated.View
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      style={{
        position: 'absolute',
        top: frame.top(54),
        left: 68,
        right: 16,
        opacity: shown ? 1 : 0,
        ...transition('opacity', motion.barFade.duration, reduceMotion),
      }}>
      <Glass fades radius={22} testID="glass-bar" style={{ height: 44, paddingLeft: 16, paddingRight: 5, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 14.5, fontWeight: '600', color: colors.t1, marginRight: 4 }}>
          {title}
        </Text>
        {onDone ? (
          <PillButton label="Done" tone="light" onPress={onDone} testID="headline-done" />
        ) : (
          <>
            {other ? <PillButton label={other.label} onPress={other.onPress} testID="other-view" /> : null}
            <Press onPress={onShare} accessibilityRole="button" accessibilityLabel="Share" testID="share-button" style={{ width: 38, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="share" size={20} color={colors.t1} />
            </Press>
            <PillButton label="Ask about this" onPress={onAsk} testID="ask-about-this" />
          </>
        )}
      </Glass>
    </Animated.View>
  );
}
