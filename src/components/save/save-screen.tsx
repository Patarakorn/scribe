import { shortDate } from '@scribe/shared/dates';
import { typeLabel } from '@scribe/shared/items';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Share, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Portal } from '@/components/portal';
import { PrimaryButton } from '@/components/primary-button';
import { Article, ARTICLE_SIDE } from '@/components/save/article';
import { useSaveAreas } from '@/components/save/footer';
import { GlassBar } from '@/components/save/glass-bar';
import { PlaybackProvider, usePlayback } from '@/components/save/playback';
import { ProposalCard } from '@/components/save/proposal-card';
import { chipsFor } from '@/lib/ask-logic';
import { useGoToAsk } from '@/lib/routes';
import { useAsk } from '@/providers/ask';
import { ShareMenu } from '@/components/save/share-menu';
import { Viewer } from '@/components/save/viewer';
import { DeckView } from '@/components/save/views/deck';
import { EVENT_SIDE, EventView } from '@/components/save/views/event';
import { LIST_SIDE, ListView } from '@/components/save/views/list';
import { MapView } from '@/components/save/views/map';
import { MediaView } from '@/components/save/views/media';
import { STEPS_SIDE, StepsView } from '@/components/save/views/steps';
import { StepsPlayer } from '@/components/save/views/steps-player';
import { THREAD_SIDE, ThreadView } from '@/components/save/views/thread';
import { TranscriptView } from '@/components/save/views/transcript';
import { Shimmer, ShimmerText } from '@/components/shimmer';
import { offerFactFrom } from '@/lib/fact-offer';
import { useFrame } from '@/lib/frame';
import { dismissKeyboard } from '@/lib/keyboard';
import { saveHeadline, setSaveView, useSave } from '@/lib/save';
import { availableViews, deckOf, eventOf, followOf, openView, SAVE_VIEWS, threadOf, transcriptOf, viewLabel, type SaveDetail, type SaveView } from '@/lib/save-logic';
import { motion } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const BAR_AFTER = 90;
// The transcript, the map and the deck lay themselves out: they have their own scrolling and floating parts.
const SIDES: Record<SaveView, number> = { article: ARTICLE_SIDE, list: LIST_SIDE, thread: THREAD_SIDE, event: EVENT_SIDE, media_only: 0, transcript: 0, map: 0, follow_along: STEPS_SIDE, deck: 0 };
/** A moment that is jumped to lands the Original this far under the top of the screen. */
const ORIGINAL_TOP = 120;

const back = () => (router.canGoBack() ? router.back() : router.replace('/areas'));

function BackButton() {
  const frame = useFrame();
  return (
    <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
      <CircleButton icon="chevLeft" label="Back" onPress={back} testID="save-back" />
    </View>
  );
}

/** Shown over the save while its article is written again around a changed context note. */
function Rewriting() {
  const { colors } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Rewriting" accessibilityLiveRegion="polite" testID="rewriting" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, opacity: 0.72 }]} />
      <Shimmer style={[StyleSheet.absoluteFill, { opacity: 0.28 }]} />
      <Glass radius={22} style={{ height: 44, paddingHorizontal: 18, justifyContent: 'center' }}>
        <ShimmerText style={{ fontSize: 15.5, fontWeight: '600' }}>Rewriting…</ShimmerText>
      </Glass>
    </View>
  );
}

