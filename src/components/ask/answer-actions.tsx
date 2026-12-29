import * as Clipboard from 'expo-clipboard';
import { MAX_CORRECTION_NOTE_CHARS } from '@scribe/shared/capture';
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const COPIED_MS = 1800;

function Action({ icon, label, onPress, strong = false, testID }: { icon?: IconName; label: string; onPress: () => void; strong?: boolean; testID: string }) {
  const { colors } = useTheme();
  const color = strong ? colors.t2 : colors.t3;
  return (
    <Press onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={testID} style={{ height: layout.minTouch, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {icon ? <Icon name={icon} small color={color} /> : null}
      <Text style={{ fontSize: 13.5, color }}>{label}</Text>
    </Press>
  );
}

/**
 * One line under an answer that was marked not right: what was off about it. Sending is optional;
 * what is sent may become one thing Scribe offers to remember (PRD 11).
 */
function WhatWasOff({ onSend }: { onSend: (note: string) => void }) {
  const { colors } = useTheme();
  const [note, setNote] = useState('');
  const ready = note.trim().length > 0;
  // Return hands over what is in the field itself: the state can be a letter behind a fast typist.
  const send = (typed: string = note) => {
    if (typed.trim()) onSend(typed.trim());
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, marginTop: 2, paddingLeft: 14, paddingRight: 5, borderRadius: 23, backgroundColor: colors.s1 }}>
      <TextInput
        value={note}
        onChangeText={setNote}
        onSubmitEditing={(event) => send(event.nativeEvent.text)}
        placeholder="What was off?"
        placeholderTextColor={colors.t3}
        maxLength={MAX_CORRECTION_NOTE_CHARS}
        returnKeyType="send"
        submitBehavior="blurAndSubmit"
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel="What was off?"
        testID="what-was-off-input"
        style={{ flex: 1, minHeight: layout.minTouch, padding: 0, fontSize: 15.5, color: colors.t1 }}
      />
      <Press
        onPress={() => send()}
        disabled={!ready}
        accessibilityRole="button"
        accessibilityLabel="Send"
        accessibilityState={{ disabled: !ready }}
        testID="what-was-off-send"
        style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: ready ? colors.accent : colors.s2 }}>
        <Icon name="up" small color={ready ? colors.ink : colors.t3} />
      </Press>
    </View>
  );
}

type AnswerActionsProps = {
  copyText: string;
  noted: boolean;
  onNotRight: () => void;
  /** What the person typed under "What was off?". */
  onWhatWasOff?: (note: string) => void;
  /** Left out when no save stands behind the answer. */
  onOriginal?: () => void;
};

/** Under a finished answer: say it was wrong, copy its words, or open the original it came from. */
export function AnswerActions({ copyText, noted, onNotRight, onWhatWasOff, onOriginal }: AnswerActionsProps) {
  const [copied, setCopied] = useState(false);
  // The field belongs to the tap that marked the answer: an answer marked on an earlier visit does not ask again.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <View testID="answer-actions">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: -4, marginLeft: -10 }}>
        <Action
          icon={noted ? 'tick' : undefined}
          label={noted ? 'Noted' : 'Not right?'}
          strong={noted}
          onPress={() => {
            setAsking(!noted && Boolean(onWhatWasOff));
            onNotRight();
          }}
          testID="action-not-right"
        />
        <Action
          icon={copied ? 'tick' : 'copy'}
          label={copied ? 'Copied' : 'Copy'}
          strong={copied}
          onPress={() => {
            void Clipboard.setStringAsync(copyText).then(() => setCopied(true));
          }}
          testID="action-copy"
        />
        {onOriginal ? <Action icon="out" label="Original" onPress={onOriginal} testID="action-original" /> : null}
      </View>
      {asking && noted && onWhatWasOff ? (
        <WhatWasOff
          onSend={(note) => {
            setAsking(false);
            onWhatWasOff(note);
          }}
        />
      ) : null}
    </View>
  );
}
