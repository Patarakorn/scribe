import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { localDate } from '@scribe/shared/dates';
import { useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';

import { Chip, chipTestID } from '@/components/chip';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Sheet, SheetButton, SheetTitle } from '@/components/sheet';
import { Switch } from '@/components/switch';
import { parseReminder } from '@/lib/reminder-parse';
import {
  canSave,
  dayChips,
  repeatChips,
  setDay,
  setFlagged,
  setRepeat,
  setTime,
  setTitle,
  sheetLabels,
  timeChips,
  toggleArea,
  toggleWeekday,
  weekdayChips,
  type SheetState,
} from '@/lib/reminder-sheet-logic';
import { layout, typography } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRemindersApi, type SheetRequest } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** The small heading over a row of chips. */
function Heading({ children }: { children: string }) {
  const { colors } = useTheme();
  return (
    <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginTop: 16, marginHorizontal: 4, marginBottom: 8 }]}>
      {children}
    </Text>
  );
}

/** "Pick a date" and "Pick a time": a chip with an icon, which shows the chosen value once there is one. */
function PickChip({ icon, label, on, onPress, testID }: { icon: IconName; label: string; on: boolean; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  const height = layout.chip.height;
  return (
    <Press
      haptic
      onPress={onPress}
      hitSlop={{ top: (layout.minTouch - height) / 2, bottom: (layout.minTouch - height) / 2 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      testID={testID}
      style={{ height, paddingHorizontal: layout.chip.paddingX, borderRadius: height / 2, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? colors.soft : colors.field }}>
      <Icon name={icon} small color={on ? colors.accent : colors.t2} />
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: on ? colors.accent : colors.t2 }}>
        {label}
      </Text>
    </Press>
  );
}

/** The time on today's date, for the time wheel. */
function clockDate(time: string | null): Date {
  const date = new Date();
  const [hours, minutes] = (time ?? '09:00').split(':').map(Number);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/** Noon on a calendar day, so the picker shows that day whatever the hour is. */
function dayDate(day: string | null): Date {
  if (!day) return new Date();
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date, 12);
}

const hhmm = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

/** The system's calendar or time wheel, in place of the form while a day or time is being picked. */
function Picker({ mode, sheet, onBack, onDone }: { mode: 'date' | 'time'; sheet: SheetState; onBack: () => void; onDone: (value: string) => void }) {
  const { colors } = useTheme();
  const [value, setValue] = useState(() => (mode === 'date' ? dayDate(sheet.due_date) : clockDate(sheet.due_time)));
  return (
    <View>
      <SheetTitle>{mode === 'date' ? 'Pick a date' : 'Pick a time'}</SheetTitle>
      <DateTimePicker
        value={value}
        mode={mode}
        display={mode === 'date' ? 'inline' : 'spinner'}
        themeVariant="dark"
        // The app writes times as "9:00 AM" everywhere, so the wheel does too.
        locale="en_US"
        accentColor={colors.accent}
        onValueChange={(_event, next) => setValue(next)}
        testID={mode === 'date' ? 'reminder-date-picker' : 'reminder-time-picker'}
      />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
        <SheetButton label="Back" width={110} onPress={onBack} testID="reminder-pick-back" />
        <PrimaryButton label="Done" onPress={() => onDone(mode === 'date' ? localDate(value, zone()) : hhmm(value))} style={{ flex: 1 }} testID="reminder-pick-done" />
      </View>
    </View>
  );
}

type Picking = 'date' | 'time' | null;

function Form({ request, picking, setPicking }: { request: SheetRequest; picking: Picking; setPicking: (next: Picking) => void }) {
  const { colors } = useTheme();
  const { library } = useCapture();
  const { today, closeSheet, submitSheet } = useRemindersApi();
  const [sheet, setSheet] = useState(request.initial);

  // Day and time words are read as the title is typed, for a new reminder only: the title of an
  // existing one is the person's own, and "for Jan 4" in it is not an instruction.
  const reads = sheet.mode === 'new';
  const parsed = reads && sheet.title.trim() ? parseReminder(sheet.title, new Date()) : null;
  const typed = (title: string) => setSheet(setTitle(sheet, title, reads && title.trim() ? parseReminder(title, new Date()) : null));

  const labels = sheetLabels(sheet);
  const days = dayChips(sheet, today);
  const times = timeChips(sheet);
  const weekdays = weekdayChips(sheet);
  const submit = () => canSave(sheet) && submitSheet(sheet, parsed);

  if (picking) {
    return (
      <Picker
        mode={picking}
        sheet={sheet}
        onBack={() => setPicking(null)}
        onDone={(value) => {
          setSheet(picking === 'date' ? setDay(sheet, value) : setTime(sheet, value));
          setPicking(null);
        }}
      />
    );
  }

  return (
    <View>
      <SheetTitle>{labels.heading}</SheetTitle>
      <TextInput
        value={sheet.title}
        onChangeText={typed}
        placeholder="Try “Call the ryokan Saturday 9am”"
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        maxLength={200}
        accessibilityLabel="Reminder"
        testID="reminder-title"
        style={{ height: layout.field.height, borderRadius: layout.field.radius, borderCurve: 'continuous', backgroundColor: colors.field, paddingHorizontal: layout.field.paddingX, paddingVertical: 0, fontSize: 16.5, color: colors.t1 }}
      />

      <Heading>Day</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {days.days.map((chip, index) => (
          <Chip key={chip.day} label={chip.label} on={chip.on} onPress={() => setSheet(setDay(sheet, chip.day))} testID={`reminder-day-${index}`} />
        ))}
        <PickChip icon="calendar" label={days.custom.label} on={days.custom.on} onPress={() => setPicking('date')} testID="reminder-pick-date" />
      </View>

      <Heading>Time</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {times.times.map((chip) => (
          <Chip key={chip.label} label={chip.label} on={chip.on} onPress={() => setSheet(setTime(sheet, chip.time))} testID={`reminder-time-${chip.time ?? 'none'}`} />
        ))}
        <PickChip icon="clock" label={times.custom.label} on={times.custom.on} onPress={() => setPicking('time')} testID="reminder-pick-time" />
      </View>

      <Heading>Repeat</Heading>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {repeatChips(sheet).map((chip) => (
          <Chip key={chip.repeat} label={chip.label} on={chip.on} onPress={() => setSheet(setRepeat(sheet, chip.repeat))} testID={`reminder-repeat-${chip.repeat}`} />
        ))}
      </View>
      {weekdays ? (
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          {weekdays.map((chip) => (
            <Press
              key={chip.weekday}
              haptic
              onPress={() => setSheet(toggleWeekday(sheet, chip.weekday))}
              hitSlop={{ top: 4, bottom: 4 }}
              accessibilityRole="button"
              accessibilityLabel={chip.name}
              accessibilityState={{ selected: chip.on }}
              testID={`reminder-weekday-${chip.name.toLowerCase()}`}
              style={{ flex: 1, height: layout.chip.height, borderRadius: layout.chip.height / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: chip.on ? colors.soft : colors.field }}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: chip.on ? colors.accent : colors.t2 }}>{chip.label}</Text>
            </Press>
          ))}
        </View>
      ) : null}

      {library.areas.length > 0 ? (
        <>
          <Heading>Areas</Heading>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginHorizontal: -16, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
            {library.areas.map((area) => (
              <Chip
                key={area.id}
                label={`${area.emoji} ${area.name}`.trim()}
                on={sheet.areaIds.includes(area.id)}
                onPress={() => setSheet(toggleArea(sheet, area.id))}
                testID={`reminder-${chipTestID(area.name)}`}
              />
            ))}
          </ScrollView>
        </>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 4, marginTop: 8 }}>
        <Text style={{ flex: 1, fontSize: 16, color: colors.t1 }}>Flag it</Text>
        <Switch label="Flag it" value={sheet.flagged} onChange={(flagged) => setSheet(setFlagged(sheet, flagged))} testID="reminder-flag" />
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <SheetButton label="Cancel" width={110} onPress={closeSheet} testID="reminder-cancel" />
        <PrimaryButton label={labels.action} dimmed={!canSave(sheet)} onPress={submit} style={{ flex: 1 }} testID="reminder-save" />
      </View>
    </View>
  );
}

/** The one sheet for a reminder (PRD 6.10): new, details, and the suggestion on the card after a capture. */
export function ReminderSheet() {
  const { sheet, closeSheet } = useRemindersApi();
  // The form is kept while the sheet fades away, so it does not empty on the way out.
  const [last, setLast] = useState<SheetRequest | null>(null);
  if (sheet && sheet !== last) setLast(sheet);
  const shown = sheet ?? last;
  // The step with the system's calendar or time wheel, for the reminder on screen only.
  const [step, setStep] = useState<{ key: number; mode: Picking } | null>(null);
  const picking = shown && step?.key === shown.key ? step.mode : null;
  return (
    // While the wheel or the calendar is up, the sheet stays put: they are dragged themselves.
    <Sheet open={sheet !== null} onClose={closeSheet} still={picking !== null} testID="reminder-sheet" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      {shown ? <Form key={shown.key} request={shown} picking={picking} setPicking={(mode) => setStep({ key: shown.key, mode })} /> : null}
    </Sheet>
  );
}
