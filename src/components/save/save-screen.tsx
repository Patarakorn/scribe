import { shortDate } from '@scribe/shared/dates';
import { typeLabel } from '@scribe/shared/items';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Share, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Portal } from '@/components/portal';
import { PrimaryButton } from '@/components/primary-button';
import { useDeleteSave } from '@/components/save/actions';
import { Article, ARTICLE_SIDE } from '@/components/save/article';
import { ContextNoteSheet } from '@/components/save/context-note-sheet';
import { EditingProvider, HEADLINE_FIELD, type SaveEditing } from '@/components/save/editing';
import { useSaveAreas } from '@/components/save/footer';
import { GlassBar } from '@/components/save/glass-bar';
import { PlaybackProvider, usePlayback } from '@/components/save/playback';
import { ProposalCard } from '@/components/save/proposal-card';
import { chipsFor } from '@/lib/ask-logic';
import { FADE_IN } from '@/lib/motion';
import { useGoToAsk, useOpenSave, useReplaceSave } from '@/lib/routes';
import { useAsk } from '@/providers/ask';
import { SaveMenu } from '@/components/save/save-menu';
import { Viewer } from '@/components/save/viewer';
import { DeckView } from '@/components/save/views/deck';
import { LectureSlides } from '@/components/save/views/lecture-slides';
import { EVENT_SIDE, EventView } from '@/components/save/views/event';
import { LIST_SIDE, ListView } from '@/components/save/views/list';
import { MapView } from '@/components/save/views/map';
import { MediaView } from '@/components/save/views/media';
import { STEPS_SIDE, StepsView } from '@/components/save/views/steps';
import { StepsPlayer } from '@/components/save/views/steps-player';
import { THREAD_SIDE, ThreadView } from '@/components/save/views/thread';
import { TranscriptView } from '@/components/save/views/transcript';
import { Shimmer, ShimmerText } from '@/components/shimmer';
import { failedAddMessage } from '@/lib/adds-logic';
import { offerFactFrom } from '@/lib/fact-offer';
import { useFrame } from '@/lib/frame';
import { dismissKeyboard } from '@/lib/keyboard';
import { canEdit, canStartRewrite, contextToast, draftEdits, fittingDrafts, typedInto, type Drafts } from '@/lib/edit-logic';
import { rewriteContext, rewriteFromOriginal, saveEdits, saveHeadline, setSaveView, useSave } from '@/lib/save';
import { barTabs, chooseTab, headlineChange, makeDefault, menuEntries, shareMessage, shownView, type MenuId, type ViewChange } from '@/lib/save-bar-logic';
import { availableViews, deckOf, eventOf, followOf, lectureSlidesOf, SAVE_VIEWS, threadOf, transcriptOf, type SaveDetail, type SaveView } from '@/lib/save-logic';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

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
  const { library, openAdd, becoming, settleBecoming } = useCapture();
  const openSave = useOpenSave();
  const replaceSave = useReplaceSave();

  // A tab on the bar changes the view for this visit and writes nothing; "Make this the default"
  // in the "…" menu is what changes how the save opens from now on.
  const [override, setOverride] = useState<SaveView | null>(startView);
  const [headline, showHeadline] = useState<string | null>(null);
  /** Edit mode ("…" › Edit): the words Scribe wrote are fields, and this is what was typed into them. */
  const [editing, showEditing] = useState(false);
  const [drafts, showDrafts] = useState<Drafts>({});
  const [active, setActive] = useState<string | null>(null);
  // What is being edited, the moment it changes. Done saves from this and not from what the last
  // render saw: a field can say what it holds (`ended`) and Done can follow in the same breath.
  const held = useRef<{ headline: string | null; on: boolean; drafts: Drafts }>({ headline: null, on: false, drafts: {} });
  const setHeadline = (next: string | null) => {
    held.current.headline = next;
    showHeadline(next);
  };
  const setEditing = (next: boolean) => {
    held.current.on = next;
    showEditing(next);
  };
  const setDrafts = (next: Drafts) => {
    held.current.drafts = next;
    showDrafts(next);
  };
  /** The field that has the keyboard, and Done's wait for it to give the keyboard up. */
  const focused = useRef<string | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Whether the view on screen can be edited, as of the last render that reached the screen. */
  const canNow = useRef(true);
  const [menu, setMenu] = useState(false);
  const [noting, setNoting] = useState(false);
  /** The save whose original is open full screen: this one, or one source of a combined guide. */
  const [viewing, setViewing] = useState<string | null>(null);
  /** The step the follow-along player was opened at; null while it is closed. */
  const [following, setFollowing] = useState<number | null>(null);
  const read = useSharedValue(0);
  const removeSave = useDeleteSave();

  const views = availableViews(detail);
  const shown = shownView(detail, override);
  const { tabs, scrolls } = barTabs(views, shown);
  const thread = threadOf(detail);
  const event = eventOf(detail);
  const transcript = transcriptOf(detail);
  const follow = followOf(detail);
  const deck = deckOf(detail);
  /** A lecture recorded with its slides (M14): the Slides tab shows that deck, with what was said on each slide. */
  const lecture = lectureSlidesOf(detail);
  /** A moment asked for from a slide (it opens the transcript there), and a slide asked for from the transcript. */
  const [moment, setMoment] = useState<number | null>(null);
  const [slideAt, setSlideAt] = useState<number | null>(null);
  const page = useRef<KeyboardAwareScrollViewRef>(null);
  const originalY = useRef<number | null>(null);
  /** A moment asked for from another view or by the way in: played once the article and its Original are on screen. */
  const waiting = useRef<number | null>(startAt);
  /** A plain photo starts at the top of the screen, under the bar. */
  const padded = shown !== 'media_only';
  /** The transcript, the map and the deck draw their own page and their own edges. */
  const ownPage = (shown === 'transcript' && transcript !== null) || shown === 'map' || (shown === 'deck' && (deck !== null || lecture !== null));
  const hasVideo = item.type === 'reel' || item.type === 'video';
  /** Carries out a change of view: what is on screen for this visit, and what, if anything, is stored. */
  const applyView = ({ override: next, write }: ViewChange) => {
    // Another view starts at its top (the scroll view is keyed by the view), and the player belongs to the view it was started in.
    if ((next ?? write ?? shown) !== shown) {
      playback.stop();
      originalY.current = null;
      read.set(0);
    }
    setOverride(next);
    if (!write) return;
    void setSaveView(item.id, write).then((ok) => {
      if (!ok) return toast.show({ text: 'Couldn’t change the view. Try again.' });
      // The same change made twice may be a habit worth one line in Profile (PRD 11).
      if (userId) void offerFactFrom(userId, { kind: 'view', item_id: item.id }, toast.show);
    });
  };
  const flip = (view: SaveView) => applyView(chooseTab(view));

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
  };
  const progress = useAnimatedStyle(() => ({ transform: [{ scaleX: read.get() }] }));

  /** Leaves edit mode and the headline field with nothing kept. */
  const stopEditing = () => {
    if (leaving.current !== null) clearTimeout(leaving.current);
    leaving.current = null;
    focused.current = null;
    setHeadline(null);
    setEditing(false);
    setDrafts({});
    setActive(null);
  };

  // Edit mode ends when the save starts being written again (a context note changed on another
  // phone, the worker picked the save up): the words under the fields are about to be replaced,
  // and the server refuses an edit until they are. Nothing typed is kept: it was typed over
  // words that will not be there.
  // The state is put right while rendering, so no frame shows fields over words that are going;
  // the refs, the keyboard and the line that says why follow in the effect.
  const editable = canEdit(detail, shown);
  if (editing && !editable) {
    showEditing(false);
    showDrafts({});
    showHeadline(null);
    setActive(null);
  }
  useEffect(() => {
    canNow.current = editable;
    if (editable || !held.current.on) return;
    if (leaving.current !== null) clearTimeout(leaving.current);
    leaving.current = null;
    focused.current = null;
    held.current = { headline: null, on: false, drafts: {} };
    dismissKeyboard();
    toast.show({ text: 'Editing stopped. Scribe is rewriting this save.' });
  });

  /** Saves the headline if it was changed, and the words if edit mode was on, from what the fields hold. */
  const finish = () => {
    const { headline: titled, on, drafts: typed } = held.current;
    const title = titled === null ? null : headlineChange(item.title, titled);
    // Only what was typed over the words that are still there: see `fittingDrafts`.
    const edits = on ? draftEdits(detail, shown, typed) : null;
    stopEditing();
    dismissKeyboard();
    if (!userId) return;
    // Two writes, side by side. Each one that is refused puts back only what it changed (`headlineBack`, `wordsBack`).
    if (title) void saveHeadline(userId, item.id, title).then((ok) => toast.show({ text: ok ? 'Headline saved' : 'Couldn’t save the headline. Try again.' }));
    if (edits) {
      void saveEdits(userId, item.id, edits).then((ok) => {
        toast.show({ text: ok ? 'Changes saved' : 'Couldn’t save your changes. Try again.' });
        if (ok) return;
        // What was typed is not lost: the fields come back as they were left. A field whose words
        // have changed in the meantime comes back as the save now has it. Not while the save is
        // being written again: there is nothing to type over until it is back.
        if (!canNow.current) return;
        setDrafts(typed);
        setEditing(true);
      });
    }
  };

  /**
   * The bar's Done. A field that has the keyboard is asked to give it up first, and what it then
   * says it holds is what is saved (`ended`): iOS can change the words as the keyboard goes.
   */
  const done = () => {
    if (focused.current === null || leaving.current !== null) return finish();
    // If the field never answers (it has gone, or a keyboard that is not on screen), Done still happens.
    leaving.current = setTimeout(finish, 600);
    dismissKeyboard();
  };
  const ended = (key: string, text: string, was: string) => {
    if (focused.current === key) focused.current = null;
    if (key === HEADLINE_FIELD) {
      if (held.current.headline !== null) setHeadline(text);
    } else if (held.current.on) {
      const now = fittingDrafts(detail, shown, held.current.drafts);
      if (text !== (now[key]?.text ?? was)) setDrafts(typedInto(now, key, text, was));
      // A field that loses the keyboard closes, unless another one has already been opened.
      setActive((open) => (open === key ? null : open));
    }
    if (leaving.current !== null) finish();
  };

  // "Add to this save" on a photo, a PDF, a note or a link makes a new save out of both (M14).
  // When it is written it takes this one's place on screen, as a combined guide does; if the
  // add is undone after that, the save that was here comes back.
  const next = becoming.find((entry) => entry.from === item.id || (entry.undone === true && entry.to === item.id));
  const made = next ? library.items.find((entry) => entry.id === next.to) : undefined;
  const arrived = !next ? null : next.undone ? 'undone' : made?.status === 'ready' ? 'ready' : !made || made.status === 'failed' ? 'failed' : null;
  useEffect(() => {
    if (!next || !arrived) return;
    if (arrived === 'ready') return replaceSave(next.to);
    settleBecoming(next.from);
    if (arrived === 'failed') toast.show(failedAddMessage(next.count));
    else if (next.to === item.id) replaceSave(next.from);
    // Only the new save's writing ending, or its undoing, starts this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrived, next?.to]);

  /** One source of a combined save. A recording opens as itself, so it can be played; anything else opens full screen. */
  const openSource = (id: string) => {
    if (library.items.find((entry) => entry.id === id)?.type === 'recording') openSave(id);
    else setViewing(id);
  };
  /** A save that is a page of another: see `MenuOptions`. */
  const isPage = library.items.find((entry) => entry.id === item.id)?.hidden_in_areas === true;

  const share = () => void Share.share({ message: shareMessage(item) }).catch(() => undefined);
  const openOriginal = () => {
    // A recording's original is what was said: its transcript.
    if (item.type === 'recording' && views.includes('transcript')) return flip('transcript');
    // A video's original is the video in its own app; a page's is the page.
    if (hasVideo && item.source_url) return playback.openOutside();
    if (item.type === 'article' && item.source_url) {
      void WebBrowser.openBrowserAsync(item.source_url).catch(() => toast.show({ text: 'Couldn’t open the original.' }));
      return;
    }
    setViewing(item.id);
  };
  // A note has the save written again, so it waits while the save's words are being edited or
  // the save is already being written again: the menu does not offer it then, and a sheet that
  // was open when that began has its Save off.
  const canNote = canStartRewrite(detail, { on: editing });
  const saveNote = (note: string) => {
    if (!canNote) return;
    void rewriteContext(item.id, note).then((outcome) => {
      const text = contextToast(outcome);
      if (text) toast.show({ text });
    });
  };
  /** What each entry of the "…" menu does. The entries themselves are `MENU` in save-bar-logic.ts. */
  const actions: Record<MenuId, () => void> = {
    original: openOriginal,
    context: () => setNoting(true),
    add: () => openAdd({ id: item.id, edited: item.text_edited }),
    edit: () => {
      stopEditing();
      setEditing(true);
    },
    default: () => applyView(makeDefault(detail, shown)),
    rewrite: () =>
      void rewriteFromOriginal(item.id).then((ok) => {
        if (!ok) toast.show({ text: 'Couldn’t start that. Try again.' });
      }),
    delete: () => {
      // The save leaves at once and the toast offers Undo, as from a list.
      back();
      removeSave(item.id);
    },
  };
  const pick = (id: MenuId) => {
    setMenu(false);
    actions[id]();
  };
  const fields: SaveEditing = {
    headline,
    setHeadline,
    on: editing,
    // A draft is shown only on the words it was typed over.
    drafts: fittingDrafts(detail, shown, drafts),
    setDraft: (key, text, was) => setDrafts(typedInto(fittingDrafts(detail, shown, held.current.drafts), key, text, was)),
    active,
    open: setActive,
    began: (key) => {
      focused.current = key;
    },
    ended,
  };

  const side = SIDES[shown];
  const viewed = viewing === item.id ? item : viewing ? library.items.find((entry) => entry.id === viewing) : null;
  return (
    <EditingProvider value={fields}>
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID={`save-${shown}`}>
      {shown === 'map' ? (
        <MapView detail={detail} onPlayAt={jump} />
      ) : shown === 'transcript' && transcript ? (
        <TranscriptView
          detail={detail}
          data={transcript}
          areas={areas}
          onScroll={onScroll}
          onOpenAttached={openSource}
          openAt={moment}
          onOpenSlide={
            lecture
              ? (slide) => {
                  setMoment(null);
                  setSlideAt(slide);
                  flip('deck');
                }
              : undefined
          }
        />
      ) : shown === 'deck' && deck ? (
        <DeckView detail={detail} data={deck} areas={areas} />
      ) : shown === 'deck' && lecture ? (
        <LectureSlides
          detail={detail}
          slides={lecture}
          areas={areas}
          startAt={slideAt}
          onMoment={(seconds) => {
            setSlideAt(null);
            setMoment(seconds);
            flip('transcript');
          }}
        />
      ) : (
        <KeyboardAwareScrollView
          key={shown}
          ref={page}
          onScroll={onScroll}
          scrollEventThrottle={16}
          bottomOffset={40}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: padded ? frame.top(116) : 0, paddingHorizontal: side, paddingBottom: frame.bottom(150) }}>
          <Animated.View entering={reduceMotion ? undefined : FADE_IN}>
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
              <Article detail={detail} areas={areas} onOpenOriginal={openOriginal} onOpenSource={openSource} onJump={hasVideo ? jump : undefined} onOriginalLayout={onOriginalLayout} />
            )}
          </Animated.View>
        </KeyboardAwareScrollView>
      )}
      {padded && !ownPage ? <EdgeFade edge="top" height={frame.top(116)} /> : null}
      {ownPage ? null : <EdgeFade edge="bottom" height={frame.bottom(120)} />}
      {shown === 'article' ? (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, backgroundColor: colors.accent, borderTopRightRadius: 2, borderBottomRightRadius: 2, transformOrigin: 'left' }, progress]} />
      ) : null}
      {/* A recording being transcribed again stays readable; its bar says what is happening. */}
      {item.rewriting && !(shown === 'transcript' && item.type === 'recording') ? <Rewriting /> : null}
      <BackButton />
      <GlassBar
        tabs={tabs}
        scrolls={scrolls}
        onTab={(view) => {
          if (view === shown) return;
          // A tab opens a view at its top, not at a moment or a slide asked for earlier.
          setMoment(null);
          setSlideAt(null);
          flip(view);
        }}
        onShare={share}
        onAsk={() => {
          ask.store.askAbout(chipsFor({ item: { id: item.id, title: item.title ?? '' } }));
          goToAsk();
        }}
        onMore={() => setMenu(true)}
        onDone={headline !== null || editing ? done : undefined}
      />
      {following !== null && follow ? <StepsPlayer detail={detail} data={follow} startAt={following} onClose={() => setFollowing(null)} /> : null}
      {menu ? (
        <Portal>
          <SaveMenu entries={menuEntries(detail, shown, { page: isPage })} onPick={pick} onClose={() => setMenu(false)} />
        </Portal>
      ) : null}
      <Portal>
        <ContextNoteSheet open={noting} note={item.context_note ?? ''} canSave={canNote} onSave={saveNote} onClose={() => setNoting(false)} />
      </Portal>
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
    </EditingProvider>
  );
}

/** One opened save (PRD 6.5 to 7.9). It opens in the view Scribe read it as, or the one the person made its default; the tabs on the bar show it the other ways. */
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
