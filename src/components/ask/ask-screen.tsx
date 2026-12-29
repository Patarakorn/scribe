import type { StarterChip } from '@scribe/shared/ask';
import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Composer } from '@/components/ask/composer';
import { ContextSheet } from '@/components/ask/context-sheet';
import { Drawer, DRAWER_WIDTH } from '@/components/ask/drawer';
import { Thread, type Original, type ThreadHandle } from '@/components/ask/thread';
import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Glass } from '@/components/glass';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { Viewer } from '@/components/save/viewer';
import { LargeTitle } from '@/components/text';
import { noteWhatWasOff, useStarters } from '@/lib/ask';
import { needsLocation, showsNewChat, startersKey } from '@/lib/ask-logic';
import { firstName } from '@/lib/auth-logic';
import { isOnline, isPretendingOffline, setPretendOffline } from '@/lib/connectivity';
import { shouldOpenDrawer } from '@/lib/drag-logic';
import { E2E } from '@/lib/env';
import { offerFactFrom } from '@/lib/fact-offer';
import { useFrame } from '@/lib/frame';
import { dismissKeyboard } from '@/lib/keyboard';
import { locationAccess, requestLocation } from '@/lib/location';
import { FADE_IN, SETTLE } from '@/lib/motion';
import { useProfile } from '@/lib/profile';
import { useOpenSave } from '@/lib/routes';
import { layout } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const LOGO = require('@/assets/images/logo.png');

/** Gap between the composer and the keyboard, and between the composer and the greeting, on the boards. */
const KEYBOARD_GAP = layout.composer.keyboardGap;
const GREETING_GAP_OPEN = 6;
/** Clear space between the end of the thread and the composer. */
const THREAD_CLEAR = 34;
const HELP = 'What can I ask?';

function StarterButton({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={{ height: layout.chip.height, paddingHorizontal: layout.chip.paddingX, borderRadius: layout.chip.radius, backgroundColor: colors.s1, justifyContent: 'center', maxWidth: '100%' }}>
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>
        {label}
      </Text>
    </Press>
  );
}

