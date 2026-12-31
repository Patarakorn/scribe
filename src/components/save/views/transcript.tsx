import { clockLabel } from '@scribe/shared/links';
import type { TranscriptData } from '@scribe/shared/understand';
import { NO_SPEECH } from '@scribe/shared/recording';
import { useMemo, useRef, useState } from 'react';
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import { ActionSheetIOS, Text, TextInput, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import Animated from 'react-native-reanimated';

import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Kicker } from '@/components/save/article';
import { Headline, useEditing, Words } from '@/components/save/editing';
import { SaveFooter } from '@/components/save/footer';
import { savePicture } from '@/components/save/original';
import { Label, Picture, tabular } from '@/components/save/parts';
import { Player, usePlayback } from '@/components/save/playback';
import { ProposalCard } from '@/components/save/proposal-card';
import { useFootBar } from '@/lib/foot-bar';
import { useFrame } from '@/lib/frame';
import { canStartRewrite, draftKey } from '@/lib/edit-logic';
import { dismissKeyboard } from '@/lib/keyboard';
import type { AreaRow } from '@/lib/library-logic';
import { FADE_IN, FADE_OUT } from '@/lib/motion';
import { playerHeight } from '@/lib/player-logic';
import { useReplay } from '@/lib/replay';
import { audioState, barClock, deleteLabel, recoveredLabel, RETRANSCRIBE, RETRANSCRIBE_BUSY, RETRANSCRIBE_TOAST, TRANSCRIPT_ONLY } from '@/lib/replay-logic';
import { deleteAudio, transcribeAgain } from '@/lib/save';
import type { SaveDetail } from '@/lib/save-logic';
import { activeLine, addedLater, attachedTitle, chapterLine, hitLabel, searchHits, splitLine, stepHit, transcriptLines, transcriptRows, type Attached, type Hit, type Line, type TranscriptRow } from '@/lib/transcript-logic';
import { useAuth } from '@/providers/auth';
import { useRecordingId } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

export const TRANSCRIPT_SIDE = 20;
/** The search bar sits under the glass bar; the page starts under both. */
const SEARCH_TOP = 106;
/** How far a toast rises to sit above the playback bar (as on the boards) and above the taller audio bar. */
const PLAYBACK_BAR_LIFT = 76;
const AUDIO_BAR_LIFT = 96;
const PAGE_TOP = 166;
/** A line that is scrolled to lands this far under the top of the screen, clear of the search bar. */
const LINE_TOP = 190;
const MARK = 'rgba(157,168,245,0.34)';

type LineRowProps = { line: Line; index: number; hits: readonly Hit[]; current: number; spoken: boolean; onTime?: (seconds: number) => void; onPlace: (index: number, y: number) => void };

