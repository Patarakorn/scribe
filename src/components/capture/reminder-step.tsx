import type { SpokenReminder } from '@scribe/shared/capture';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Text, TextInput, View } from 'react-native';

import { RecordingDot } from '@/components/capture/waveform';
import { Chip } from '@/components/chip';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { SheetButton, SheetTitle } from '@/components/sheet';
import { dictationAccess, startDictation, type Dictation } from '@/lib/dictation';
import { E2E } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import {
  canSet,
  cardReminders,
  cardTitle,
  E2E_REMINDER_PHRASE,
  endAction,
  joinHeard,
  DICTATION_OFF,
  outcomeNote,
  REMINDER_STEP,
  reminderLine,
  removedToast,
  silenceFor,
  UNDO_FAILED,
  type EndIntent,
} from '@/lib/reminder-step-logic';
import { removeSpokenReminders, setSpokenReminders } from '@/lib/spoken-reminders';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const FIELD_HEIGHT = 132;

/** A line under the field or the card: why nothing was set, or what Undo did. */
function Note({ text }: { text: string | null }) {
  const { colors } = useTheme();
  if (!text) return null;
  return (
    <Text accessibilityLiveRegion="polite" testID="reminder-note" style={{ fontSize: 14, lineHeight: 19, color: colors.t2, marginTop: 10, marginHorizontal: 4 }}>
      {text}
    </Text>
  );
}
const LINE = 23;

type ReminderStepProps = {
  /**
   * Shows the app's own question before the system's for the microphone and speech recognition,
   * then the system's. True when both were given. The sheet draws it, above itself.
   */
  askDictation: () => Promise<boolean>;
};

/**
 * The Reminder tile (M18). It starts listening at once, with the phone's own dictation: the words
 * arrive in the field, which can be typed in or fixed instead. Once the person stops talking, or
 * taps Set reminder, the words are sent and the card shows every reminder that was set, with
 * Edit and Undo. Without dictation the keyboard comes up.
 */
