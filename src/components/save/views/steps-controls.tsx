import * as Haptics from 'expo-haptics';
import { Text, View } from 'react-native';
import Animated, { Easing, FadeInDown, FadeOut } from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { mmss, repsLabel, setLabel, type BarState, type TimerView } from '@/lib/follow-logic';
import { layout, motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

// What a step of the follow-along player is worked with (PRD 7.3): the bar across the top, the
// dots of its sets, the rest between them, and its timer.

/** How a page, or a card on it, arrives: up by a little as it fades in. */
export const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });
const LEAVE = FadeOut.duration(motion.fade.duration);

const TRACK = 'rgba(255,255,255,0.14)';
const DOT = 46;
/** How often the player reads the clock. A meter moves to its next place over the same time, so it glides. */
export const CLOCK_MS = 250;

/** The bar across the top, a segment a step: done, the one that is open, and those still ahead. */
export function ProgressBars({ bars }: { bars: readonly BarState[] }) {
  const { colors } = useTheme();
  const at = bars.filter((bar) => bar !== 'ahead').length;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Steps" accessibilityValue={{ min: 0, max: bars.length, now: at }} style={{ flexDirection: 'row', gap: 4, height: 4 }}>
      {bars.map((bar, index) => (
        <View key={index} style={{ flex: 1, borderRadius: 2, backgroundColor: bar === 'done' ? colors.accent : bar === 'current' ? colors.t1 : 'rgba(255,255,255,0.16)' }} />
      ))}
    </View>
  );
}

/** How much of a rest or a timer is left, as a thin bar that empties. */
function Meter({ share, width }: { share: number; width: number }) {
  const { colors, reduceMotion } = useTheme();
  return (
    <View style={{ width, height: 5, borderRadius: 3, backgroundColor: TRACK, overflow: 'hidden' }}>
      {/* Scaled, not resized: nothing else is laid out again as it empties. */}
      <Animated.View
        style={{
          flex: 1,
          backgroundColor: colors.accent,
          transformOrigin: 'left',
          transform: [{ scaleX: share }],
          transitionProperty: 'transform',
          transitionDuration: reduceMotion ? 0 : CLOCK_MS,
          transitionTimingFunction: 'linear',
        }}
      />
    </View>
  );
}

type SetDotsProps = { total: number; done: number; reps: string | null; onDot: (dot: number) => void };

/** A workout step's sets: what one set is, which set is next, and a dot to tick for each. */
export function SetDots({ total, done, reps, onDot }: SetDotsProps) {
  const { colors } = useTheme();
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
        <Text style={{ flexShrink: 1, fontSize: 30, fontWeight: '700', letterSpacing: -0.6, color: colors.t1 }}>{repsLabel(reps)}</Text>
        <Text style={[tabular, { fontSize: 15, color: colors.t3 }]}>{setLabel(total, done)}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {Array.from({ length: total }, (_, dot) => {
          const on = dot < done;
          return (
            <Press
              key={dot}
              onPress={() => {
                // A set is a thing done: it lands under the finger.
                if (process.env.EXPO_OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onDot(dot);
              }}
              flashRadius={DOT / 2}
              accessibilityRole="button"
              accessibilityLabel={`Set ${dot + 1}`}
              accessibilityState={{ selected: on }}
              testID={`set-dot-${dot}`}>
              <Animated.View
                style={{
                  width: DOT,
                  height: DOT,
                  borderRadius: DOT / 2,
                  borderWidth: 2,
                  borderColor: on ? colors.accent : colors.t3,
                  backgroundColor: on ? colors.accent : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transitionProperty: ['backgroundColor', 'borderColor'],
                  transitionDuration: 100,
                }}>
                {on ? <Icon name="tick" color={colors.ink} /> : null}
              </Animated.View>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

/** The rest between two sets, counting down. It goes by itself when the time is up. */
export function RestCard({ left, share, onSkip }: { left: number; share: number; onSkip: () => void }) {
  const { colors, reduceMotion } = useTheme();
  return (
    <Animated.View entering={reduceMotion ? undefined : RISE} exiting={reduceMotion ? undefined : LEAVE} style={{ marginTop: 18 }}>
      <Glass radius={24} fades style={{ paddingVertical: 12, paddingLeft: 18, paddingRight: 8, flexDirection: 'row', alignItems: 'center', gap: 14 }} testID="steps-rest">
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13.5, color: colors.t3 }}>Rest</Text>
          <Text style={[tabular, { fontSize: 34, fontWeight: '700', letterSpacing: -0.68, lineHeight: 37.4, color: colors.t1 }]}>{mmss(left)}</Text>
        </View>
        <Meter share={share} width={92} />
        <Press onPress={onSkip} accessibilityRole="button" accessibilityLabel="Skip" accessibilityHint="Ends the rest" testID="rest-skip" style={{ minHeight: layout.minTouch, paddingHorizontal: 12, justifyContent: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>Skip</Text>
        </Press>
      </Glass>
    </Animated.View>
  );
}

/** A timed step's timer: a tap starts it, pauses it, and starts it over once its time is up. */
export function TimerButton({ view, onPress }: { view: TimerView; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    // What it does next is its name; the time left is its value.
    <Press onPress={onPress} haptic flashRadius={24} accessibilityRole="button" accessibilityLabel={view.sub} accessibilityValue={{ text: mmss(view.left) }} testID="steps-timer">
      <Glass radius={24} fades style={{ minHeight: 76, paddingVertical: 12, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Icon name={view.running ? 'pause' : 'timer'} size={26} color={colors.accent} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13.5, color: colors.t3 }}>{view.sub}</Text>
          <Text style={[tabular, { fontSize: 30, fontWeight: '700', letterSpacing: -0.6, lineHeight: 34.5, color: colors.t1 }]}>{mmss(view.left)}</Text>
        </View>
        <Meter share={view.share} width={80} />
      </Glass>
    </Press>
  );
}
