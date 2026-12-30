import { clockLabel } from '@scribe/shared/links';
import type { SlideSaid } from '@scribe/shared/slides';
import type { DeckData, DeckPage } from '@scribe/shared/understand';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { Kicker } from '@/components/save/article';
import { Headline } from '@/components/save/editing';
import { SaveFooter } from '@/components/save/footer';
import { Label, tabular } from '@/components/save/parts';
import { DeckFull } from '@/components/save/views/deck-full';
import { DeckPicturesContext, SlidePicture, thumbOf, useThumbLinks } from '@/components/save/views/deck-pictures';
import { DeckStrip } from '@/components/save/views/deck-strip';
import { ProposalCard } from '@/components/save/proposal-card';
import { countLabel, deckSubLine, fitBox, jumpAnimates, noteRuns, pageAt, pagerLength, picturesToSign, shownSlide, slideRatio, stripWindow } from '@/lib/deck-logic';
import { serif } from '@/lib/fonts';
import { useFootBar } from '@/lib/foot-bar';
import { useFrame } from '@/lib/frame';
import { haptic } from '@/lib/haptics';
import type { AreaRow } from '@/lib/library-logic';
import { FADE_IN, FADE_OUT } from '@/lib/motion';
import { tickActionable } from '@/lib/save';
import type { SaveDetail } from '@/lib/save-logic';
import { layout, typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** Every page starts under the glass bar, as the other views do. */
const PAGE_TOP = 116;
const SUMMARY_SIDE = 24;
const SLIDE_SIDE = 16;
/** The strip's top edge is 154 pt up from the foot of the board and the count pill's is 192: a page's words end above them. */
const OVER_STRIP = 164;
const OVER_COUNT = 204;
const COUNT_BOTTOM = 162;
/** A toast rises this far to sit above the strip, as on the board. */
const STRIP_LIFT = 100;
/** A slide leaves at least this much of its page for its note, however tall its picture is. */
const NOTE_ROOM = 200;
/** How long the pager rests on a page before its full picture is asked for. */
const REST_MS = 160;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * What a page holds under its fixed part. It scrolls only when it is longer than its page (a long
 * note, a Summary with many key points); otherwise it leaves every touch to the pager, so a swipe
 * anywhere turns the page.
 */
function PageScroll({ style, contentContainerStyle, children }: { style?: StyleProp<ViewStyle>; contentContainerStyle?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const [room, setRoom] = useState(0);
  const [content, setContent] = useState(0);
  return (
    <ScrollView
      style={style}
      contentContainerStyle={contentContainerStyle}
      scrollEnabled={room > 0 && content > room + 1}
      // At its end the pager takes over, instead of this page stretching.
      bounces={false}
      showsVerticalScrollIndicator={false}
      scrollsToTop={false}
      onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
      onContentSizeChange={(_, height) => setContent(height)}>
      {children}
    </ScrollView>
  );
}

/**
 * The deck's actionables as the board draws them on the Summary: a tick and the words, a short row
 * each, so the page stays one page. They are the same items as the article's and the list's (a
 * tick here shows there); reminders and editing stay in those views.
 */
function SummaryActionables({ detail }: { detail: SaveDetail }) {
  const { colors } = useTheme();
  const toast = useToast();
  const rows = [...detail.actionables].sort((a, b) => a.ord - b.ord);
  const tick = (id: string) => {
    haptic('tick');
    void tickActionable(detail.item.id, id).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that tick. Try again.' });
    });
  };
  return (
    <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }} testID="deck-actionables">
      {rows.map((entry, index) => (
        <View key={entry.id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: layout.minTouch, paddingLeft: 4, paddingRight: 12 }}>
          <Press
            onPress={() => tick(entry.id)}
            accessibilityRole="checkbox"
            accessibilityLabel={entry.text}
            accessibilityHint="Tick off"
            accessibilityState={{ checked: entry.done }}
            testID={`deck-tick-${index}`}
            style={{ width: layout.minTouch, minHeight: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
            <View
              style={{
                width: layout.tick,
                height: layout.tick,
                borderRadius: layout.tick / 2,
                borderWidth: 1.6,
                borderColor: entry.done ? colors.accent : colors.t3,
                backgroundColor: entry.done ? colors.accent : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              {entry.done ? <Icon name="tick" small color={colors.ink} /> : null}
            </View>
          </Press>
          <Text
            style={{ flex: 1, minWidth: 0, paddingVertical: 6, fontSize: 14.5, lineHeight: 18.1, color: entry.done ? colors.t3 : colors.t1, textDecorationLine: entry.done ? 'line-through' : 'none' }}
            testID={`deck-actionable-${index}`}>
            {entry.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

type SummaryProps = { detail: SaveDetail; data: DeckData; areas: readonly AreaRow[]; count: number; height: number };

/** The page before the first slide: what the deck is, what it says in short, and what to do about it. */
const SummaryPage = memo(function SummaryPage({ detail, data, areas, count, height }: SummaryProps) {
  const { colors } = useTheme();
  const frame = useFrame();
  const { item } = detail;
  return (
    <View style={{ height }} testID="deck-summary">
      <PageScroll style={{ flex: 1 }} contentContainerStyle={{ paddingTop: frame.top(PAGE_TOP), paddingHorizontal: SUMMARY_SIDE, paddingBottom: frame.bottom(OVER_STRIP) }}>
        <ProposalCard itemId={detail.item.id} />
        <Kicker detail={detail} areas={areas} />
        <Headline title={item.title} style={{ marginTop: 10, marginBottom: 6 }} testID="deck-title" />
        <Text style={{ fontSize: typography.caption.fontSize, color: colors.t3, marginBottom: 14 }} testID="deck-sub">
          {deckSubLine(count, item.captured_at, zone())}
        </Text>
        {data.key_points.length > 0 ? (
          <>
            <Label style={{ marginBottom: 8 }}>Key points</Label>
            <View style={{ gap: 6 }} testID="deck-key-points">
              {data.key_points.map((point, index) => (
                <View key={index} style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: colors.accent, marginTop: 10 }} />
                  <Text selectable style={{ flex: 1, fontFamily: serif.regular, fontSize: 16, lineHeight: 22.1, color: colors.t1 }}>
                    {point}
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}
        {detail.actionables.length > 0 ? (
          <>
            <Label style={{ marginTop: 18, marginBottom: 6 }}>Actionables</Label>
            <SummaryActionables detail={detail} />
          </>
        ) : null}
      </PageScroll>
    </View>
  );
});

type SlideProps = { page: DeckPage; n: number; count: number; height: number; width: number; onOpen: (n: number) => void; said?: SlideSaid; onMoment?: (seconds: number) => void };

/**
 * One slide: its picture, which opens full screen, and under it what Scribe wrote about it, with
 * the terms it defines in bold. In a lecture recorded with these slides (M14), what was said
 * while the slide was up comes after that, with the time it came up; the time opens the transcript there.
 */
const SlidePage = memo(function SlidePage({ page, n, count, height, width, onOpen, said, onMoment }: SlideProps) {
  const { colors } = useTheme();
  const frame = useFrame();
  const top = frame.top(PAGE_TOP);
  const cover = frame.bottom(OVER_COUNT);
  // The picture's place is known from the size kept with the page, so nothing moves when it arrives.
  const box = fitBox(slideRatio(page), width - SLIDE_SIDE * 2, Math.max(160, height - top - cover - NOTE_ROOM));
  const runs = noteRuns(page.notes, page.terms);
  return (
    <View style={{ height }} testID={`deck-page-${n}`}>
      <View style={{ paddingTop: top, alignItems: 'center' }}>
        <Press
          onPress={() => onOpen(n)}
          accessibilityRole="imagebutton"
          accessibilityLabel={page.title ? `Slide ${n} of ${count}, ${page.title}` : `Slide ${n} of ${count}`}
          accessibilityHint="Opens the slide full screen"
          testID={`deck-image-${n}`}
          style={{ ...box, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden' }}>
          <SlidePicture page={page} n={n} style={box} />
        </Press>
      </View>
      <PageScroll style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 20, paddingHorizontal: SUMMARY_SIDE, paddingBottom: cover }}>
        <Text selectable style={{ fontFamily: serif.regular, fontSize: typography.article.fontSize, lineHeight: typography.article.lineHeight, color: colors.t1 }} testID={`deck-notes-${n}`}>
          {runs.map((run, index) =>
            run.bold ? (
              <Text key={index} style={{ fontFamily: serif.semibold }}>
                {run.text}
              </Text>
            ) : (
              run.text
            ),
          )}
        </Text>
        {said ? (
          <View style={{ marginTop: 20, gap: 6 }} testID={`deck-said-${n}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Label>What was said</Label>
              <Press
                onPress={() => onMoment?.(said.t)}
                disabled={!onMoment}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                accessibilityRole="button"
                accessibilityLabel={`Open the transcript at ${clockLabel(said.t)}`}
                testID={`deck-said-time-${n}`}>
                <Text style={[tabular, { fontSize: 13, fontWeight: '600', color: colors.accent }]}>{clockLabel(said.t)}</Text>
              </Press>
            </View>
            <Text selectable style={{ fontSize: 15.5, lineHeight: 23, color: colors.t2 }}>
              {said.text}
            </Text>
          </View>
        ) : null}
      </PageScroll>
    </View>
  );
});

/** After the last slide, what every opened save ends with: the saves beside it and its Areas. */
const FooterPage = memo(function FooterPage({ itemId, height }: { itemId: string; height: number }) {
  const frame = useFrame();
  return (
    <View style={{ height }} testID="deck-footer">
      {/* The footer's first section brings its own 38 pt of room above it. */}
      <PageScroll style={{ flex: 1 }} contentContainerStyle={{ paddingTop: frame.top(PAGE_TOP) - 38, paddingHorizontal: SUMMARY_SIDE, paddingBottom: frame.bottom(OVER_COUNT) }}>
        <SaveFooter itemId={itemId} side={SUMMARY_SIDE} />
      </PageScroll>
    </View>
  );
});

/**
 * Lecture slides, a page each (PRD 7.4). A pager that turns one page per swipe: the Summary, then
 * every slide with its note, then the footer. A strip of thumbnails floats over the foot of the
 * page to jump or scrub between slides, a pill above it counts them, and a slide's picture opens
 * full screen to be pinched larger.
 *
 * Sixty slides are sixty-two pages, so only the pages around the open one are mounted, and a
 * picture is asked for only when its page is the open one or next to it.
 *
 * It is also the Slides tab of a lecture recorded with a deck attached (M14). `detail` is then
 * the recording and `data` the deck's pages; `said` is what was said while each slide was up,
 * `onMoment` opens the transcript at a time, and `startAt` is the slide to open on.
 */
type DeckViewProps = { detail: SaveDetail; data: DeckData; areas: readonly AreaRow[]; said?: ReadonlyMap<number, SlideSaid>; onMoment?: (seconds: number) => void; startAt?: number | null };

export function DeckView({ detail, data, areas, said, onMoment, startAt = null }: DeckViewProps) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const screen = useWindowDimensions();
  useFootBar(STRIP_LIFT);

  // A page's number is its place in the deck, so the count and the strip stay right if a page is missing.
  const pages = useMemo(() => [...data.pages].sort((a, b) => a.n - b.n), [data.pages]);
  const count = pages.length;
  const entries = useMemo(() => Array.from({ length: pagerLength(count) }, (_, index) => index), [count]);

  /** One page is as tall as the view. The screen's height stands in until the view has been measured. */
  const [height, setHeight] = useState(screen.height);
  const [page, setPage] = useState(0);
  /** The slide the strip is on while it is scrubbed or coasting. */
  const [scrub, setScrub] = useState<number | null>(null);
  /** The slide open full screen. */
  const [full, setFull] = useState<number | null>(null);

  const pager = useRef<FlatList<number>>(null);
  /** The page a jump is on its way to. Until it lands, what the pager reports on the way is not taken for the open page. */
  const landing = useRef<number | null>(null);
  /** The open page again, for the handlers: they are not made anew on every page, so a scrub keeps the one it started with. */
  const here = useRef(0);
  const turnTo = (to: number) => {
    here.current = to;
    setPage(to);
  };

  // Full pictures are asked for once the pager has rested on a page for a moment, so scrubbing
  // through sixty slides does not ask for sixty of them. The small pictures stand in meanwhile.
  const [rested, setRested] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setRested(page), REST_MS);
    return () => clearTimeout(timer);
  }, [page]);

  const slide = shownSlide(page, count);
  const thumbs = useThumbLinks(pages, stripWindow(scrub ?? slide, count));
  const pictures = useMemo(() => ({ thumbs, near: picturesToSign(rested, count) }), [thumbs, rested, count]);

  const jumpTo = (target: number, glide: boolean) => {
    const to = Math.max(0, Math.min(count + 1, target));
    landing.current = to;
    pager.current?.scrollToOffset({ offset: to * height, animated: glide && jumpAnimates(here.current, to, reduceMotion) });
    turnTo(to);
  };

  // A coasting strip can pass many slides between two frames. What it says is kept and acted on
  // once a frame, so the pager goes to where the strip is now and not through every slide it passed.
  const heard = useRef<{ slide: number; end: boolean } | null>(null);
  const waiting = useRef<number | null>(null);
  const hear = (slide: number, end: boolean) => {
    heard.current = { slide, end };
    if (waiting.current !== null) return;
    waiting.current = requestAnimationFrame(() => {
      waiting.current = null;
      const said = heard.current;
      heard.current = null;
      if (!said) return;
      if (said.slide !== here.current) {
        // One light tick for each slide change, as a picker gives.
        haptic('picked');
        jumpTo(said.slide, false);
      }
      setScrub(said.end ? null : said.slide);
    });
  };
  useEffect(
    () => () => {
      if (waiting.current !== null) cancelAnimationFrame(waiting.current);
    },
    [],
  );

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const at = pageAt(event.nativeEvent.contentOffset.y, height, count);
    if (landing.current !== null) {
      if (at !== landing.current) return;
      landing.current = null;
    }
    if (at !== here.current) turnTo(at);
  };
  /** A finger on the pager, or the pager coming to rest, ends a jump: from here the pager says where it is. */
  const settle = () => {
    landing.current = null;
  };

  // Opened from a slide mark in the transcript: the deck starts on that slide.
  const opening = useRef(startAt);
  useEffect(() => {
    const to = opening.current;
    opening.current = null;
    const place = to === null ? -1 : pages.findIndex((entry) => entry.n === to);
    if (place >= 0) jumpTo(place + 1, false);
    // Once, when the pager is first on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The page stays the open one if the view is measured again at another height.
  const measured = useRef(height);
  useEffect(() => {
    if (measured.current === height) return;
    measured.current = height;
    pager.current?.scrollToOffset({ offset: page * height, animated: false });
  }, [height, page]);

  const renderPage = ({ item: index }: { item: number }) =>
    index === 0 ? (
      <SummaryPage detail={detail} data={data} areas={areas} count={count} height={height} />
    ) : index > count ? (
      <FooterPage itemId={detail.item.id} height={height} />
    ) : (
      <SlidePage page={pages[index - 1]} n={index} count={count} height={height} width={screen.width} onOpen={setFull} said={said?.get(pages[index - 1].n)} onMoment={onMoment} />
    );

  // While the strip is scrubbed it says which slide it is; the pager is a moment behind.
  const label = countLabel(scrub ?? page, count);
  const opened = full === null ? undefined : pages[full - 1];

  return (
    <View
      style={{ flex: 1 }}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.height;
        if (next > 0 && Math.abs(next - height) > 0.5) setHeight(next);
      }}
      testID="deck-view">
      <DeckPicturesContext value={pictures}>
        <FlatList
          ref={pager}
          data={entries}
          keyExtractor={(index) => String(index)}
          renderItem={renderPage}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          pagingEnabled
          onScroll={onScroll}
          scrollEventThrottle={16}
          onScrollBeginDrag={settle}
          onMomentumScrollEnd={settle}
          showsVerticalScrollIndicator={false}
          scrollsToTop={false}
          contentInsetAdjustmentBehavior="never"
          // Two pages either side of the open one are kept ready; the rest of the sixty are not mounted.
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          windowSize={5}
        />
      </DeckPicturesContext>
      <EdgeFade edge="top" height={frame.top(PAGE_TOP)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />

      {label ? (
        <Animated.View
          pointerEvents="none"
          entering={reduceMotion ? undefined : FADE_IN}
          exiting={reduceMotion ? undefined : FADE_OUT}
          style={{ position: 'absolute', left: 0, right: 0, bottom: frame.bottom(COUNT_BOTTOM), alignItems: 'center' }}>
          <Glass fades radius={15} style={{ height: 30, paddingHorizontal: 12, justifyContent: 'center' }}>
            <Text style={[tabular, { fontSize: 13, fontWeight: '600', color: colors.t1 }]} testID="deck-count">
              {label}
            </Text>
          </Glass>
        </Animated.View>
      ) : null}

      <DeckStrip pages={pages} current={slide} scrub={scrub} thumbs={thumbs} onJump={(n) => jumpTo(n, true)} onScrub={(n) => hear(n, false)} onScrubEnd={(n) => hear(n, true)} />

      {opened && full !== null ? (
        <Portal>
          <DeckFull page={opened} n={full} count={count} thumb={thumbOf(thumbs, opened)} onClose={() => setFull(null)} />
        </Portal>
      ) : null}
    </View>
  );
}