export function ReminderStep({ askDictation }: ReminderStepProps) {
  const { colors, reduceMotion } = useTheme();
  const toast = useToast();
  const { session } = useAuth();
  const userId = session?.user.id;
  const { setStep, closeSheet } = useCapture();
  const reminders = useRemindersApi();

  const [text, setText] = useState('');
  // Set reminder reads what was last typed or heard, which can be a moment ahead of what is drawn.
  const typed = useRef('');
  const write = (value: string) => {
    typed.current = value;
    setText(value);
  };
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  /** Why nothing was set, or what Undo did: a line in the sheet, which is in front of the toasts. */
  const [note, setNote] = useState<string | null>(null);
  const [made, setMade] = useState<SpokenReminder[] | null>(null);
  const [canDictate, setCanDictate] = useState(false);

  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const dictation = useRef<Dictation | null>(null);
  const intent = useRef<EndIntent>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const quiet = () => {
    if (silence.current) clearTimeout(silence.current);
    silence.current = null;
  };

  // Sending is also read from dictation's callbacks, which were made on an earlier render.
  const busy = useRef(false);
  const send = async (words = typed.current) => {
    if (!userId || !canSet(words) || busy.current) return;
    busy.current = true;
    setSending(true);
    setNote(null);
    const outcome = await setSpokenReminders(userId, words);
    busy.current = false;
    if (!mounted.current) {
      // The sheet was closed while it was being set: the toast says what became of it.
      if (outcome.kind === 'made') toast.show({ text: cardTitle(outcome.reminders.length) });
      return;
    }
    setSending(false);
    setNote(outcomeNote(outcome));
    if (outcome.kind === 'made') {
      haptic('reminderCreated');
      setMade(outcome.reminders);
      // The first reminder with a day is when alerts start to matter: asked once, as elsewhere.
      reminders.added(outcome.reminders[0]?.due_date ?? null);
    } else if (outcome.kind === 'none') field.current?.focus();
  };

  const finish = () => {
    quiet();
    dictation.current = null;
    setListening(false);
    const action = endAction(intent.current, typed.current);
    intent.current = null;
    if (action === 'send') void send();
    else if (action === 'focus') field.current?.focus();
  };

  const listen = () => {
    const before = typed.current;
    intent.current = null;
    setNote(null);
    setListening(true);
    dictation.current = startDictation({
      testPhrase: E2E_REMINDER_PHRASE,
      onText: (heard) => {
        write(joinHeard(before, heard));
        // The last words after a stop were asked for: they start no new wait.
        if (intent.current !== null) return;
        // Once the words stop coming for a moment, the person has stopped talking.
        quiet();
        silence.current = setTimeout(() => {
          intent.current = 'send';
          dictation.current?.stop();
        }, silenceFor(E2E));
      },
      onEnd: () => {
        if (mounted.current) finish();
      },
    });
  };

  /** Stops listening and leaves the words for the person to fix. */
  const pause = (at: 'stop' | 'now') => {
    if (!dictation.current) return;
    quiet();
    intent.current = 'pause';
    if (at === 'now') dictation.current.discard();
    else dictation.current.stop();
  };

  // Opening the step starts listening, or asks first, or brings up the keyboard without dictation.
  useEffect(() => {
    mounted.current = true;
    let live = true;
    void dictationAccess().then(async (access) => {
      if (!live) return;
      setCanDictate(access !== 'unavailable');
      if (access === 'granted') return listen();
      if (access === 'ask' && (await askDictation()) && live) return listen();
      if (live) field.current?.focus();
    });
    return () => {
      live = false;
      mounted.current = false;
      quiet();
      intent.current = 'pause';
      dictation.current?.discard();
      dictation.current = null;
    };
    // Once, when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSet = () => {
    if (!canSet(typed.current)) return;
    if (dictation.current) {
      // The last words are let in first; the end of listening sends them.
      quiet();
      intent.current = 'send';
      dictation.current.stop();
      return;
    }
    void send();
  };

  const onMic = async () => {
    if (dictation.current) return pause('stop');
    const access = await dictationAccess();
    if (access === 'granted' || (access === 'ask' && (await askDictation()))) {
      field.current?.blur();
      return listen();
    }
    setNote(DICTATION_OFF);
  };

  const undo = () => {
    if (!userId || !made) return;
    const ids = made.map((reminder) => reminder.id);
    void removeSpokenReminders(userId, ids).then((result) => {
      if (!mounted.current) return toast.show({ text: result.ok ? removedToast(ids.length) : UNDO_FAILED });
      setNote(result.ok ? removedToast(ids.length) : UNDO_FAILED);
      if (!result.ok) return;
      // Back to the words, so a day or a time that was heard wrong can be fixed and sent again.
      setMade(null);
      setTimeout(() => field.current?.focus(), 50);
    });
  };

  if (made) {
    const shown = cardReminders(made, reminders.rows);
    return (
      <View testID="spoken-card">
        <SheetTitle>{cardTitle(shown.length)}</SheetTitle>
        <View style={{ borderRadius: 18, borderCurve: 'continuous', backgroundColor: colors.field, paddingVertical: 4 }}>
          {shown.map((reminder, index) => (
            <View
              key={reminder.id}
              testID={`spoken-row-${index}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingLeft: 14, paddingRight: 8, paddingVertical: 8, borderTopWidth: index > 0 ? 0.5 : 0, borderTopColor: 'rgba(255,255,255,0.12)' }}>
              <Icon name="bell" small color={colors.accent} />
              <View accessible accessibilityLabel={`${reminder.title}, ${reminderLine(reminder, reminders.today)}`} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text numberOfLines={2} style={{ fontSize: 16, fontWeight: '600', lineHeight: 21, color: colors.t1 }}>
                  {reminder.title}
                </Text>
                <Text style={{ fontSize: 13, lineHeight: 17, color: colors.t2, fontVariant: ['tabular-nums'] }}>{reminderLine(reminder, reminders.today)}</Text>
              </View>
              <Chip label="Edit" size="small" onPress={() => reminders.openEdit(reminder.id)} testID={`spoken-edit-${index}`} />
            </View>
          ))}
        </View>
        <Note text={note} />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <SheetButton label="Undo" width={110} onPress={undo} testID="spoken-undo" />
          <PrimaryButton label="Done" onPress={closeSheet} style={{ flex: 1 }} testID="spoken-done" />
        </View>
      </View>
    );
  }

  const ready = canSet(text) && !sending;
  return (
    <View testID="reminder-step">
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <SheetTitle>{REMINDER_STEP.title}</SheetTitle>
        </View>
        {listening ? (
          <View accessible accessibilityLabel={REMINDER_STEP.listening} testID="reminder-listening" style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 6, paddingRight: 6 }}>
            <RecordingDot size={8} color={colors.accent} pulsing={!reduceMotion} />
            <Text style={{ fontSize: 14, color: colors.t2 }}>{REMINDER_STEP.listening}</Text>
          </View>
        ) : null}
      </View>
      <View>
        <TextInput
          ref={field}
          value={text}
          onChangeText={(value) => {
            write(value);
            setNote(null);
          }}
          // Tapping the field to type or fix a word stops listening, keeping what was heard.
          onFocus={() => pause('now')}
          editable={!sending}
          multiline
          maxLength={1000}
          placeholder={listening ? '' : REMINDER_STEP.placeholder}
          placeholderTextColor={colors.t3}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          textAlignVertical="top"
          accessibilityLabel="Reminder"
          testID="reminder-input"
          style={{
            height: FIELD_HEIGHT,
            borderRadius: 18,
            borderCurve: 'continuous',
            backgroundColor: colors.field,
            paddingLeft: 16,
            paddingRight: canDictate ? 54 : 16,
            paddingTop: 14,
            paddingBottom: 14,
            fontSize: 17,
            lineHeight: LINE,
            color: colors.t1,
          }}
        />
        {canDictate ? (
          <Press
            onPress={() => void onMic()}
            disabled={sending}
            accessibilityRole="button"
            accessibilityLabel={listening ? 'Stop dictating' : 'Dictate'}
            accessibilityState={{ selected: listening, disabled: sending }}
            testID="reminder-mic"
            style={{ position: 'absolute', right: 6, bottom: 6, width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: listening ? colors.soft : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="mic" color={listening ? colors.accent : colors.t2} />
            </View>
          </Press>
        ) : null}
      </View>
      <Note text={note} />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <SheetButton label="Back" width={110} onPress={() => setStep('home')} testID="sheet-back" />
        <PrimaryButton label={sending ? REMINDER_STEP.setting : REMINDER_STEP.set} dimmed={!ready} onPress={onSet} style={{ flex: 1 }} testID="reminder-set" />
      </View>
    </View>
  );
}
