import { Linking, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Glass } from '@/components/glass';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { SaveLink } from '@/components/zoom-link';
import { useFrame } from '@/lib/frame';
import { approximateNote, placeMapsUrl, placeTimeLabel, type Pin } from '@/lib/map-logic';
import { FADE_OUT, RISE } from '@/lib/motion';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';


type CardProps = {
  pin: Pin;
  /** The kind of save the place came from: it is "the reel" or "the video" in the card's words. */
  itemType: string;
  /** The "Remind me" button: what it says, and whether its reminder is set. */
  reminder: { set: boolean; label: string };
  onRemind: () => void;
  onClose: () => void;
  /** The chip with the moment the video names the place. What it is read as, and what a press does. */
  time?: { label: (time: string) => string; hint?: string; onPress: (seconds: number) => void };
  /**
   * The saves the place came from, newest first: every one on a map of many saves, and on a
   * save's own map the other saves that name the same place. Each opens its save.
   */
  saves?: readonly { title: string; icon: IconName; itemId: string }[];
  /** The three dots: rename, move pin, remove from map. */
  onMore?: () => void;
};

/** One chosen place: what its save says about it, when the video names it, and the ways on from here. */
export function PlaceCard({ pin, itemType, reminder, onRemind, onClose, time, saves = [], onMore }: CardProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const moment = time ? placeTimeLabel(pin.t_seconds, itemType) : null;
  const chip = { height: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: colors.control, flexDirection: 'row', alignItems: 'center', gap: 6 } as const;
  return (
    <Animated.View
      entering={reduceMotion ? undefined : RISE}
      exiting={reduceMotion ? undefined : FADE_OUT}
      style={{ position: 'absolute', left: 10, right: 10, bottom: frame.bottom(98) }}>
      <Glass variant="dark" radius={28} style={{ paddingTop: 16, paddingHorizontal: 16, paddingBottom: 14 }} testID="place-card">
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text accessibilityRole="header" style={{ fontSize: 21, fontWeight: '700', letterSpacing: -0.21, lineHeight: 25.2, color: colors.t1 }} testID="place-card-name">
              {pin.name}
            </Text>
            {pin.neighborhood ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 }}>
                <Icon name="pin" size={13} color={colors.t3} />
                <Text style={{ flex: 1, fontSize: 13, color: colors.t3 }}>{pin.neighborhood}</Text>
              </View>
            ) : null}
          </View>
          {onMore ? (
            <Press
              onPress={onMore}
              accessibilityRole="button"
              accessibilityLabel="Edit place"
              accessibilityHint="Rename it, move its pin or remove it from the map"
              testID="place-card-more"
              style={{ width: 44, height: 44, marginTop: -8, marginRight: -6, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="more" color={colors.t2} />
            </Press>
          ) : null}
          <Press onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" testID="place-card-close" style={{ width: 44, height: 44, marginTop: -8, marginRight: -8, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" color={colors.t2} />
          </Press>
        </View>
        {pin.note ? <Text style={{ marginTop: 10, fontSize: 15.5, lineHeight: 22.5, color: colors.t2 }}>{pin.note}</Text> : null}
        {pin.approximate ? <Text style={{ marginTop: 8, fontSize: 13, color: colors.t3 }}>{approximateNote(itemType)}</Text> : null}
        {(moment && time && pin.t_seconds !== null) || saves.length > 0 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            {moment && time && pin.t_seconds !== null ? (
              <Press
                haptic
                onPress={() => time.onPress(pin.t_seconds ?? 0)}
                hitSlop={{ top: 4, bottom: 4 }}
                accessibilityRole="button"
                accessibilityLabel={time.label(moment)}
                accessibilityHint={time.hint}
                testID="place-card-time"
                style={chip}>
                <Icon name="play" small color={colors.t1} />
                <Text style={[tabular, { fontSize: 14, fontWeight: '500', color: colors.t1 }]}>{moment}</Text>
              </Press>
            ) : null}
            {saves.map((save, index) => (
              <SaveLink key={save.itemId} id={save.itemId}>
                <Press
                  hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  accessibilityLabel={save.title}
                  accessibilityHint="Opens the save"
                  // The first keeps the name it had when a card named one save.
                  testID={index === 0 ? 'place-card-save' : `place-card-save-${index + 1}`}
                  style={[chip, { maxWidth: '100%' }]}>
                  <Icon name={save.icon} small color={colors.t1} />
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, fontWeight: '500', color: colors.t1 }}>
                    {save.title}
                  </Text>
                </Press>
              </SaveLink>
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
          <Press
            onPress={() => void Linking.openURL(placeMapsUrl(pin)).catch(() => toast.show({ text: 'Couldn’t open Maps.' }))}
            accessibilityRole="link"
            accessibilityLabel="Open in Maps"
            testID="place-card-maps"
            style={{ flex: 1, height: 46, borderRadius: 23, backgroundColor: colors.t1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.bg }}>Open in Maps</Text>
          </Press>
          <Press
            haptic
            onPress={onRemind}
            accessibilityRole="button"
            accessibilityLabel={reminder.set ? `Reminder set, ${reminder.label}` : 'Remind me'}
            accessibilityHint={reminder.set ? 'Takes the reminder away' : undefined}
            testID="place-card-remind"
            style={{ flex: 1, height: 46, borderRadius: 23, backgroundColor: colors.control, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Icon name={reminder.set ? 'tick' : 'bell'} small color={colors.t1} />
            <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
              {reminder.label}
            </Text>
          </Press>
        </View>
      </Glass>
    </Animated.View>
  );
}