/** The Ask tab: the greeting until something is asked, then the conversation, with the composer always at hand. */
export function AskScreen() {
  const { session } = useAuth();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const toast = useToast();
  const { openSheet, library, libraryReady } = useCapture();
  const { store, state, turns, title, busy, userId } = useAsk();
  const profile = useProfile(session?.user.id);
  const openSave = useOpenSave();

  const [contextOpen, setContextOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A swipe right anywhere on Ask pulls the drawer out under the finger.
  const reveal = useSharedValue(0);
  const [pulling, setPulling] = useState(false);
  const openFromPull = () => {
    setPulling(false);
    dismissKeyboard();
    setDrawerOpen(true);
  };
  const pullDrawer = Gesture.Pan()
    .enabled(!drawerOpen)
    .maxPointers(1)
    .activeOffsetX(16)
    .failOffsetY([-12, 12])
    .onStart(() => {
      scheduleOnRN(setPulling, true);
    })
    .onUpdate((event) => {
      reveal.set(Math.min(1, Math.max(0, event.translationX / DRAWER_WIDTH)));
    })
    .onEnd((event) => {
      if (shouldOpenDrawer(event.translationX, event.velocityX, DRAWER_WIDTH)) scheduleOnRN(openFromPull);
      else
        reveal.set(
          withSpring(0, SETTLE, () => {
            scheduleOnRN(setPulling, false);
          }),
        );
    });
  /** The question waiting while Scribe says why it wants the location. */
  const [locationFor, setLocationFor] = useState<string | null>(null);
  const [original, setOriginal] = useState<Original | null>(null);
  const [away, setAway] = useState(false);
  const [composerHeight, setComposerHeight] = useState<number>(layout.composer.minHeight);
  const [offline, setOffline] = useState(isPretendingOffline());
  const thread = useRef<ThreadHandle>(null);

  const composerBottom = frame.bottom(layout.composer.bottom);
  const { height, progress } = useReanimatedKeyboardAnimation();

  // The composer rides the keyboard's own frame and stops 10 pt above it.
  const composerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: height.get() + progress.get() * (composerBottom - KEYBOARD_GAP) }],
  }));
  // The greeting stays centred in the space that is left, so it moves half as far.
  const greetingStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (height.get() + progress.get() * (composerBottom - GREETING_GAP_OPEN)) / 2 }],
  }));

  const hasThread = turns.length > 0 || state.opening;
  const hasSaves = library.items.length > 0;
  // Asked for again when the newest read save changes, so the first save's questions arrive with it.
  const madeFrom = libraryReady ? startersKey(library.items) : null;
  const starters = useStarters(userId, madeFrom);

  // The name is shown once the profile has answered, so it never flickers from one name to another.
  const greetingReady = !profile.isPending;
  const name = firstName(profile.data?.display_name, session?.user.email);

  const ask = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    dismissKeyboard();
    // A question about what is nearby needs the location; Scribe says why before iOS asks.
    if (needsLocation(text)) {
      const access = await locationAccess();
      if (access === 'ask') {
        setLocationFor(text);
        return;
      }
      // Turned off before: the question is still answered, without distances, and the way back is one tap.
      if (access === 'denied') toast.show({ text: 'Location is off for Scribe', actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });
    }
    store.send(text);
  };

  const retry = () => {
    if (!isOnline()) {
      toast.show({ text: 'Still offline' });
      return;
    }
    store.retry();
  };

  const notRight = async (messageId: string) => {
    if (!(await store.toggleNotRight(messageId))) toast.show({ text: 'Couldn’t save that. Try again.' });
  };

  /** What was off is kept with the mark, and may come back as one thing to remember. */
  const whatWasOff = (messageId: string, note: string) => {
    if (!userId) return;
    // The question this answered, so the note is read for what it is about.
    let asked: string | undefined;
    for (const turn of turns) {
      if (turn.id === messageId) break;
      if (turn.role === 'user') asked = turn.text.slice(0, 1000);
    }
    toast.show({ text: 'Thanks for the note' });
    void noteWhatWasOff(messageId, note);
    void offerFactFrom(userId, { kind: 'answer', message_id: messageId, note, context: asked }, toast.show);
  };

  const starterChips: { label: string; onPress: () => void }[] = !libraryReady
    ? []
    : !hasSaves
      ? [
          { label: 'Save your first thing with +', onPress: openSheet },
          { label: HELP, onPress: () => void ask(HELP) },
        ]
      : madeFrom !== null && starters.isPending
        ? []
        : starters.data && starters.data.length > 0
          ? starters.data.map((chip: StarterChip) => ({ label: `${chip.emoji} ${chip.label}`.trim(), onPress: () => void ask(chip.question) }))
          : [{ label: HELP, onPress: () => void ask(HELP) }];

  // Room for the composer where it rests; the thread itself makes more when the keyboard is up.
  const threadBottom = composerBottom + composerHeight + THREAD_CLEAR;

  return (
    <GestureDetector gesture={pullDrawer}>
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        {hasThread ? (
          <>
            <Thread
              key={state.conversationId}
              ref={thread}
              turns={turns}
              opening={state.opening}
              top={frame.top(118)}
              bottom={threadBottom}
              keyboardOffset={composerBottom - KEYBOARD_GAP}
              notRight={state.notRight}
              onAway={setAway}
              onOpenSave={openSave}
              onNotRight={(id) => void notRight(id)}
              onWhatWasOff={whatWasOff}
              onRetry={retry}
              onOriginal={setOriginal}
            />
            <EdgeFade edge="top" height={frame.top(layout.edge.top)} />
            <EdgeFade edge="bottom" height={composerBottom + composerHeight + 24} />
          </>
        ) : (
          <Pressable accessible={false} onPress={dismissKeyboard} style={{ flex: 1 }}>
            <Animated.View
              style={[
                { position: 'absolute', left: 0, right: 0, top: frame.top(110), bottom: composerBottom + composerHeight + KEYBOARD_GAP, alignItems: 'center', justifyContent: 'center', gap: 4 },
                greetingStyle,
              ]}>
              <View style={{ borderRadius: 18, borderCurve: 'continuous', boxShadow: '0 8px 24px rgba(0,0,0,0.35)', marginBottom: 14 }}>
                <Image source={LOGO} accessibilityLabel="Scribe" style={{ width: 72, height: 72, borderRadius: 18, borderCurve: 'continuous' }} />
              </View>
              {greetingReady ? (
                <Animated.View entering={reduceMotion ? undefined : FADE_IN} style={{ alignItems: 'center', gap: 4, alignSelf: 'stretch' }}>
                  <LargeTitle testID="greeting">Hi, {name}</LargeTitle>
                  <Text style={{ fontSize: 17, color: colors.t3 }}>explore your memory</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 24, paddingHorizontal: 14, minHeight: layout.chip.height }}>
                    {starterChips.map((chip, index) => (
                      <StarterButton key={`${index}:${chip.label}`} label={chip.label} onPress={chip.onPress} testID={`starter-${index}`} />
                    ))}
                  </View>
                </Animated.View>
              ) : null}
            </Animated.View>
          </Pressable>
        )}

        <View pointerEvents="box-none" style={{ position: 'absolute', top: frame.top(54), left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <CircleButton
            icon="menu"
            label="Past conversations"
            testID="past-conversations"
            onPress={() => {
              dismissKeyboard();
              setDrawerOpen(true);
            }}
          />
          <View pointerEvents="box-none" style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
            {title && hasThread ? (
              <Glass radius={22} testID="title-pill" style={{ height: 44, maxWidth: '100%', paddingHorizontal: 18, justifyContent: 'center' }}>
                <Text accessibilityRole="header" numberOfLines={1} style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>
                  {title}
                </Text>
              </Glass>
            ) : null}
          </View>
          {/* New chat is offered once there is something to leave. It starts one and leaves the keyboard as it is. */}
          {showsNewChat({ hasThread, draft: state.draft, chips: state.chips.length }) ? (
            <CircleButton icon="pencil" label="New chat" testID="new-chat" onPress={() => store.clear()} />
          ) : (
            <View style={{ width: layout.circleButton, height: layout.circleButton }} />
          )}
        </View>

        {E2E ? (
          // Test builds only: a switch that stands in for losing the connection.
          <Press
            onPress={() => {
              setPretendOffline(!offline);
              setOffline(!offline);
            }}
            accessibilityRole="button"
            accessibilityLabel={offline ? 'Offline' : 'Online'}
            testID="e2e-offline"
            style={{ position: 'absolute', top: frame.top(102), right: 16, minHeight: layout.minTouch, paddingHorizontal: 8, justifyContent: 'center' }}>
            <Text style={{ fontSize: 11, color: colors.t3 }}>{offline ? 'offline' : 'online'}</Text>
          </Press>
        ) : null}

        <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: layout.composer.side, right: layout.composer.side, bottom: composerBottom }, composerStyle]}>
          {away && hasThread ? (
            <Animated.View entering={reduceMotion ? undefined : FADE_IN} style={{ position: 'absolute', top: -(layout.circleButton + 12), alignSelf: 'center' }}>
              <CircleButton icon="down" label="Jump to latest" testID="jump-to-latest" onPress={() => thread.current?.toLatest()} />
            </Animated.View>
          ) : null}
          <Composer
            onSend={(text) => void ask(text)}
            onAddContext={() => {
              dismissKeyboard();
              setContextOpen(true);
            }}
            onHeight={setComposerHeight}
          />
        </Animated.View>

        <Portal>
          <ContextSheet open={contextOpen} onClose={() => setContextOpen(false)} />
          <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} reveal={reveal} pulling={pulling} />
          <PermissionSheet
            open={locationFor !== null}
            icon="loc"
            title="Location"
            line="To answer with places near you."
            onClose={() => {
              // "Not now": the question is still asked, without the location.
              const text = locationFor;
              setLocationFor(null);
              if (text) store.send(text);
            }}
            onContinue={() => {
              const text = locationFor;
              setLocationFor(null);
              void requestLocation().then(() => {
                if (text) store.send(text);
              });
            }}
          />
          {original ? <Viewer itemId={original.itemId} title={original.title} meta={original.meta} onClose={() => setOriginal(null)} /> : null}
        </Portal>
      </View>
    </GestureDetector>
  );
}
