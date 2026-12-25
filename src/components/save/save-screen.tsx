import { shortDate } from '@scribe/shared/dates';
import { typeLabel } from '@scribe/shared/items';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Share, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Portal } from '@/components/portal';
import { PrimaryButton } from '@/components/primary-button';
import { Article, ARTICLE_SIDE } from '@/components/save/article';
import { useSaveAreas } from '@/components/save/footer';
import { GlassBar } from '@/components/save/glass-bar';
import { chipsFor } from '@/lib/ask-logic';
import { useGoToAsk } from '@/lib/routes';
import { useAsk } from '@/providers/ask';
import { ShareMenu } from '@/components/save/share-menu';
import { Viewer } from '@/components/save/viewer';
import { EVENT_SIDE, EventView } from '@/components/save/views/event';
import { LIST_SIDE, ListView } from '@/components/save/views/list';
import { MediaView } from '@/components/save/views/media';
import { THREAD_SIDE, ThreadView } from '@/components/save/views/thread';
import { Shimmer, ShimmerText } from '@/components/shimmer';
import { useFrame } from '@/lib/frame';
import { dismissKeyboard } from '@/lib/keyboard';
import { saveHeadline, setSaveView, useSave } from '@/lib/save';
import { availableViews, eventOf, openView, threadOf, viewLabel, type SaveDetail, type SaveView } from '@/lib/save-logic';
import { motion } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const BAR_AFTER = 90;
const SIDES: Record<SaveView, number> = { article: ARTICLE_SIDE, list: LIST_SIDE, thread: THREAD_SIDE, event: EVENT_SIDE, media_only: 0 };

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

function Opened({ detail }: { detail: SaveDetail }) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const userId = useAuth().session?.user.id;
  const ask = useAsk();
  const goToAsk = useGoToAsk();
  const { item } = detail;
  const areas = useSaveAreas(item.id);

  // The button on the bar flips between the save's own view and its article for this visit;
  // "Show as…" changes how the save opens from now on.
  const [override, setOverride] = useState<SaveView | null>(null);
  const [headline, setHeadline] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [past, setPast] = useState(false);
  const read = useSharedValue(0);

  const views = availableViews(detail);
  const shown = override && views.includes(override) ? override : openView(detail);
  const special = views.find((view) => view !== 'article' && view !== 'media_only');
  const thread = threadOf(detail);
  const event = eventOf(detail);
  const hasBar = shown !== 'media_only';
  // The other view starts at its top (the scroll view is keyed by the view), so the bar's own state starts over too.
  const flip = (view: SaveView) => {
    setOverride(view);
    setPast(false);
    read.set(0);
  };
  const other = shown === 'article' ? (special ? { label: viewLabel(special), onPress: () => flip(special) } : undefined) : { label: 'Article', onPress: () => flip('article') };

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
    if ((item.type === 'reel' || item.type === 'video' || item.type === 'article') && item.source_url) {
      void WebBrowser.openBrowserAsync(item.source_url).catch(() => toast.show({ text: 'Couldn’t open the original.' }));
      return;
    }
    setViewing(true);
  };
  const showAs = (view: SaveView) => {
    setMenu(false);
    setOverride(null);
    setPast(false);
    read.set(0);
    void setSaveView(item.id, view).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t change the view. Try again.' });
    });
  };

  const side = SIDES[shown];
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID={`save-${shown}`}>
      <KeyboardAwareScrollView
        key={shown}
        onScroll={onScroll}
        scrollEventThrottle={16}
        bottomOffset={40}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: hasBar ? frame.top(116) : 0, paddingHorizontal: side, paddingBottom: frame.bottom(150) }}>
        <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}>
          {shown === 'media_only' ? (
            <MediaView detail={detail} areas={areas} onOpenOriginal={() => setViewing(true)} />
          ) : shown === 'list' ? (
            <ListView detail={detail} areas={areas} />
          ) : shown === 'thread' && thread ? (
            <ThreadView detail={detail} thread={thread} areas={areas} />
          ) : shown === 'event' && event ? (
            <EventView detail={detail} event={event} onOpenOriginal={() => setViewing(true)} />
          ) : (
            <Article detail={detail} areas={areas} headlineDraft={headline} onHeadline={setHeadline} onOpenOriginal={openOriginal} />
          )}
        </Animated.View>
      </KeyboardAwareScrollView>
      {hasBar ? <EdgeFade edge="top" height={frame.top(116)} /> : null}
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      {shown === 'article' ? (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: colors.accent, borderTopRightRadius: 2, borderBottomRightRadius: 2, transformOrigin: 'left' }, progress]} />
      ) : null}
      {item.rewriting ? <Rewriting /> : null}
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
      {menu ? (
        <Portal>
          <ShareMenu views={views} current={shown} onShare={share} onOpenOriginal={openOriginal} onShowAs={showAs} onClose={() => setMenu(false)} />
        </Portal>
      ) : null}
      {viewing ? (
        <Portal>
          <Viewer itemId={item.id} title={item.title ?? ''} meta={`${typeLabel(item.type)}, added ${shortDate(new Date(item.captured_at), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}`} onClose={() => setViewing(false)} />
        </Portal>
      ) : null}
    </View>
  );
}

/** One opened save (PRD 6.5 to 7.9). What it shows is chosen by how Scribe read it and by "Show as…". */
export function SaveScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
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

  if (detail) return <Opened detail={detail} />;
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
