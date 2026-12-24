import type { ThreadData } from '@scribe/shared/understand';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Kicker } from '@/components/save/article';
import { SaveFooter } from '@/components/save/footer';
import { Label } from '@/components/save/parts';
import { serif } from '@/lib/fonts';
import type { AreaRow } from '@/lib/library-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { codeSegments, collapsed, threadCaption } from '@/lib/thread-logic';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

export const THREAD_SIDE = 18;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const ANSWER = { fontSize: 16.5, lineHeight: 24.75 } as const;

function Code({ text }: { text: string }) {
  const { colors } = useTheme();
  const toast = useToast();
  const copy = () => {
    void Clipboard.setStringAsync(text).then(() => toast.show({ text: 'Copied' }));
  };
  return (
    <View style={{ backgroundColor: colors.s1, borderRadius: 14, borderCurve: 'continuous', paddingVertical: 10, paddingLeft: 14, paddingRight: 6, flexDirection: 'row', alignItems: 'flex-start' }}>
      <Text selectable style={{ flex: 1, fontFamily: 'Menlo', fontSize: 13, lineHeight: 20.15, color: colors.t1 }}>
        {text}
      </Text>
      <Press onPress={copy} accessibilityRole="button" accessibilityLabel="Copy" testID="copy-code" style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginTop: -6 }}>
        <Icon name="copy" size={18} color={colors.t2} />
      </Press>
    </View>
  );
}

/** One answer. A long one shows its first paragraph, four lines at most, until it is opened. */
function Answer({ text, index }: { text: string; index: number }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const short = collapsed(text);
  return (
    <View style={{ gap: 10 }} testID={`turn-${index}`}>
      {short && !open ? (
        <Text style={[ANSWER, { color: colors.t1 }]} numberOfLines={4}>
          {short}
        </Text>
      ) : (
        codeSegments(text).map((segment, at) =>
          segment.kind === 'code' ? (
            <Code key={at} text={segment.text} />
          ) : (
            <Text key={at} selectable style={[ANSWER, { color: colors.t1 }]}>
              {segment.text}
            </Text>
          ),
        )
      )}
      {short ? (
        <Press
          onPress={() => setOpen((on) => !on)}
          hitSlop={{ top: 12, bottom: 12, right: 12 }}
          accessibilityRole="button"
          accessibilityLabel={open ? 'Show less' : 'Show more'}
          testID={`turn-toggle-${index}`}
          style={{ alignSelf: 'flex-start' }}>
          <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t2 }}>{open ? 'Show less' : 'Show more'}</Text>
        </Press>
      ) : null}
    </View>
  );
}

/** A saved AI chat as a conversation (PRD 7.6): what to take from it, then who said what. */
export function ThreadView({ detail, thread, areas }: { detail: SaveDetail; thread: ThreadData; areas: readonly AreaRow[] }) {
  const { colors } = useTheme();
  return (
    <View testID="thread-view">
      <View style={{ paddingHorizontal: 6 }}>
        <Kicker detail={detail} areas={areas} />
        <Text accessibilityRole="header" style={{ fontFamily: serif.medium, fontSize: 31, lineHeight: 34.1, letterSpacing: -0.37, color: colors.t1, marginTop: 10, marginBottom: 18 }}>
          {detail.item.title}
        </Text>
      </View>
      {thread.takeaways.length > 0 ? (
        <View style={{ backgroundColor: colors.s1, borderRadius: 20, borderCurve: 'continuous', paddingTop: 16, paddingHorizontal: 16, paddingBottom: 14 }} testID="takeaways">
          <Label style={{ marginBottom: 10 }}>Takeaways</Label>
          <View style={{ gap: 8 }}>
            {thread.takeaways.map((line, index) => (
              <View key={index} style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.accent, marginTop: 9 }} />
                <Text selectable style={{ flex: 1, fontSize: 15.5, lineHeight: 22.5, color: colors.t1 }}>
                  {line}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <Text style={{ fontSize: 13, color: colors.t3, textAlign: 'center', marginTop: 24, marginBottom: 14 }} testID="thread-caption">
        {threadCaption(thread.assistant_name, detail.item.captured_at, thread.turns.length, zone())}
      </Text>
      <View style={{ gap: 14, paddingHorizontal: 6 }}>
        {thread.turns.map((turn, index) =>
          turn.role === 'user' ? (
            <View
              key={index}
              testID={`turn-${index}`}
              style={{ alignSelf: 'flex-end', maxWidth: 292, backgroundColor: colors.accent, paddingVertical: 10, paddingHorizontal: 15, borderRadius: 22, borderBottomRightRadius: 6 }}>
              <Text selectable style={{ fontSize: 16, fontWeight: '500', lineHeight: 21.6, color: colors.ink }}>
                {turn.text}
              </Text>
            </View>
          ) : (
            <Answer key={index} text={turn.text} index={index} />
          ),
        )}
      </View>
      <View style={{ paddingHorizontal: 6 }}>
        <SaveFooter itemId={detail.item.id} side={THREAD_SIDE + 6} />
      </View>
    </View>
  );
}