function Opened({ detail, startView, startAt }: { detail: SaveDetail; startView: SaveView | null; startAt: number | null }) {
  const { colors, reduceMotion } = useTheme();
  const playback = usePlayback();
  const frame = useFrame();
  const toast = useToast();
  const userId = useAuth().session?.user.id;
  const ask = useAsk();
  const goToAsk = useGoToAsk();
  const { item } = detail;
  const areas = useSaveAreas(item.id);
  const { library } = useCapture();

  // The button on the bar flips between the save's own view and its article for this visit;
  // "Show as…" changes how the save opens from now on.
  const [override, setOverride] = useState<SaveView | null>(startView);
  const [headline, setHeadline] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  /** The save whose original is open full screen: this one, or one source of a combined guide. */
  const [viewing, setViewing] = useState<string | null>(null);
  const [past, setPast] = useState(false);
  /** The step the follow-along player was opened at; null while it is closed. */
  const [following, setFollowing] = useState<number | null>(null);
  const read = useSharedValue(0);

  const views = availableViews(detail);
  const shown = override && views.includes(override) ? override : openView(detail);
  const special = views.find((view) => view !== 'article' && view !== 'media_only');
  const thread = threadOf(detail);
  const event = eventOf(detail);
  const transcript = transcriptOf(detail);
  const follow = followOf(detail);
  const deck = deckOf(detail);
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const originalY = useRef<number | null>(null);
  /** A moment asked for from another view or by the way in: played once the article and its Original are on screen. */
  const waiting = useRef<number | null>(startAt);
  const hasBar = shown !== 'media_only';
  /** The transcript, the map and the deck draw their own page and their own edges. */
  const ownPage = (shown === 'transcript' && transcript !== null) || shown === 'map' || (shown === 'deck' && deck !== null);
  const hasVideo = item.type === 'reel' || item.type === 'video';
  // The other view starts at its top (the scroll view is keyed by the view), so the bar's own state starts over too.
  const flip = (view: SaveView) => {
    // The player belongs to the view it was started in.
    playback.stop();
    originalY.current = null;
    setOverride(view);
    setPast(false);
    read.set(0);
  };
  const other = shown === 'article' ? (special ? { label: viewLabel(special), onPress: () => flip(special) } : undefined) : { label: 'Article', onPress: () => flip('article') };

  // A time in the article plays the video where it sits, under "Original", and brings it into view.
  const showOriginal = () => {
    if (originalY.current !== null) page.current?.scrollTo({ y: Math.max(0, frame.top(116) + originalY.current - frame.top(ORIGINAL_TOP)), animated: !reduceMotion });
  };
  const jump = (seconds: number) => {
    if (shown === 'article') {
      playback.playAt(seconds);
      showOriginal();
      return;
    }
    waiting.current = seconds;
    flip('article');
  };
  const onOriginalLayout = (y: number) => {
    originalY.current = y;
    if (waiting.current === null) return;
    const seconds = waiting.current;
    waiting.current = null;
    playback.playAt(seconds);
    showOriginal();
  };

  const onScroll = (scrolled: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = scrolled.nativeEvent;
    const room = contentSize.height - layoutMeasurement.height;
    read.set(room > 0 ? Math.max(0, Math.min(1, contentOffset.y / room)) : 0);
    setPast(contentOffset.y > BAR_AFTER);
  };
  const progress = useAnimatedStyle(() => ({ transform: [{ scaleX: read.get() }] }));

  const finishHeadline = () => {
    const draft = headline ?? '';
    setHeadline(null);
    dismissKeyboard();
    if (!userId || !draft.trim() || draft.trim() === (item.title ?? '').trim()) return;
    void saveHeadline(userId, item.id, draft).then((ok) => toast.show({ text: ok ? 'Headline saved' : 'Couldn’t save the headline. Try again.' }));
  };

  const share = () => {
    setMenu(false);
    const words = [item.title, item.dek, item.source_url].filter(Boolean).join('\n\n');
    void Share.share({ message: words }).catch(() => undefined);
  };
  const openOriginal = () => {
    setMenu(false);
    // A recording's original is what was said: its transcript.
    if (item.type === 'recording' && views.includes('transcript')) return setOverride('transcript');
    // A video's original is the video in its own app; a page's is the page.
    if (hasVideo && item.source_url) return playback.openOutside();
    if (item.type === 'article' && item.source_url) {
      void WebBrowser.openBrowserAsync(item.source_url).catch(() => toast.show({ text: 'Couldn’t open the original.' }));
      return;
    }
    setViewing(item.id);
  };
  const showAs = (view: SaveView) => {
    setMenu(false);
    playback.stop();
    originalY.current = null;
    setOverride(null);
    setPast(false);
    read.set(0);
    void setSaveView(item.id, view).then((ok) => {
      if (!ok) return toast.show({ text: 'Couldn’t change the view. Try again.' });
      // The same change made twice may be a habit worth one line in Profile (PRD 11).
      if (userId) void offerFactFrom(userId, { kind: 'view', item_id: item.id }, toast.show);
    });
  };

  const side = SIDES[shown];
  const viewed = viewing === item.id ? item : viewing ? library.items.find((entry) => entry.id === viewing) : null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID={`save-${shown}`}>
      {shown === 'map' ? (
        <MapView detail={detail} onPlayAt={jump} />
      ) : shown === 'transcript' && transcript ? (
        <TranscriptView detail={detail} data={transcript} areas={areas} onScroll={onScroll} />
      ) : shown === 'deck' && deck ? (
        <DeckView detail={detail} data={deck} areas={areas} />
      ) : (
        <KeyboardAwareScrollView
          key={shown}
          ref={page}
          onScroll={onScroll}
          scrollEventThrottle={16}
          bottomOffset={40}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: hasBar ? frame.top(116) : 0, paddingHorizontal: side, paddingBottom: frame.bottom(150) }}>
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}>
            {/* Scribe's offer to combine or link sits above the save, in whichever view it opened. */}
            {shown === 'media_only' ? null : <ProposalCard itemId={item.id} />}
            {shown === 'media_only' ? (
              <MediaView detail={detail} areas={areas} onOpenOriginal={() => setViewing(item.id)} />
            ) : shown === 'list' ? (
              <ListView detail={detail} areas={areas} />
            ) : shown === 'follow_along' && follow ? (
              <StepsView detail={detail} data={follow} areas={areas} onStart={setFollowing} />
            ) : shown === 'thread' && thread ? (
              <ThreadView detail={detail} thread={thread} areas={areas} />
            ) : shown === 'event' && event ? (
              <EventView detail={detail} event={event} onOpenOriginal={() => setViewing(item.id)} />
            ) : (
              <Article detail={detail} areas={areas} headlineDraft={headline} onHeadline={setHeadline} onOpenOriginal={openOriginal} onOpenSource={setViewing} onJump={hasVideo ? jump : undefined} onOriginalLayout={onOriginalLayout} />
            )}
          </Animated.View>
        </KeyboardAwareScrollView>
      )}
      {hasBar && !ownPage ? <EdgeFade edge="top" height={frame.top(116)} /> : null}
      {ownPage ? null : <EdgeFade edge="bottom" height={frame.bottom(120)} />}
      {shown === 'article' ? (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: colors.accent, borderTopRightRadius: 2, borderBottomRightRadius: 2, transformOrigin: 'left' }, progress]} />
      ) : null}
      {/* A recording being transcribed again stays readable; its bar says what is happening. */}
      {item.rewriting && !(shown === 'transcript' && item.type === 'recording') ? <Rewriting /> : null}
      <BackButton />
      {hasBar ? (
        <GlassBar
          title={item.title ?? ''}
          shown={views.length > 1 || past || headline !== null}
          other={other}
          onShare={() => setMenu((open) => !open)}
          onDone={headline !== null ? finishHeadline : undefined}
          onAsk={() => {
            ask.store.askAbout(chipsFor({ item: { id: item.id, title: item.title ?? '' } }));
            goToAsk();
          }}
        />
      ) : null}
      {following !== null && follow ? <StepsPlayer detail={detail} data={follow} startAt={following} onClose={() => setFollowing(null)} /> : null}
      {menu ? (
        <Portal>
          <ShareMenu views={views} current={shown} onShare={share} onOpenOriginal={openOriginal} onShowAs={showAs} onClose={() => setMenu(false)} />
        </Portal>
      ) : null}
      {viewing ? (
        <Portal>
          <Viewer
            itemId={viewing}
            title={viewed?.title ?? ''}
            meta={viewed ? `${typeLabel(viewed.type)}, added ${shortDate(new Date(viewed.captured_at), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}` : ''}
            onClose={() => setViewing(null)}
          />
        </Portal>
      ) : null}
    </View>
  );
}

