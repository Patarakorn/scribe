import type { Step } from '@scribe/shared/ask';
import { useState } from 'react';
import { Text, View } from 'react-native';
import Animated, { cubicBezier, FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { ShimmerText } from '@/components/shimmer';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);

/** What Scribe did to answer, one step under another, joined by a line. */
function Timeline({ steps }: { steps: Step[] }) {
  const { colors, reduceMotion } = useTheme();
  return (
    <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)} style={{ paddingTop: 4 }}>
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        return (
          <View key={`${index}:${step.label}`} accessible accessibilityLabel={[step.label, step.detail].filter(Boolean).join(', ')} style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={step.icon} small color={colors.t2} />
              </View>
              {last ? null : <View style={{ flex: 1, width: 2, minHeight: 10, marginVertical: 3, borderRadius: 1, backgroundColor: colors.s3 }} />}
            </View>
            <View style={{ flex: 1, minWidth: 0, paddingTop: 4, paddingBottom: 12, gap: 2 }}>
              <Text style={{ fontSize: 15, color: colors.t2 }}>{step.label}</Text>
              {step.detail ? <Text style={{ fontSize: 13, color: colors.t3 }}>{step.detail}</Text> : null}
            </View>
          </View>
        );
      })}
    </Animated.View>
  );
}

/**
 * The row above an answer: the step Scribe is on while it works, then how long it thought.
 * A tap opens the steps it took.
 */
export function Thinking({ label, steps, live }: { label: string; steps: Step[]; live: boolean }) {
  const { colors, reduceMotion } = useTheme();
  const [open, setOpen] = useState(false);
  const canOpen = steps.length > 0;
  const shown = open && canOpen;
  const text = { fontSize: 14.5, color: colors.t3 } as const;
  return (
    <View>
      <Press
        onPress={() => setOpen(!open)}
        disabled={!canOpen}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={canOpen ? (shown ? 'Hides the steps' : 'Shows the steps') : undefined}
        accessibilityState={{ expanded: shown, busy: live }}
        testID="thinking-row"
        style={{ alignSelf: 'flex-start', minHeight: layout.minTouch, marginVertical: -6, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {live ? <ShimmerText style={text}>{label}</ShimmerText> : <Text style={text}>{label}</Text>}
        {canOpen ? (
          <Animated.View style={{ transform: [{ rotate: shown ? '90deg' : '0deg' }], transitionProperty: 'transform', transitionDuration: reduceMotion ? 0 : 200, transitionTimingFunction: EASE_OUT }}>
            <Icon name="chevRight" small color={colors.t3} />
          </Animated.View>
        ) : null}
      </Press>
      {shown ? <Timeline steps={steps} /> : null}
    </View>
  );
}
