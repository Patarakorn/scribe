import { typeLabel } from '@scribe/shared/items';
import { dateLine, isOverdue, type ReminderRow as Reminder } from '@scribe/shared/reminders';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { rowPress, SwipeRow } from '@/components/swipe-row';
import { SaveLink } from '@/components/zoom-link';
import { typeIcon } from '@/lib/capture-logic';
import { transition } from '@/lib/motion';
import { completeTiming } from '@/lib/motion-logic';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

/** The board's timing: the check fills, the row fades from 320 ms, and at 620 ms it is gone. */
const FADE_AFTER = motion.complete.hold;
const FADE_FOR = motion.complete.leave;
/** A frame past the end of the fade, so the row is not taken away while it can still be seen. */
const SLACK = 20;

function Tag({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return <View style={{ height: 26, paddingHorizontal: 9, borderRadius: 13, backgroundColor: colors.s2, flexDirection: 'row', alignItems: 'center', gap: 5 }}>{children}</View>;
}

/**
 * One reminder in a list (PRD 6.10). The circle completes it: it fills at once, the row strikes
 * through and leaves, and the toast offers Undo. A second tap before it has left takes the first
 * back. The row opens the details, its source chip opens the save, and it swipes to Delete.
 */
export function ReminderRow({ row }: { row: Reminder }) {
  const { colors, reduceMotion } = useTheme();
  const { library } = useCapture();
  const { today, now, complete, reopen, remove, openEdit } = useRemindersApi();

  const done = row.status === 'done';
  // What the circle shows while its tap is on the way: the opposite of what is stored.
  const [flipped, setFlipped] = useState(false);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const checked = flipped ? !done : done;

  const press = () => {
    if (pending.current) {
      clearTimeout(pending.current.timer);
      pending.current = null;
      setFlipped(false);
      return;
    }
    const run = () => {
      pending.current = null;
      setFlipped(false);
      if (done) reopen(row.id);
      else complete(row.id);
    };
    setFlipped(true);
    // With Reduce Motion the row still holds, ticked, so a mistaken tap can be taken back; then it goes at once.
    const wait = completeTiming(reduceMotion);
    pending.current = { run, timer: setTimeout(run, wait.hold + wait.leave + (reduceMotion ? 0 : SLACK)) };
  };
  // Leaving the screen before the row has gone still counts.
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.run();
    },
    [],
  );

  const areas = row.area_ids.map((id) => library.areas.find((area) => area.id === id)).filter((area) => area !== undefined);
  const source = row.source_item_id ? library.items.find((item) => item.id === row.source_item_id) : undefined;
  const date = dateLine(row);
  const late = !checked && isOverdue(row, today, now);
  const label = [row.title, date, late ? 'overdue' : null, row.flagged ? 'flagged' : null].filter(Boolean).join(', ');

  return (
    <SwipeRow label="Delete" onAction={() => remove(row.id)} testID={`reminder-swipe-${row.id}`}>
      <Animated.View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          paddingLeft: 10,
          paddingRight: 20,
          opacity: flipped && !reduceMotion ? 0 : 1,
          ...transition('opacity', flipped ? FADE_FOR : motion.restore.duration, reduceMotion),
          transitionDelay: flipped ? FADE_AFTER : 0,
        }}>
        <Press
          haptic={checked ? 'tick' : 'reminderCompleted'}
          onPress={press}
          accessibilityRole="checkbox"
          accessibilityLabel={`Complete ${row.title}`}
          accessibilityState={{ checked }}
          testID={`reminder-check-${row.id}`}
          style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
          <Animated.View
            style={{
              width: layout.tick,
              height: layout.tick,
              borderRadius: layout.tick / 2,
              borderWidth: 1.6,
              borderColor: checked ? colors.accent : colors.t3,
              backgroundColor: checked ? colors.accent : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
              ...transition(['backgroundColor', 'borderColor'], motion.tick.duration, reduceMotion),
            }}>
            {checked ? <Icon name="tick" small color={colors.ink} /> : null}
          </Animated.View>
        </Press>
        {/* The row is one button for the finger. For VoiceOver the title is the button and the
            source chip is its own, so both can be reached. */}
        <Press onPress={rowPress(() => openEdit(row.id))} accessible={false} style={{ flex: 1, minWidth: 0, paddingTop: 10, paddingBottom: 10, paddingLeft: 2, gap: 5 }}>
          <View accessible accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Opens the reminder’s details" testID={`reminder-${row.id}`} style={{ gap: 5 }}>
            <Text style={{ fontSize: 16.5, lineHeight: 21.5, color: checked ? colors.t3 : colors.t1, textDecorationLine: checked ? 'line-through' : 'none' }}>{row.title}</Text>
            {date ? <Text style={{ fontSize: 13, color: late ? colors.red : colors.t3, fontVariant: ['tabular-nums'] }}>{date}</Text> : null}
          </View>
          {areas.length > 0 || source ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
              {areas.map((area) => (
                <Tag key={area.id}>
                  <Text style={{ fontSize: 12, fontWeight: '500', color: colors.t2 }}>{`${area.emoji} ${area.name}`.trim()}</Text>
                </Tag>
              ))}
              {source ? (
                <SaveLink id={source.id}>
                  <Press
                    hitSlop={{ top: 9, bottom: 9, left: 3, right: 3 }}
                    accessibilityRole="button"
                    accessibilityLabel={`${typeLabel(source.type)}: ${source.title ?? 'the save'}`}
                    accessibilityHint="Opens the save this came from"
                    testID={`reminder-source-${row.id}`}
                    style={{ borderRadius: 13 }}>
                    <Tag>
                      <Icon name={typeIcon(source.type)} size={13} strokeWidth={layout.icon.smallStroke} color={colors.t2} />
                      <Text style={{ fontSize: 12, fontWeight: '500', color: colors.t2 }}>{typeLabel(source.type)}</Text>
                    </Tag>
                  </Press>
                </SaveLink>
              ) : null}
            </View>
          ) : null}
        </Press>
        {row.flagged ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginTop: 14, marginHorizontal: 2 }}>
            <Icon name="flag" small color={colors.t2} />
          </View>
        ) : null}
      </Animated.View>
    </SwipeRow>
  );
}