/** One opened save (PRD 6.5 to 7.9). What it shows is chosen by how Scribe read it and by "Show as…". */
export function SaveScreen() {
  const { id, view, at } = useLocalSearchParams<{ id: string; view?: string; at?: string }>();
  // A place's time chip on a map opens the save playing from that moment.
  const startAt = at !== undefined && Number.isFinite(Number(at)) ? Number(at) : null;
  // "All 6 on the map" in Ask opens the save on its map, whatever view it usually opens in.
  const startView = SAVE_VIEWS.find((entry) => entry === view) ?? null;
  const { colors } = useTheme();
  const save = useSave(id);
  const detail = save.data;
  const rewriting = detail?.item.rewriting === true;
  const { refetch } = save;

  // The live feed says when a rewrite has landed; this is the fallback if that message is missed.
  useEffect(() => {
    if (!rewriting) return;
    const timer = setInterval(() => void refetch(), 4000);
    return () => clearInterval(timer);
  }, [rewriting, refetch]);

  if (detail) {
    return (
      <PlaybackProvider url={detail.item.source_url} platform={detail.item.source_platform} duration={detail.item.duration_seconds}>
        <Opened detail={detail} startView={startView} startAt={startAt} />
      </PlaybackProvider>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 40 }}>
      {detail === null ? (
        <>
          <Text style={{ fontSize: 17, color: colors.t3, textAlign: 'center' }}>This save is no longer here.</Text>
          <PrimaryButton label="Back" tone="quiet" onPress={back} />
        </>
      ) : save.isError ? (
        <>
          <Text style={{ fontSize: 17, color: colors.t3, textAlign: 'center' }}>Couldn’t open this save.</Text>
          <PrimaryButton label="Try again" tone="quiet" onPress={() => void refetch()} testID="save-retry" />
        </>
      ) : null}
      <BackButton />
    </View>
  );
}
