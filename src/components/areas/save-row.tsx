import { useState } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { RecordingDot } from '@/components/capture/waveform';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Shimmer, ShimmerText } from '@/components/shimmer';
import { Thumb } from '@/components/thumb';
import { SaveLink } from '@/components/zoom-link';
import { rawName } from '@/lib/capture-logic';
import { rowMeta, type ItemRow, type SaveRow as Row } from '@/lib/library-logic';
import { once } from '@/lib/motion';
import { rowClock } from '@/lib/recorder/recorder-logic';
import { motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRecorder } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';

const THUMB = { size: 64, radius: 14 };
// A save that has just been read comes into focus. (The board also blurs it; iOS has no blur filter for views.)
const SETTLE = { from: { opacity: 0.2 }, to: { opacity: 1 } } as const;

const FRAME = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, minHeight: 84, paddingVertical: 10 };

function ReadingRow({ item }: { item: ItemRow }) {
  const { colors } = useTheme();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return (
    <View style={FRAME}>
      <Shimmer style={{ width: THUMB.size, height: THUMB.size, borderRadius: THUMB.radius }} />
      <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
        <ShimmerText style={{ fontSize: 16, fontWeight: '600' }}>Reading…</ShimmerText>
        <Shimmer style={{ height: 10, borderRadius: 5, width: '82%' }} />
        <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.t3 }}>
          {rowMeta(item, 'reading', new Date(), zone)}
        </Text>
      </View>
    </View>
  );
}

/**
 * The recording being made, in the Area picked for it after the first minute (PRD 8.1): a red dot,
 * "Recording…", its title and the clock. A tap opens the recorder. A recording this phone is not
 * making (one being recovered, or made elsewhere) reads like any save being read.
 */
function RecordingRow({ item }: { item: ItemRow }) {
  const { colors, reduceMotion } = useTheme();
  const { view } = useRecorder();
  const { openRecorder } = useCapture();
  if (!view || view.id !== item.id) return <ReadingRow item={item} />;
  const still = view.paused || view.interrupted;
  const clock = rowClock(still, view.clock);
  return (
    <Press onPress={openRecorder} accessibilityRole="button" accessibilityLabel={`Recording, ${view.title}, ${clock}`} accessibilityHint="Opens the recorder" testID="recording-row" style={FRAME}>
      <View style={{ width: THUMB.size, height: THUMB.size, borderRadius: THUMB.radius, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
        <RecordingDot size={16} color={colors.red} pulsing={!still && !reduceMotion} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
          Recording…
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 14, color: colors.t2 }}>
          {view.title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 12.5, fontVariant: ['tabular-nums'], color: colors.t3 }}>
          {clock}
        </Text>
      </View>
      <Icon name="chevRight" small color={colors.t3} />
    </Press>
  );
}

/**
 * One save in an Area's list, in one of five states: being recorded, being read, could not be read,
 * still on this phone, or ready (PRD 6.4). A ready row opens its save. `hint`: what Scribe offers
 * to do with this save (combine it, link a chat), in the words of the card inside (PRD 10.4).
 */
type SaveRowProps = {
  row: Row;
  onRetry: () => void;
  /** The row opens its save, which grows from the row. `when` is asked at the press (a row that swipes). */
  open?: { id: string; when?: () => boolean };
  /** Or the press does something else: the file viewer, the recorder. */
  onOpen?: () => void;
  hint?: string | null;
  /**
   * Choosing several saves (M17): a tap picks the row or lets it go, and never opens it. A row that
   * cannot be picked (still on this phone, being recorded) is drawn faint and does nothing.
   */
  select?: { on: boolean; can: boolean; onToggle: () => void };
  /** Drawn inside a row being picked: it is not a button of its own. */
  bare?: boolean;
};

