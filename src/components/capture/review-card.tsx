import { localDate } from '@scribe/shared/dates';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useEffect, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Easing, FadeInDown, FadeOut, useAnimatedStyle } from 'react-native-reanimated';

import { Chip, chipTestID } from '@/components/chip';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Shimmer } from '@/components/shimmer';
import { typeIcon } from '@/lib/capture-logic';
import { useFrame } from '@/lib/frame';
import { reminderWhen, reviewChips, reviewSubtitle, reviewTitle, type ReviewState } from '@/lib/review-logic';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });
const LEAVE = FadeOut.duration(motion.fade.duration);

export const CARD_SIDE = 12;
export const CARD_RADIUS = 28;

/**
 * Where the card after a capture sits: where a toast would, and above the keyboard when its field is
 * being typed in. It moves exactly as Ask's composer does, so on Ask it stays above the composer.
 */
export function CardSlot({ lift, children }: { lift: number; children: ReactNode }) {
  const frame = useFrame();
  const { height, progress } = useReanimatedKeyboardAnimation();
  const rest = frame.bottom(layout.composer.bottom) - layout.composer.keyboardGap;
  const ride = useAnimatedStyle(() => ({ transform: [{ translateY: height.get() + progress.get() * rest }] }));
  return (
    <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: CARD_SIDE, right: CARD_SIDE, bottom: frame.bottom(lift) }, ride]}>
      {children}
    </Animated.View>
  );
}

/** A card rises into place and fades away, like a toast. */
export function CardRise({ children }: { children: ReactNode }) {
  const { reduceMotion } = useTheme();
  return (
    <Animated.View entering={reduceMotion ? undefined : RISE} exiting={reduceMotion ? undefined : LEAVE}>
      {children}
    </Animated.View>
  );
}

/** A text button on a card: Undo, Skip, Done. */
export function CardAction({ label, onPress, quiet = false, size = 15, padding = 14, testID }: { label: string; onPress: () => void; quiet?: boolean; size?: number; padding?: number; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={{ minHeight: layout.minTouch, paddingHorizontal: padding, justifyContent: 'center' }}>
      <Text style={{ fontSize: size, fontWeight: quiet ? '500' : '600', color: quiet ? colors.t2 : colors.t1 }}>{label}</Text>
    </Press>
  );
}

/**
 * The card that follows every capture (PRD 6.2): where the save went, a way to change that, a
 * suggested reminder, and room for a line of context. It leaves by itself after ten seconds unless touched.
 */
export function ReviewCard() {
  const { review } = useCapture();
  if (!review) return null;
  return (
    <CardRise key={review.itemId}>
      <ReviewBody review={review} />
    </CardRise>
  );
}

function ReviewBody({ review }: { review: ReviewState }) {
  const { colors } = useTheme();
  const { library, holdReviewCard, pressReviewChip, addReviewReminder, setReviewNote, finishReview, undoReview } = useCapture();
  const { openReview } = useRemindersApi();

  const chips = reviewChips(review, library.areas);
  const reminder = review.reminder;
  const today = localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const title = reviewTitle(review, library.areas);

  // VoiceOver hears where the save went, and again when Scribe's answer changes it.
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(title);
  }, [title]);

  return (
      <Glass variant="dark" radius={CARD_RADIUS} onTouchStart={holdReviewCard} testID="review-card" style={{ paddingTop: 12, paddingHorizontal: 14, paddingBottom: 6, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {review.thumbUri ? (
            <Image source={{ uri: review.thumbUri }} contentFit="cover" style={{ width: 44, height: 44, borderRadius: 11, backgroundColor: colors.s2 }} />
          ) : (
            <View style={{ width: 44, height: 44, borderRadius: 11, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={typeIcon(review.type)} size={20} color={colors.t2} />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} testID="review-title" style={{ fontSize: 16.5, fontWeight: '600', color: colors.t1 }}>
              {title}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t2 }}>
              {reviewSubtitle(review)}
            </Text>
          </View>
          <CardAction label="Undo" size={14.5} padding={6} onPress={undoReview} testID="review-undo" />
        </View>

        {review.phase === 'saving' ? (
          // Scribe has not answered yet: the chips' places are held.
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {[92, 78, 104].map((width) => (
              <Shimmer key={width} style={{ width, height: layout.chip.height, borderRadius: layout.chip.radius }} />
            ))}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ marginHorizontal: -14, flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: 14, gap: 6 }}>
            {chips.map((chip) => (
              <Chip
                key={chip.key}
                label={chip.label}
                on={chip.on}
                outlined={chip.kind !== 'area'}
                onPress={() => pressReviewChip(chip)}
                testID={chip.kind === 'area' ? chipTestID(library.areas.find((area) => area.id === chip.areaId)?.name ?? chip.key) : `chip-${chip.key}`}
              />
            ))}
          </ScrollView>
        )}

        {reminder ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 54, borderRadius: 16, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.08)', paddingVertical: 4, paddingLeft: 4, paddingRight: 8 }}>
            {/* The row opens the reminder sheet, where the suggestion can be changed before (or after) it is added. */}
            <Press
              onPress={openReview}
              accessibilityRole="button"
              accessibilityLabel={`${reminder.title}, ${reminderWhen(reminder, review.reminderAdded, today)}`}
              accessibilityHint="Opens the reminder’s details"
              testID="review-reminder"
              style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingLeft: 8, paddingRight: 4, borderRadius: 12 }}>
              <Icon name={review.reminderAdded ? 'tick' : 'bell'} size={18} strokeWidth={layout.icon.smallStroke} color={colors.t2} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>
                  {reminder.title}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t2 }}>
                  {reminderWhen(reminder, review.reminderAdded, today)}
                </Text>
              </View>
              <Icon name="chevRight" small color={colors.t3} />
            </Press>
            <Press
              haptic
              onPress={addReviewReminder}
              disabled={review.reminderAdded}
              hitSlop={{ top: 9, bottom: 9, left: 3, right: 3 }}
              accessibilityRole="button"
              accessibilityLabel={review.reminderAdded ? 'Added' : 'Add'}
              accessibilityHint="Adds the suggested reminder"
              accessibilityState={{ disabled: review.reminderAdded }}
              testID="reminder-add"
              style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', backgroundColor: review.reminderAdded ? 'transparent' : colors.t1 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '600', color: review.reminderAdded ? colors.t3 : colors.bg }}>{review.reminderAdded ? 'Added' : 'Add'}</Text>
            </Press>
          </View>
        ) : null}

        <TextInput
          value={review.note}
          onChangeText={setReviewNote}
          onFocus={holdReviewCard}
          onSubmitEditing={finishReview}
          placeholder="Add context (optional)"
          placeholderTextColor={colors.t3}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          returnKeyType="done"
          accessibilityLabel="Add context"
          testID="review-context"
          style={{ height: 46, borderRadius: layout.field.radius, borderCurve: 'continuous', backgroundColor: colors.field, paddingHorizontal: layout.field.paddingX, paddingVertical: 0, fontSize: 15.5, color: colors.t1 }}
        />

        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginTop: -4 }}>
          <CardAction label="Skip" quiet onPress={finishReview} testID="review-skip" />
          <CardAction
            label="Done"
            onPress={() => {
              if (process.env.EXPO_OS === 'ios') void Haptics.selectionAsync();
              finishReview();
            }}
            testID="review-done"
          />
        </View>
      </Glass>
  );
}