/** One moment of the transcript: its time, which plays the video from there, and what is said. */
function LineRow({ line, index, hits, current, spoken, onTime, onPlace }: LineRowProps) {
  const { colors } = useTheme();
  const parts = splitLine(line.text, index, hits, current);
  return (
    <View onLayout={(event) => onPlace(index, event.nativeEvent.layout.y)} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <TimeButton t={line.t} spoken={spoken} onTime={onTime} />
      {/* In edit mode ("…" › Edit) the line is a field; otherwise it is the words, with what the search found marked. */}
      <Words part={draftKey('line', index)} text={line.text} name={`Line at ${clockLabel(line.t)}`} style={{ fontSize: 17, lineHeight: 25.5, color: colors.t1 }} boxStyle={{ flex: 1, minWidth: 0 }}>
        <Text selectable style={{ flex: 1, minWidth: 0, fontSize: 17, lineHeight: 25.5, color: colors.t1 }} testID={`line-${index}`}>
          {parts.map((part, at) =>
            part.hit ? (
              <Text key={at} style={{ backgroundColor: part.current ? colors.accent : MARK, color: part.current ? colors.ink : colors.t1 }}>
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
        </Text>
      </Words>
    </View>
  );
}

/** A line's time. It plays from there while there is something to play. */
function TimeButton({ t, spoken, onTime }: { t: number; spoken?: boolean; onTime?: (seconds: number) => void }) {
  const { colors } = useTheme();
  const label = <Text style={[tabular, { fontSize: 12.5, fontWeight: spoken ? '600' : '400', color: spoken ? colors.accent : colors.t3 }]}>{clockLabel(t)}</Text>;
  if (!onTime) return <View style={{ width: 50, paddingTop: 4 }}>{label}</View>;
  return (
    <Press onPress={() => onTime(t)} hitSlop={{ top: 10, bottom: 10, left: 8, right: 4 }} accessibilityRole="button" accessibilityLabel={`Play from ${clockLabel(t)}`} testID={`line-time-${t}`} style={{ width: 50, paddingTop: 4 }}>
      {label}
    </Press>
  );
}

/** A note typed during the recording, where it was typed (PRD 8.2). */
function NoteRow({ row, onTime }: { row: TranscriptRow; onTime?: (seconds: number) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <TimeButton t={row.t} onTime={onTime} />
      <View style={{ flex: 1, minWidth: 0, paddingTop: 8, paddingHorizontal: 12, paddingBottom: 9, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.soft }}>
        <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.accent, marginBottom: 2 }}>Your note</Text>
        <Text selectable style={{ fontSize: 17, lineHeight: 25.5, color: colors.accent }}>
          {row.text}
        </Text>
      </View>
    </View>
  );
}

/**
 * Something added to the recording (M14): a photo, a PDF, a note or a voice note. In the
 * transcript it sits where it was attached, with that time; under it, what was added afterwards.
 * A tap opens it.
 */
function AttachedRow({ text, attached, timed, onTime, onOpen }: { text: string; attached: Attached; timed: boolean; onTime?: (seconds: number) => void; onOpen: (itemId: string) => void }) {
  const { colors } = useTheme();
  const title = attachedTitle(attached.label);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      {timed && attached.t !== null ? <TimeButton t={attached.t} onTime={onTime} /> : null}
      <Press
        onPress={() => onOpen(attached.item_id)}
        accessibilityRole="button"
        accessibilityLabel={[text, title, attached.note].filter(Boolean).join(', ')}
        accessibilityHint="Opens it"
        testID={`attached-${attached.item_id}`}
        style={{ flex: 1, minWidth: 0, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.s1 }}>
        {attached.path && attached.bucket ? (
          <Picture bucket={attached.bucket} path={attached.path} position="top" style={{ width: 44, height: 44, borderRadius: 9 }} />
        ) : (
          <View style={{ width: 44, height: 44, borderRadius: 9, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="doc" small color={colors.t2} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={[tabular, { fontSize: 12.5, fontWeight: '600', color: colors.t2 }]}>
            {text}
          </Text>
          {title || attached.note ? (
            <Text numberOfLines={2} style={{ fontSize: 15, lineHeight: 20, color: colors.t1 }}>
              {title || attached.note}
            </Text>
          ) : null}
        </View>
        <Icon name="chevRight" small color={colors.t3} />
      </Press>
    </View>
  );
}

/** Where the recording was interrupted, or a minute could not be heard: said quietly, in its place. */
function GapRow({ row }: { row: TranscriptRow }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <TimeButton t={row.t} />
      <Text style={{ flex: 1, minWidth: 0, fontSize: 14.5, lineHeight: 21, color: colors.t3, paddingTop: 2 }}>{row.text}</Text>
    </View>
  );
}

/** Where a slide came up, in a lecture with slides (M14). A tap opens the slides at that one. */
function SlideMark({ row, onOpen }: { row: TranscriptRow; onOpen?: (slide: number) => void }) {
  const { colors } = useTheme();
  const slide = row.slide ?? 0;
  return (
    <Press
      onPress={() => onOpen?.(slide)}
      disabled={!onOpen}
      accessibilityRole="button"
      accessibilityLabel={row.text}
      accessibilityHint="Opens the slides"
      testID={`transcript-slide-${slide}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 }}>
      <View style={{ width: 50 }} />
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="slides" small color={colors.t3} />
        <Text style={[tabular, { fontSize: 12.5, fontWeight: '600', color: colors.t3 }]}>{row.text}</Text>
        <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
      </View>
    </Press>
  );
}

type TranscriptViewProps = {
  detail: SaveDetail;
  data: TranscriptData;
  areas: readonly AreaRow[];
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Opens something that was added to the recording (M14). */
  onOpenAttached?: (itemId: string) => void;
  /** Opens the slides of a lecture at one slide (M14). */
  onOpenSlide?: (slide: number) => void;
  /** A moment asked for from the slides: its line is brought into view once the lines are laid out. */
  openAt?: number | null;
};

/**
 * A long video as its transcript (PRD 7.5): what it says in short, its chapters, and every line
 * with its time. The search bar finds words in it; a chapter or a time plays the video from there,
 * in the site's own player under the search bar.
 */
export function TranscriptView({ detail, data, areas, onScroll, onOpenAttached, onOpenSlide, openAt = null }: TranscriptViewProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  const playback = usePlayback();
  const { item } = detail;
  const toast = useToast();
  const editing = useEditing().on;
  const lines = useMemo(() => transcriptLines(item.raw_text), [item.raw_text]);
  const rowsShown = useMemo(() => transcriptRows(lines, detail.notes, data.attached, data.slides?.spans), [lines, detail.notes, data.attached, data.slides]);
  const later = addedLater(data.attached, lines.length);
  const openAttached = (itemId: string) => onOpenAttached?.(itemId);

  // A recording plays its own audio for as long as it is kept (PRD 8.4, M10); a video plays in its site's player.
  const recording = item.type === 'recording';
  const audio = audioState(item, detail.segments.some((clip) => clip.path !== null), new Date());
  const replay = useReplay(detail.segments, item.duration_seconds, audio === 'kept');
  const recordingNow = useRecordingId() !== null;
  // A toast sits above whichever bar floats over the foot of the page (the boards lift it 76 over the playback bar;
  // the audio bar has a second line).
  useFootBar(replay ? AUDIO_BAR_LIFT : playback.media ? PLAYBACK_BAR_LIFT : 0);
  const playAt = recording
    ? replay
      ? (seconds: number) => {
          // The microphone and the speaker are not used together: what plays would be recorded.
          if (recordingNow) toast.show({ text: 'Stop recording to play this.' });
          else replay.playAt(seconds);
        }
      : undefined
    : playback.playAt;
  const again = () => {
    toast.show({ text: RETRANSCRIBE_TOAST });
    void transcribeAgain(item.id).then((outcome) => {
      if (outcome === 'busy') toast.show({ text: RETRANSCRIBE_BUSY });
      else if (outcome === 'failed') toast.show({ text: 'Couldn’t start that. Try again.' });
    });
  };
  const userId = useAuth().session?.user.id;
  /** "Delete audio": asked once more first, because the audio cannot be brought back. */
  const removeAudio = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      { title: 'Delete this recording’s audio?', message: 'The transcript stays. The audio cannot be brought back.', options: ['Delete audio', 'Cancel'], destructiveButtonIndex: 0, cancelButtonIndex: 1, userInterfaceStyle: 'dark' },
      (index) => {
        if (index !== 0 || !userId) return;
        replay?.pause();
        void deleteAudio(userId, item.id).then((ok) => toast.show({ text: ok ? 'Audio deleted' : 'Couldn’t delete the audio. Try again.' }));
      },
    );
  const recovered = recoveredLabel(item.recovered_seconds);
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState(0);
  const hits = useMemo(() => searchHits(lines, query), [lines, query]);
  const searching = query.trim().length > 0;

  const scroll = useRef<KeyboardAwareScrollViewRef>(null);
  const page = useRef(0);
  const block = useRef(0);
  const rows = useRef<number[]>([]);

  // A wide video is docked across the page; an upright one stays narrow, so the lines beside it can still be read.
  const upright = playback.media !== null && playback.media.kind !== 'youtube';
  const dockWidth = screen.width - 32;
  const dockSize = upright ? { width: 158, height: 280 } : { width: dockWidth, height: playerHeight('youtube', dockWidth) };
  const dockTop = frame.top(SEARCH_TOP + 52);
  // The page makes room for a docked video, so its top can still be read and a line asked for lands under the video.
  const covered = playback.active && !upright ? dockSize.height + 12 : 0;

  const reveal = (line: number) => {
    const y = rows.current[line];
    if (line < 0 || y === undefined) return;
    scroll.current?.scrollTo({ y: Math.max(0, page.current + block.current + y - frame.top(LINE_TOP) - covered), animated: !reduceMotion });
  };

  const search = (text: string) => {
    setQuery(text);
    setCurrent(0);
    const [first] = searchHits(lines, text);
    if (first) reveal(first.line);
  };
  const step = (direction: 1 | -1) => {
    if (hits.length === 0) return;
    const next = stepHit(current, hits.length, direction);
    setCurrent(next);
    reveal(hits[next].line);
  };
  const clear = () => {
    setQuery('');
    setCurrent(0);
    dismissKeyboard();
  };
  const openChapter = (start: number) => {
    dismissKeyboard();
    playAt?.(start);
    reveal(chapterLine(lines, start));
  };

  const spoken = replay ? (replay.started ? activeLine(lines, replay.position) : -1) : playback.active ? activeLine(lines, playback.current) : -1;
  const length = playback.duration;
  const share = length ? Math.min(100, Math.max(0, (playback.current / length) * 100)) : 0;
  const picture = savePicture(detail);
  /** The line a moment asked for from the slides is on; -1 once it has been shown, or when none was asked for. */
  const wanted = useRef(openAt === null ? -1 : chapterLine(lines, openAt));
  const place = (index: number, y: number) => {
    rows.current[index] = y;
    if (index !== wanted.current) return;
    wanted.current = -1;
    // A frame later, so the blocks above the lines have said where they are too.
    requestAnimationFrame(() => reveal(index));
  };

  return (
    <View style={{ flex: 1 }} testID="transcript-view">
      <KeyboardAwareScrollView
        ref={scroll}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        // A line being edited stays above the keyboard, and so does its caret as the line grows while
        // typing (M12 V14: with the system's own insets, words typed at the end went under the keyboard).
        enabled={editing}
        bottomOffset={40}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: frame.top(PAGE_TOP) + covered, paddingHorizontal: TRANSCRIPT_SIDE, paddingBottom: frame.bottom(replay ? 226 : playback.media || audio === 'gone' ? 190 : 150) }}>
        <View onLayout={(event) => (page.current = event.nativeEvent.layout.y)}>
          {recovered ? (
            <Glass radius={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, marginBottom: 16 }}>
              <Icon name="refresh" small color={colors.accent} />
              <Text style={{ flex: 1, fontSize: 14.5, color: colors.t1 }} testID="recovered-banner">
                {recovered}
              </Text>
            </Glass>
          ) : null}
          <ProposalCard itemId={detail.item.id} />
          <Kicker detail={detail} areas={areas} />
          <Headline title={item.title} style={{ marginTop: 10, marginBottom: 16 }} testID="transcript-headline" />

          {data.summary.length > 0 || data.key_points.length > 0 ? (
            <View style={{ backgroundColor: colors.s1, borderRadius: 20, borderCurve: 'continuous', paddingTop: 16, paddingHorizontal: 16, paddingBottom: 14 }} testID="transcript-summary">
              <Label style={{ marginBottom: 8 }}>Summary</Label>
              <View style={{ gap: 9 }}>
                {data.summary.map((paragraph, index) => (
                  <Text key={index} selectable style={{ fontSize: 15.5, lineHeight: 23.25, color: colors.t1 }}>
                    {paragraph}
                  </Text>
                ))}
              </View>
              {data.key_points.length > 0 ? (
                <View style={{ gap: 7, marginTop: data.summary.length > 0 ? 14 : 0, paddingTop: data.summary.length > 0 ? 12 : 0, borderTopWidth: data.summary.length > 0 ? 1 : 0, borderTopColor: colors.s3 }}>
                  {data.key_points.map((point, index) => (
                    <View key={index} style={{ flexDirection: 'row', gap: 10 }}>
                      <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: colors.accent, marginTop: 8 }} />
                      <Text style={{ flex: 1, fontSize: 14.5, lineHeight: 20.3, color: colors.t2 }}>{point}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          {data.chapters.length > 0 ? (
            <>
              <Label style={{ marginTop: 26, marginBottom: 6 }}>Chapters</Label>
              <View style={{ backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous', paddingVertical: 2, overflow: 'hidden' }} testID="transcript-chapters">
                {data.chapters.map((chapter) => (
                  <Press
                    key={`${chapter.t_start}-${chapter.title}`}
                    onPress={() => openChapter(chapter.t_start)}
                    accessibilityRole="button"
                    accessibilityLabel={`${chapter.title}, play from ${clockLabel(chapter.t_start)}`}
                    testID={`chapter-${chapter.t_start}`}
                    style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, paddingHorizontal: 14, minHeight: 58 }}>
                    <View style={{ height: 28, paddingHorizontal: 9, borderRadius: 14, backgroundColor: colors.s3, justifyContent: 'center', marginTop: 1 }}>
                      <Text style={[tabular, { fontSize: 12.5, fontWeight: '500', color: colors.t1 }]}>{clockLabel(chapter.t_start)}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={{ fontSize: 15.5, fontWeight: '600', lineHeight: 19.4, color: colors.t1 }}>{chapter.title}</Text>
                      {chapter.summary ? <Text style={{ fontSize: 13, lineHeight: 17.5, color: colors.t3 }}>{chapter.summary}</Text> : null}
                    </View>
                  </Press>
                ))}
              </View>
            </>
          ) : null}

          {lines.length > 0 ? (
            <>
              <Label style={{ marginTop: 26, marginBottom: 10 }}>Transcript</Label>
              <View onLayout={(event) => (block.current = event.nativeEvent.layout.y)} style={{ gap: 14 }} testID="transcript-lines">
                {rowsShown.map((row) =>
                  row.kind === 'note' ? (
                    <NoteRow key={row.key} row={row} onTime={playAt} />
                  ) : row.kind === 'gap' ? (
                    <GapRow key={row.key} row={row} />
                  ) : row.kind === 'attached' && row.attached ? (
                    <AttachedRow key={row.key} text={row.text} attached={row.attached} timed onTime={playAt} onOpen={openAttached} />
                  ) : row.kind === 'slide' ? (
                    <SlideMark key={row.key} row={row} onOpen={onOpenSlide} />
                  ) : row.line < 0 ? null : (
                    <LineRow key={row.key} line={lines[row.line]} index={row.line} hits={hits} current={current} spoken={row.line === spoken} onTime={playAt} onPlace={place} />
                  ),
                )}
              </View>
            </>
          ) : recording ? (
            <Text style={{ fontSize: 15.5, lineHeight: 23, color: colors.t3, marginTop: 26 }}>{NO_SPEECH}</Text>
          ) : null}
          {later.length > 0 ? (
            <>
              <Label style={{ marginTop: 26, marginBottom: 10 }}>{lines.length > 0 ? 'Added later' : 'Added'}</Label>
              <View style={{ gap: 10 }} testID="transcript-added">
                {later.map((row) => (
                  <AttachedRow key={row.key} text={row.text} attached={row.attached} timed={false} onOpen={openAttached} />
                ))}
              </View>
            </>
          ) : null}
          <SaveFooter itemId={item.id} side={TRANSCRIPT_SIDE} />
        </View>
      </KeyboardAwareScrollView>
      <EdgeFade edge="top" height={frame.top(170)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />

      <View style={{ position: 'absolute', top: frame.top(SEARCH_TOP), left: 16, right: 16 }}>
        <Glass radius={22} style={{ height: 44, flexDirection: 'row', alignItems: 'center', paddingLeft: 14, paddingRight: 4, gap: 8 }} testID="transcript-search">
          <Icon name="search" small color={colors.t3} />
          <TextInput
            value={query}
            onChangeText={search}
            onSubmitEditing={() => step(1)}
            submitBehavior="submit"
            returnKeyType="search"
            placeholder="Search the transcript"
            placeholderTextColor={colors.t3}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel="Search the transcript"
            testID="transcript-search-input"
            style={{ flex: 1, height: 40, padding: 0, fontSize: 15.5, color: colors.t1 }}
          />
          {searching ? (
            <>
              <Text accessibilityLiveRegion="polite" style={[tabular, { fontSize: 13, color: colors.t3 }]} testID="transcript-search-count">
                {hitLabel(hits.length, current)}
              </Text>
              <Press onPress={() => step(-1)} disabled={hits.length === 0} accessibilityRole="button" accessibilityLabel="Previous match" testID="transcript-search-prev" style={{ minWidth: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ transform: [{ rotate: '180deg' }] }}>
                  <Icon name="chevDown" small color={colors.t1} />
                </View>
              </Press>
              <Press onPress={() => step(1)} disabled={hits.length === 0} accessibilityRole="button" accessibilityLabel="Next match" testID="transcript-search-next" style={{ minWidth: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="chevDown" small color={colors.t1} />
              </Press>
              <Press onPress={clear} accessibilityRole="button" accessibilityLabel="Clear search" testID="transcript-search-clear" style={{ minWidth: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" small color={colors.t3} />
              </Press>
            </>
          ) : null}
        </Glass>
      </View>

      {playback.active ? (
        <Animated.View
          entering={reduceMotion ? undefined : FADE_IN}
          exiting={reduceMotion ? undefined : FADE_OUT}
          style={{ position: 'absolute', top: dockTop, right: 16, ...dockSize, borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: '#000', boxShadow: '0 10px 30px rgba(0,0,0,0.5)' }}
          testID="transcript-dock">
          <Player style={{ flex: 1 }} />
        </Animated.View>
      ) : null}

      {replay ? (
        <View style={{ position: 'absolute', left: 12, right: 12, bottom: frame.bottom(98) }}>
          <Glass radius={24} style={{ paddingVertical: 6, paddingLeft: 6, paddingRight: 14 }} testID="audio-bar">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Press
                onPress={() => (replay.playing || !recordingNow ? replay.toggle() : toast.show({ text: 'Stop recording to play this.' }))}
                accessibilityRole="button"
                accessibilityLabel={replay.playing ? 'Pause' : 'Play'}
                testID={replay.playing ? 'audio-pause' : 'audio-play'}
                style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={replay.playing ? 'pause' : 'play'} color={colors.t1} />
              </Press>
              <View accessible accessibilityLabel={barClock(replay.position, replay.total)} testID="audio-clock" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]}>{clockLabel(Math.floor(replay.position))}</Text>
                <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                  <View style={{ width: `${replay.total ? Math.min(100, (replay.position / replay.total) * 100) : 0}%`, height: 4, borderRadius: 2, backgroundColor: colors.t1 }} />
                </View>
                <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]}>{clockLabel(Math.floor(replay.total))}</Text>
              </View>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2, paddingLeft: 8 }}>
              {/* Audio that is kept has no day to name: the line gives a way to delete it instead. */}
              {item.audio_delete_after ? (
                <Text style={{ fontSize: 12.5, color: colors.t3 }}>{deleteLabel(item.audio_delete_after, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}</Text>
              ) : (
                <Press onPress={removeAudio} hitSlop={{ top: 7, bottom: 7, left: 8, right: 8 }} accessibilityRole="button" accessibilityLabel="Delete audio" testID="delete-audio" style={{ minHeight: 30, justifyContent: 'center' }}>
                  <Text style={{ fontSize: 12.5, fontWeight: '500', color: colors.t3 }}>Delete audio</Text>
                </Press>
              )}
              {/* Not while the lines are being edited: transcribing again replaces them. */}
              <Press onPress={again} disabled={!canStartRewrite(detail, { on: editing })} hitSlop={{ top: 7, bottom: 7, left: 8, right: 8 }} accessibilityRole="button" accessibilityState={{ disabled: !canStartRewrite(detail, { on: editing }), busy: item.rewriting }} testID="retranscribe" style={{ minHeight: 30, paddingHorizontal: 4, justifyContent: 'center' }}>
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: canStartRewrite(detail, { on: editing }) ? colors.t1 : colors.t3 }}>{RETRANSCRIBE}</Text>
              </Press>
            </View>
          </Glass>
        </View>
      ) : recording && audio === 'gone' ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: frame.bottom(102), alignItems: 'center' }}>
          <Glass radius={17} style={{ height: 34, paddingHorizontal: 14, justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, color: colors.t2 }}>{TRANSCRIPT_ONLY}</Text>
          </Glass>
        </View>
      ) : null}

      {playback.media ? (
        <View style={{ position: 'absolute', left: 12, right: 12, bottom: frame.bottom(98) }}>
          <Glass radius={24} style={{ paddingVertical: 6, paddingLeft: 6, paddingRight: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }} testID="transcript-bar">
            <Press
              onPress={playback.toggle}
              accessibilityRole="button"
              accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
              testID="transcript-play"
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={playback.playing ? 'pause' : 'play'} color={colors.t1} />
            </Press>
            {playback.active ? (
              <Press onPress={playback.stop} accessibilityRole="button" accessibilityLabel="Close video" testID="transcript-close-video" style={{ width: 58, height: 36, borderRadius: 7, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" small color={colors.t1} />
              </Press>
            ) : picture ? (
              <Picture bucket={picture.bucket} path={picture.path} style={{ width: 58, height: 36, borderRadius: 7 }} />
            ) : null}
            <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]} testID="transcript-time">
              {clockLabel(playback.current)}
            </Text>
            <View accessible accessibilityLabel={length ? `At ${clockLabel(playback.current)} of ${clockLabel(length)}` : undefined} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
              <View style={{ width: `${share}%`, height: 4, borderRadius: 2, backgroundColor: colors.t1 }} />
            </View>
            {length ? <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]}>{clockLabel(length)}</Text> : null}
          </Glass>
        </View>
      ) : null}
    </View>
  );
}