/** The round tick of a row being picked, as Mail and Photos draw it. */
function SelectMark({ on, testID }: { on: boolean; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View
      testID={testID}
      style={{
        width: 24,
        height: 24,
        borderRadius: 12,
        borderWidth: on ? 0 : 1.6,
        borderColor: colors.t3,
        backgroundColor: on ? colors.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {on ? <Icon name="tick" small color={colors.ink} /> : null}
    </View>
  );
}

export function SaveRow(props: SaveRowProps) {
  const { row, select } = props;
  const { colors } = useTheme();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  if (!select) return <PlainRow {...props} />;
  const { item } = row;
  if (!select.can) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: 0.4 }} pointerEvents="none" accessibilityElementsHidden>
        <View style={{ width: 24 }} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <PlainRow {...props} bare />
        </View>
      </View>
    );
  }
  return (
    <Press
      onPress={select.onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: select.on }}
      accessibilityLabel={item.title ?? rawName(item, zone)}
      testID={`save-${item.id}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <SelectMark on={select.on} testID={select.on ? `selected-${item.id}` : undefined} />
      <View style={{ flex: 1, minWidth: 0 }} pointerEvents="none">
        <PlainRow {...props} bare />
      </View>
      {select.on ? <View pointerEvents="none" style={{ position: 'absolute', left: -20, right: -20, top: 0, bottom: 0, backgroundColor: colors.soft, opacity: 0.35, zIndex: -1 }} /> : null}
    </Press>
  );
}

function PlainRow({ row, onRetry, open, onOpen, hint, bare }: SaveRowProps) {
  const { colors, reduceMotion } = useTheme();
  const { item, kind } = row;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const meta = { fontSize: 12.5, color: colors.t3 };
  const strong = { fontSize: 16, fontWeight: '600' as const, color: colors.t1 };

  // Only a row that was seen being read settles in; rows that arrive ready are simply there.
  const [seen, setSeen] = useState(kind);
  const [settles, setSettles] = useState(false);
  if (kind !== seen) {
    setSeen(kind);
    if (kind === 'ready' && seen === 'reading') setSettles(true);
  }

  const frame = FRAME;

  if (kind === 'recording') return <RecordingRow item={item} />;
  if (kind === 'reading') return <ReadingRow item={item} />;

  if (kind === 'failed') {
    return (
      <View style={frame}>
        <Thumb item={item} {...THUMB} icon="warn" iconColor={colors.red} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={strong}>
            Couldn’t read this
          </Text>
          <Text numberOfLines={1} style={meta}>
            {rawName(item, zone)}
          </Text>
        </View>
        <Press
          onPress={onRetry}
          hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel="Retry"
          style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: colors.s2, justifyContent: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.t1 }}>Retry</Text>
        </Press>
      </View>
    );
  }

  if (kind === 'queued') {
    return (
      <View style={frame}>
        <Thumb item={item} {...THUMB} faint />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={strong}>
            {rawName(item, zone)}
          </Text>
          <Text numberOfLines={1} style={meta}>
            Saved on this iPhone
          </Text>
        </View>
        <View accessible accessibilityRole="image" accessibilityLabel="Waiting to send">
          <Icon name="cloudOff" size={20} color={colors.t3} />
        </View>
      </View>
    );
  }

  return (
    <Animated.View style={settles && !reduceMotion ? once(SETTLE, motion.settle.duration) : null}>
      <SaveLink id={open?.id} when={open?.when}>
        <Press onPress={onOpen} disabled={bare || (!onOpen && !open)} accessibilityRole="button" testID={bare ? undefined : `save-${item.id}`} style={frame}>
          <Thumb item={item} {...THUMB} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={2} style={[strong, { lineHeight: 20 }]}>
              {item.title ?? rawName(item, zone)}
            </Text>
            {item.dek ? (
              <Text numberOfLines={1} style={{ fontSize: 14, color: colors.t2 }}>
                {item.dek}
              </Text>
            ) : null}
            <Text numberOfLines={1} style={meta}>
              {rowMeta(item, kind, new Date(), zone)}
            </Text>
            {hint ? (
              <Text numberOfLines={1} testID={`save-hint-${item.id}`} style={{ fontSize: 12.5, fontWeight: '600', color: colors.accent }}>
                {hint}
              </Text>
            ) : null}
          </View>
        </Press>
      </SaveLink>
    </Animated.View>
  );
}
