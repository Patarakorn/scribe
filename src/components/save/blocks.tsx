import { clockSeconds } from '@scribe/shared/links';
import type { ArticleBlock } from '@scribe/shared/understand';
import { Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Words } from '@/components/save/editing';
import { Press } from '@/components/press';
import { Picture, tabular } from '@/components/save/parts';
import { draftKey } from '@/lib/edit-logic';
import { serif } from '@/lib/fonts';
import { useTheme } from '@/providers/theme';

const BODY = { fontFamily: serif.regular, fontSize: 18.5 } as const;

/** Called with a moment in seconds: the save plays its video from there. */
type Jump = (seconds: number) => void;

/** A time in a video, as a small chip. It plays the video from there; a recording's chips arrive with recordings (M6). */
function TimeChip({ at, label, height = 32, onJump }: { at: string; label?: string; height?: number; onJump?: Jump }) {
  const { colors } = useTheme();
  const seconds = clockSeconds(at);
  const shape = { alignSelf: 'flex-start' as const, height, paddingHorizontal: 10, borderRadius: height / 2, backgroundColor: label ? colors.s3 : colors.s2, justifyContent: 'center' as const };
  const words = <Text style={[tabular, { fontSize: 13, fontWeight: '500', color: colors.t1 }]}>{label ?? at}</Text>;
  if (!onJump || seconds === null) {
    return (
      <View accessible accessibilityLabel={label ?? `At ${at}`} style={shape}>
        {words}
      </View>
    );
  }
  return (
    <Press haptic onPress={() => onJump(seconds)} hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }} accessibilityRole="button" accessibilityLabel={label ?? `Play from ${at}`} testID={`time-chip-${seconds}`} style={shape}>
      {words}
    </Press>
  );
}

/** `index` is the block's place in the stored article, which is how an edit names it. */
function Block({ block, index, onJump }: { block: ArticleBlock; index: number; onJump?: Jump }) {
  const { colors } = useTheme();
  const part = draftKey('block', index);
  switch (block.type) {
    case 'p':
      return <Words part={part} text={block.text} name="Paragraph" style={[BODY, { lineHeight: 29.6, color: colors.t1 }]} />;
    case 'h':
      return (
        <Words part={part} text={block.text} name="Heading" style={{ fontFamily: serif.semibold, fontSize: 24, lineHeight: 28.8, color: colors.t1 }} boxStyle={{ marginTop: 10 }}>
          <Text accessibilityRole="header" style={{ fontFamily: serif.semibold, fontSize: 24, lineHeight: 28.8, color: colors.t1, marginTop: 14, marginBottom: -4 }}>
            {block.text}
          </Text>
        </Words>
      );
    case 'q':
      return (
        <View style={{ paddingTop: 20, paddingBottom: 18, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.s3, gap: 10 }}>
          <Words part={part} text={block.text} name="Quote" style={{ fontFamily: serif.italic, fontSize: 25, lineHeight: 32, color: colors.t1 }} />
          {block.attribution ? <Text style={{ fontSize: 13, color: colors.t3 }}>{block.attribution}</Text> : null}
        </View>
      );
    case 'img':
      return (
        <View style={{ gap: 8 }}>
          <Picture bucket="derived" path={block.path} label={block.caption ?? undefined} style={{ height: 210, borderRadius: 16, borderCurve: 'continuous' }} />
          {block.caption ? <Text style={{ fontSize: 13, color: colors.t3 }}>{block.caption}</Text> : null}
        </View>
      );
    case 'ts':
      return (
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <TimeChip at={block.at} onJump={onJump} />
          <View style={{ flex: 1, minWidth: 0, gap: 4, paddingTop: 5 }}>
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.t1 }}>{block.title}</Text>
            <Words part={part} text={block.text} name="Note" style={[BODY, { lineHeight: 28.7, color: colors.t1 }]} />
          </View>
        </View>
      );
    case 'place':
      return (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Text style={{ width: 24, fontFamily: serif.italic, fontSize: 30, lineHeight: 34, color: colors.t3 }}>{block.number}</Text>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ fontFamily: serif.semibold, fontSize: 23, lineHeight: 28, color: colors.t1 }}>{block.name}</Text>
            {block.neighborhood ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="pin" size={14} color={colors.t3} />
                <Text style={{ fontSize: 13, color: colors.t3 }}>{block.neighborhood}</Text>
              </View>
            ) : null}
            <Words part={part} text={block.text} name="Note" style={[BODY, { lineHeight: 28.7, color: colors.t1, marginTop: 2 }]} />
          </View>
        </View>
      );
    case 'ex':
      return (
        <View style={{ backgroundColor: colors.s1, borderRadius: 18, borderCurve: 'continuous', paddingTop: 14, paddingRight: 14, paddingBottom: 12, paddingLeft: 16, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '600', color: colors.t1 }}>{block.name}</Text>
            {block.sets ? <Text style={[tabular, { fontSize: 17, fontWeight: '600', color: colors.t1 }]}>{block.sets}</Text> : null}
          </View>
          {block.cue ? <Text style={{ fontSize: 15, lineHeight: 20, color: colors.t2 }}>{block.cue}</Text> : null}
          {block.at ? (
            <View style={{ marginTop: 4 }}>
              <TimeChip at={block.at} label={`Watch at ${block.at}`} height={30} onJump={onJump} />
            </View>
          ) : null}
        </View>
      );
  }
}

/** The body of an article: every kind of block in PRD section 5, in the order Scribe wrote them. With `onJump`, times in a video can be tapped. */
export function Blocks({ blocks, onJump }: { blocks: readonly ArticleBlock[]; onJump?: Jump }) {
  return (
    <View style={{ gap: 18 }}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} index={index} onJump={onJump} />
      ))}
    </View>
  );
}
