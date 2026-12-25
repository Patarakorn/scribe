import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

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

type AnswerActionsProps = {
  copyText: string;
  noted: boolean;
  onNotRight: () => void;
  /** Left out when no save stands behind the answer. */
  onOriginal?: () => void;
};

/** Under a finished answer: say it was wrong, copy its words, or open the original it came from. */
export function AnswerActions({ copyText, noted, onNotRight, onOriginal }: AnswerActionsProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <View testID="answer-actions" style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: -4, marginLeft: -10 }}>
      <Action icon={noted ? 'tick' : undefined} label={noted ? 'Noted' : 'Not right?'} strong={noted} onPress={onNotRight} testID="action-not-right" />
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
  );
}
