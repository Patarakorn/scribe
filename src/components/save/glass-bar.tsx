import MaskedViewBase from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState, type ComponentRef, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View, type ViewProps } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { PillButton } from '@/components/save/parts';
import { useFrame } from '@/lib/frame';
import { tabFade, type BarTab } from '@/lib/save-bar-logic';
import type { SaveView } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';

// The package's class type predates React 19's; at run time it is an ordinary native view.
const MaskedView = MaskedViewBase as unknown as ComponentType<ViewProps & { maskElement: ReactElement; children: ReactNode }>;

type GlassBarProps = {
  /** One tab per view the save has; none for a save with one view (`barTabs`). */
  tabs: readonly BarTab[];
  /** More tabs than fit beside the buttons: the row is swiped sideways, and says so to VoiceOver. */
  scrolls: boolean;
  onTab: (view: SaveView) => void;
  /** Opens the system share sheet. */
  onShare: () => void;
  /** Opens Ask with this save as the context. */
  onAsk: () => void;
  /** Opens the "…" menu. */
  onMore: () => void;
  /** While the headline or the words are being edited the bar holds only "Done". */
  onDone?: () => void;
};

function BarIcon({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={{ width: 38, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={20} color={colors.t1} />
    </Press>
  );
}

/** How wide the fade at an edge of the tab row is, in points. */
const FADE = 18;

/**
 * The tabs. A row with more tabs than fit is swiped sideways, and fades out at the edge that has
 * tabs past it, so that it is plain there are more (the fade is a mask, so it works on glass).
 * Whether there are tabs past an edge is measured, not counted: three tabs fit or not by the
 * length of the chosen tab's name and the width of the phone.
 */
function Tabs({ tabs, scrolls, onTab }: Pick<GlassBarProps, 'tabs' | 'scrolls' | 'onTab'>) {
  const { colors, reduceMotion } = useTheme();
  const row = useRef<ComponentRef<typeof ScrollView>>(null);
  const at = useRef({ x: 0, content: 0, width: 0 });
  const [fade, setFade] = useState({ left: false, right: false });
  const [width, setWidth] = useState(0);
  const measure = (next: Partial<{ x: number; content: number; width: number }>) => {
    Object.assign(at.current, next);
    const now = tabFade(at.current);
    setFade((before) => (before.left === now.left && before.right === now.right ? before : now));
  };
  const list = (
    <ScrollView
      ref={row}
      horizontal
      showsHorizontalScrollIndicator={false}
      alwaysBounceHorizontal={false}
      accessibilityRole="tablist"
      accessibilityHint={scrolls || fade.left || fade.right ? 'Swipe sideways for more views' : undefined}
      testID="view-tabs"
      onScroll={(event) => measure({ x: event.nativeEvent.contentOffset.x })}
      scrollEventThrottle={32}
      onContentSizeChange={(content) => measure({ content })}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
        measure({ width: event.nativeEvent.layout.width });
      }}
      style={{ flexShrink: 1, flexGrow: 0 }}
      contentContainerStyle={{ alignItems: 'center', gap: 2, paddingRight: 4 }}>
      {tabs.map((tab) => (
        <Press
          key={tab.view}
          haptic="picked"
          onPress={() => onTab(tab.view)}
          // The tab the save was opened on may be past the edge: it is brought into view.
          onLayout={tab.selected ? (event) => row.current?.scrollTo({ x: Math.max(0, event.nativeEvent.layout.x - 8), animated: !reduceMotion }) : undefined}
          hitSlop={{ top: 5, bottom: 5 }}
          accessibilityRole="tab"
          accessibilityLabel={tab.label}
          accessibilityState={{ selected: tab.selected }}
          testID={`view-tab-${tab.view}`}
          style={{ height: 34, minWidth: 38, paddingHorizontal: tab.selected ? 11 : 0, borderRadius: 17, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: tab.selected ? 'rgba(255,255,255,0.14)' : 'transparent' }}>
          <Icon name={tab.icon} small color={tab.selected ? colors.t1 : colors.t2} />
          {tab.selected ? (
            <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: colors.t1 }}>
              {tab.label}
            </Text>
          ) : null}
        </Press>
      ))}
    </ScrollView>
  );
  const share = width > 0 ? Math.min(0.4, FADE / width) : 0;
  return (
    <MaskedView
      style={{ flexShrink: 1, flexGrow: 0, flexDirection: 'row' }}
      maskElement={
        <LinearGradient
          colors={[fade.left ? 'transparent' : '#000', '#000', '#000', fade.right ? 'transparent' : '#000']}
          locations={[0, share, 1 - share, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      }>
      {list}
    </MaskedView>
  );
}

/**
 * The glass bar beside the Back button on an opened save (M12): a tab for each view the save has,
 * then Share, Ask and "…". The save's title is on the page, in every view, so the bar has none.
 * The tab that is on screen shows its name; the others are their icon, named for VoiceOver.
 */
export function GlassBar({ tabs, scrolls, onTab, onShare, onAsk, onMore, onDone }: GlassBarProps) {
  const frame = useFrame();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: frame.top(54), left: 68, right: 16, alignItems: 'flex-end' }}>
      <Glass radius={22} testID="glass-bar" style={{ maxWidth: '100%', height: 44, paddingHorizontal: 5, flexDirection: 'row', alignItems: 'center' }}>
        {onDone ? (
          <PillButton label="Done" tone="light" onPress={onDone} testID="headline-done" />
        ) : (
          <>
            {tabs.length > 0 ? <Tabs tabs={tabs} scrolls={scrolls} onTab={onTab} /> : null}
            {tabs.length > 0 ? <View style={{ width: 0.5, height: 22, backgroundColor: 'rgba(255,255,255,0.18)', marginHorizontal: 2 }} /> : null}
            <BarIcon icon="share" label="Share" onPress={onShare} testID="share-button" />
            <BarIcon icon="chat" label="Ask about this" onPress={onAsk} testID="ask-about-this" />
            <BarIcon icon="more" label="More" onPress={onMore} testID="more-button" />
          </>
        )}
      </Glass>
    </View>
  );
}
