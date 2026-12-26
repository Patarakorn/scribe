import { dayBefore, eventDateLine, weekdayDate } from '@scribe/shared/reminder-labels';
import type { EventData } from '@scribe/shared/understand';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { AppleMaps } from 'expo-maps';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { SaveFooter } from '@/components/save/footer';
import { Label } from '@/components/save/parts';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { addToCalendar, calendarAccess, requestCalendar } from '@/lib/calendar';
import { calendarDetails, mapsUrl } from '@/lib/event-logic';
import { serif } from '@/lib/fonts';
import { markCalendarAdded, saveEventPlace, setEventReminder, setSuggestion } from '@/lib/save';
import { eventReminder, type SaveDetail } from '@/lib/save-logic';
import { useSignedUrl } from '@/lib/signed-url';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

export const EVENT_SIDE = 18;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const MAP_HEIGHT = 132;

/** The strip of map under the venue. A tap anywhere on it opens Maps. */
function MapStrip({ event, onPress }: { event: EventData; onPress?: () => void }) {
  const { colors } = useTheme();
  const located = event.lat !== null && event.lng !== null;
  return (
    <Press onPress={onPress} disabled={!onPress} flashRadius={0} accessibilityRole="button" accessibilityLabel="Open in Maps" testID="event-map" style={{ height: MAP_HEIGHT, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {located && process.env.EXPO_OS === 'ios' ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <AppleMaps.View
            style={StyleSheet.absoluteFill}
            colorScheme={AppleMaps.MapColorScheme.DARK}
            cameraPosition={{ coordinates: { latitude: event.lat as number, longitude: event.lng as number }, zoom: 15 }}
            uiSettings={{ compassEnabled: false, myLocationButtonEnabled: false, scaleBarEnabled: false, togglePitchEnabled: false }}
            properties={{ selectionEnabled: false }}
          />
        </View>
      ) : null}
      <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 0 2.5px ${colors.bg}, 0 4px 10px rgba(0,0,0,0.5)` }}>
        <Icon name="pin" small color={colors.ink} />
      </View>
    </Press>
  );
}

/** The flyer that was saved, at its own shape. A tap opens it full screen. */
function Flyer({ path, onOpen }: { path: string; onOpen: () => void }) {
  const { colors } = useTheme();
  const source = useSignedUrl('originals', path);
  const [shape, setShape] = useState(2 / 3);
  return (
    <Press onPress={onOpen} accessibilityRole="imagebutton" accessibilityLabel="Open the flyer full screen" testID="event-flyer">
      <Image
        source={source}
        contentFit="cover"
        transition={150}
        accessibilityIgnoresInvertColors
        onLoad={(loaded) => {
          if (loaded.source.width > 0 && loaded.source.height > 0) setShape(loaded.source.width / loaded.source.height);
        }}
        style={{ width: '100%', aspectRatio: shape, borderRadius: 18, backgroundColor: colors.s2 }}
      />
    </Press>
  );
}

type EventViewProps = { detail: SaveDetail; event: EventData; onOpenOriginal: () => void };

/**
 * A saved flyer or invitation as an event card (PRD 7.7): when and where, a map, and the buttons
 * that put it in the calendar, set a reminder for the day before, and open Maps.
 */
export function EventView({ detail, event, onOpenOriginal }: EventViewProps) {
  const { colors } = useTheme();
  const toast = useToast();
  const { added } = useRemindersApi();
  const [asking, setAsking] = useState(false);
  const { item } = detail;
  const itemId = item.id;

  const dateLine = eventDateLine(event.starts_at, event.timezone);
  const entry = calendarDetails(event, zone());
  const inCalendar = Boolean(item.calendar_added_at);
  const reminder = eventReminder(detail);
  const maps = mapsUrl(event);
  const openMaps = maps ? () => void Linking.openURL(maps).catch(() => toast.show({ text: 'Couldn’t open Maps.' })) : undefined;

  // The venue is located on the phone the first time the card opens, then kept with the save.
  // The street address is tried first: a venue's name in front of it often finds nothing.
  const tries = [event.address, event.venue && event.address ? `${event.venue}, ${event.address}` : null, event.venue].filter((entry): entry is string => Boolean(entry));
  const place = tries.join('|');
  const located = event.lat !== null && event.lng !== null;
  useEffect(() => {
    if (located || !place) return;
    let live = true;
    void (async () => {
      for (const query of place.split('|')) {
        const [found] = await Location.geocodeAsync(query).catch(() => []);
        if (!live) return;
        if (found) return void saveEventPlace(itemId, event, found.latitude, found.longitude);
      }
    })();
    return () => {
      live = false;
    };
    // The event itself is new on every read; the place it names is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, place, located]);

  const add = async () => {
    if (!entry) return;
    if (!(await addToCalendar(entry))) {
      toast.show({ text: 'Couldn’t add it to Calendar. Try again.' });
      return;
    }
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void markCalendarAdded(itemId);
    toast.show({ text: 'Added to Calendar' });
  };
  const onAdd = async () => {
    const access = await calendarAccess();
    if (access === 'granted') return add();
    if (access === 'ask') return setAsking(true);
    toast.show({ text: 'Calendar access is off for Scribe.', actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });
  };
  const onContinue = async () => {
    setAsking(false);
    if (await requestCalendar()) await add();
  };

  const onRemind = async () => {
    if (reminder.set) {
      const set = detail.reminders.find((row) => row.created_via === 'suggestion' && row.status === 'open');
      if (set) void setSuggestion(itemId, set.id, false);
      return;
    }
    const result = await setEventReminder(itemId, event);
    if (!result.ok) {
      toast.show({ text: 'Couldn’t set the reminder. Try again.' });
      return;
    }
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    toast.show({ text: 'Reminder set · the day before', durationMs: 5200, actions: [{ label: 'Undo', onPress: () => void result.undo() }, added(dayBefore(event.starts_at, event.timezone)?.due_date ?? null)] });
  };

  const flyer = item.original_path && item.original_mime?.startsWith('image/') ? item.original_path : null;

  return (
    <View testID="event-view">
      <View style={{ backgroundColor: colors.s1, borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden' }} testID="event-card">
        <View style={{ paddingTop: 20, paddingHorizontal: 18, paddingBottom: 16, gap: 12 }}>
          <View>
            {event.organizer ? <Label style={{ marginBottom: 8 }}>{event.organizer}</Label> : null}
            <Text accessibilityRole="header" style={{ fontFamily: serif.medium, fontSize: 33, lineHeight: 35.6, letterSpacing: -0.4, color: colors.t1 }} testID="event-title">
              {event.title}
            </Text>
          </View>
          {dateLine ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon name="calendar" size={18} color={colors.accent} />
              <Text style={{ fontSize: 16.5, fontWeight: '600', color: colors.t1 }} testID="event-date">
                {dateLine}
              </Text>
            </View>
          ) : null}
          {event.venue || event.address ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
              <View style={{ marginTop: 2 }}>
                <Icon name="pin" size={18} color={colors.accent} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 16.5, fontWeight: '600', color: colors.t1 }}>{event.venue ?? event.address}</Text>
                {event.venue && event.address ? <Text style={{ fontSize: 13, color: colors.t3 }}>{event.address}</Text> : null}
              </View>
            </View>
          ) : null}
        </View>
        {place ? <MapStrip event={event} onPress={openMaps} /> : null}
        {event.details.length > 0 ? (
          <View style={{ paddingHorizontal: 18, paddingTop: 4 }}>
            {event.details.map((row, index) => (
              <View key={`${row.label}-${index}`} style={{ flexDirection: 'row', gap: 16, paddingVertical: 10, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
                <Text style={{ fontSize: 15, color: colors.t3 }}>{row.label}</Text>
                <Text selectable style={{ flex: 1, fontSize: 15, fontWeight: '500', color: colors.t1, textAlign: 'right' }}>
                  {row.value}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ paddingTop: 10, paddingHorizontal: 14, paddingBottom: 16, gap: 8 }}>
          {entry ? (
            inCalendar ? (
              <PrimaryButton label="In your calendar" icon="tick" tone="off" inert testID="event-calendar" />
            ) : (
              <PrimaryButton label="Add to Calendar" icon="calendar" onPress={() => void onAdd()} testID="event-calendar" />
            )
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {entry ? (
              <PrimaryButton
                label={reminder.set && reminder.due_date ? weekdayDate(reminder.due_date) : 'Remind me'}
                icon={reminder.set ? 'tick' : 'bell'}
                tone="off"
                height={46}
                fontSize={14.5}
                onPress={() => void onRemind()}
                style={{ flex: 1 }}
                testID="event-remind"
              />
            ) : null}
            {openMaps ? <PrimaryButton label="Open in Maps" tone="off" height={46} fontSize={14.5} onPress={openMaps} style={entry ? { width: 130 } : { flex: 1 }} testID="event-maps" /> : null}
          </View>
          {entry && !reminder.set ? <Text style={{ fontSize: 13, color: colors.t3, textAlign: 'center', marginTop: 2 }}>Scribe suggests the day before, at 6 PM.</Text> : null}
        </View>
      </View>
      {flyer ? (
        <View style={{ marginTop: 28 }}>
          <Label style={{ marginBottom: 10 }}>Original</Label>
          <Flyer path={flyer} onOpen={onOpenOriginal} />
        </View>
      ) : null}
      <View style={{ paddingHorizontal: 6 }}>
        <SaveFooter itemId={itemId} side={EVENT_SIDE + 6} />
      </View>
      <Portal>
        <PermissionSheet open={asking} icon="calendar" title="Calendar" line="To add events you save." onClose={() => setAsking(false)} onContinue={() => void onContinue()} />
      </Portal>
    </View>
  );
}
