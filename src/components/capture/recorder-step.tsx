import { clockLabel } from '@scribe/shared/links';
import { useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { RecordingDot, Waveform } from '@/components/capture/waveform';
import { Chip } from '@/components/chip';
import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { isPretendingOffline, setPretendOffline } from '@/lib/connectivity';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { dismissKeyboard } from '@/lib/keyboard';
import { loop } from '@/lib/motion';
import { recorder } from '@/lib/recorder/engine';
import { attachChoices, statusLabel, type AttachChoice, type NoticeKind } from '@/lib/recorder/recorder-logic';
import { layout, motion, typography } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRecorder } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';

const NOTICE_ICONS: Record<NoticeKind, IconName> = { bg: 'rec', call: 'phone', signal: 'noSignal', battery: 'battery', storage: 'warn', cost: 'battery' };
const FAINT = { '50%': { opacity: 0.35 } } as const;
const BOX = { open: 190, typing: 96 };

function RoundButton({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Press onPress={onPress} haptic accessibilityRole="button" accessibilityLabel={label} testID={testID} style={{ width: 84, alignItems: 'center', gap: 6 }}>
      <View style={{ width: 54, height: 54, borderRadius: 27, marginTop: 8, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} color={colors.t1} />
      </View>
      <Text style={{ fontSize: 12.5, color: colors.t2 }}>{label}</Text>
    </Press>
  );
}

/** Test builds only: stand-ins for losing the connection, for a phone call and for the pickers. */
function TestStrip() {
  const { colors } = useTheme();
  const { attach, clockNow, view } = useRecorder();
  const attachFixture = async (set: 'grocery' | 'pdf' | 'table') => {
    const chosenFor = view?.id;
    const t = clockNow();
    const [file] = await fixtureFiles(set);
    if (file && chosenFor) attach([set === 'grocery' ? { uri: file.uri, fileName: file.name, mimeType: 'image/png' } : { uri: file.uri, fileName: file.name, type: 'document' }], t, chosenFor);
  };
  const [offline, setOffline] = useState(isPretendingOffline());
  const button = (id: string, label: string, onPress: () => void) => (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={id} style={{ flex: 1, minHeight: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 12, color: colors.t3 }}>
        {label}
      </Text>
    </Press>
  );
  return (
    <View style={{ flexDirection: 'row', marginBottom: -14 }}>
      {button('e2e-offline', offline ? 'Test: online' : 'Test: offline', () => {
        setPretendOffline(!offline);
        setOffline(!offline);
      })}
      {button('e2e-interrupt', 'Test: call', () => recorder.interruptForTest())}
      {button('e2e-attach-photo', 'Test: photo', () => void attachFixture('grocery'))}
      {button('e2e-attach-pdf', 'Test: PDF', () => void attachFixture('pdf'))}
      {button('e2e-attach-slides', 'Test: slides', () => void attachFixture('table'))}
    </View>
  );
}

/**
 * The recorder (PRD 8.1), inside the capture sheet: title, "Live" and the clock, the waveform,
 * the transcript so far with typed notes in place, a field for the next note, and Pause, Stop
 * and save, Minimize. Minimizing, or closing the sheet any other way, leaves the recording running.
 */
export function RecorderStep({ onAttach }: { /** One of the ways to attach was chosen (M14): the sheet opens the camera or a picker. */ onAttach?: (key: AttachChoice['key']) => void } = {}) {
  const { colors, reduceMotion } = useTheme();
  const { closeSheet } = useCapture();
  const { view, lines, catching, pause, resume, stop, setTitle, addNote, dismissNotice, canAttach } = useRecorder();
  const [draft, setDraft] = useState('');
  /** The ways to attach are shown in place of the note field while this is on. */
  const [attaching, setAttaching] = useState(false);
  const offerAttach = canAttach && onAttach !== undefined;
  // Add reads what the keyboard last reported, which can be a keystroke ahead of what has been drawn.
  const typed = useRef('');
  const [typing, setTyping] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);

  if (!view) return null;
  const still = view.paused || view.interrupted;
  const add = (text = typed.current) => {
    addNote(text);
    typed.current = '';
    setDraft('');
  };

  return (
    <View testID="recorder" onStartShouldSetResponder={() => typing} onResponderRelease={dismissKeyboard}>
      {view.notice ? (
        <Press
          onPress={dismissNotice}
          accessibilityRole="button"
          accessibilityLabel={view.notice.text}
          accessibilityHint="Dismisses this message"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 12, borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.field, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18)' }}>
          <Icon name={NOTICE_ICONS[view.notice.kind]} small color={colors.accent} />
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 18, color: colors.t1 }}>{view.notice.text}</Text>
        </Press>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: 4 }}>
          <TextInput
            ref={titleField}
            value={view.title}
            onChangeText={setTitle}
            onFocus={() => {
              setTyping(true);
              // The name Scribe gave is selected whole, so typing replaces it. iOS puts the caret where the finger
              // landed just after the field takes focus, so the selection is made once that has happened.
              if (!view.titleEdited) setTimeout(() => titleField.current?.setSelection(0, view.title.length), 120);
            }}
            onBlur={() => setTyping(false)}
            maxLength={120}
            returnKeyType="done"
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            accessibilityLabel="Recording title"
            testID="recorder-title"
            style={{ height: 30, padding: 0, fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1 }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <RecordingDot size={8} color={still ? colors.t3 : colors.red} pulsing={!still && !reduceMotion} />
            <Text testID="recorder-status" style={{ fontSize: 13, color: colors.t2 }}>
              {statusLabel(still)}
            </Text>
          </View>
        </View>
        <Text testID="recorder-clock" accessibilityLabel={`Recorded ${clockLabel(view.clock)}`} style={{ fontSize: 34, fontWeight: '600', letterSpacing: -0.7, fontVariant: ['tabular-nums'], paddingRight: 4, color: colors.t1 }}>
          {clockLabel(view.clock)}
        </Text>
      </View>

      {typing ? (
        <View style={{ height: 12 }} />
      ) : (
        <View testID="recorder-wave" style={{ marginVertical: 12 }}>
          <Waveform levels={view.levels} height={60} bar={4} gap={4} color={colors.t1} />
        </View>
      )}

      <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginHorizontal: 4, marginBottom: 8 }]}>
        Transcript so far
      </Text>
      <ScrollView
        ref={scroll}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: !reduceMotion })}
        showsVerticalScrollIndicator={false}
        style={{ height: typing ? BOX.typing : BOX.open, borderRadius: 18, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.07)' }}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', gap: 10, paddingVertical: 12, paddingHorizontal: 14 }}>
        {lines.map((line) => (
          <View key={line.key} style={{ flexDirection: 'row', gap: 10 }}>
            <Text style={{ width: 42, fontSize: 12, fontVariant: ['tabular-nums'], color: colors.t3, paddingTop: 3 }}>{clockLabel(line.t)}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              {line.note ? <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>Your note</Text> : null}
              {line.attached ? (
                <View testID={`recorder-attached-${line.key}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Icon name="plus" small color={colors.t2} />
                  <Text style={{ fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'], color: colors.t2 }}>{line.text}</Text>
                </View>
              ) : (
                <Text style={{ fontSize: 15, lineHeight: 21, color: line.note ? colors.accent : colors.t1 }}>{line.text}</Text>
              )}
            </View>
          </View>
        ))}
        {catching ? (
          <Animated.Text style={[{ fontSize: 13, color: colors.t3, marginLeft: 52 }, reduceMotion ? null : loop(FAINT, motion.pulse.duration)]}>Catching up…</Animated.Text>
        ) : null}
      </ScrollView>

      {attaching && offerAttach ? (
        // The ways to attach take the note field's place, so the sheet keeps its height.
        <View testID="recorder-attach-choices" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, marginTop: 10 }}>
          {attachChoices().map((choice) => (
            <Press
              key={choice.key}
              onPress={() => {
                setAttaching(false);
                onAttach?.(choice.key);
              }}
              accessibilityRole="button"
              accessibilityLabel={choice.label}
              testID={`attach-${choice.key}`}
              style={{ flex: 1, minWidth: 0, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 8, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.field }}>
              <Icon name={choice.icon} small color={colors.t1} />
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={{ flexShrink: 1, fontSize: 13.5, fontWeight: '500', color: colors.t1 }}>
                {choice.label}
              </Text>
            </Press>
          ))}
          <Press onPress={() => setAttaching(false)} accessibilityRole="button" accessibilityLabel="Cancel" testID="recorder-attach-cancel" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" small color={colors.t2} />
          </Press>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.field, paddingLeft: offerAttach ? 4 : 14, paddingRight: 6, marginTop: 10 }}>
          {offerAttach ? (
            <Press
              onPress={() => {
                dismissKeyboard();
                setAttaching(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Attach"
              accessibilityHint="Adds a photo or a PDF to this recording"
              testID="recorder-attach"
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="plus" color={colors.t1} />
            </Press>
          ) : null}
          <TextInput
            value={draft}
            onChangeText={(text) => {
              typed.current = text;
              setDraft(text);
            }}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            // Return reads the field itself: its text can be ahead of the last change the keyboard reported.
            onSubmitEditing={(event) => (event.nativeEvent.text.trim() ? add(event.nativeEvent.text) : dismissKeyboard())}
            submitBehavior="submit"
            returnKeyType="done"
            placeholder="Type a note"
            placeholderTextColor={colors.t3}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            maxLength={2000}
            accessibilityLabel="Type a note"
            testID="recorder-note-input"
            style={{ flex: 1, height: 44, padding: 0, fontSize: 16, color: colors.t1 }}
          />
          {draft.trim() ? <Chip label="Add" on onPress={() => add()} testID="recorder-note-add" /> : null}
        </View>
      )}

      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', paddingTop: 14, paddingHorizontal: 14 }}>
        <RoundButton icon={view.paused ? 'rec' : 'pause'} label={view.paused ? 'Resume' : 'Pause'} onPress={view.paused ? resume : pause} testID="recorder-pause" />
        <Press onPress={stop} accessibilityRole="button" accessibilityLabel="Stop and save" testID="recorder-stop" style={{ width: 110, alignItems: 'center', gap: 6 }}>
          <View style={{ width: 70, height: 70, borderRadius: 35, boxShadow: `inset 0 0 0 3px ${colors.t1}`, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="stop" size={40} color={colors.red} />
          </View>
          <Text style={{ fontSize: 12.5, color: colors.t2 }}>Stop and save</Text>
        </Press>
        <RoundButton icon="chevDown" label="Minimize" onPress={closeSheet} testID="recorder-minimize" />
      </View>
      {E2E ? <TestStrip /> : null}
    </View>
  );
}
