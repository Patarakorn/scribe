import { usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useAnimatedReaction } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { NewAreaSheet } from '@/components/areas/new-area-sheet';
import { BatchCard } from '@/components/capture/batch-card';
import { CaptureSheet } from '@/components/capture/capture-sheet';
import { ComposeSheet } from '@/components/capture/compose-sheet';
import { RecordingPill, PILL_LIFT } from '@/components/capture/recording-pill';
import { CardSlot, ReviewCard } from '@/components/capture/review-card';
import { PortalHost } from '@/components/portal';
import { ReminderSheet } from '@/components/reminders/reminder-sheet';
import { ToastHost } from '@/components/toast';
import { useFootBarLift } from '@/lib/foot-bar';
import { FrameProvider } from '@/lib/frame';
import { layout } from '@/lib/tokens';
import { AskProvider } from '@/providers/ask';
import { CaptureProvider, useCapture } from '@/providers/capture';
import { RecorderProvider, useRecordingId } from '@/providers/recorder';
import { RemindersProvider } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

const AREA_TOAST_LIFT = 151;

/**
 * How long after the tabs arrive the bar may first be hidden for the keyboard. The system bar drops a
 * hide that lands while the tabs are still sliding in from sign-in, where the Ask field takes focus
 * within a tenth of a second; the slide is over well before this.
 */
const ARRIVAL = 700;

/** Everything that floats over the tabs, back to front. */
function Overlays() {
  // On Ask the composer sits above the tab bar, so toasts and cards rise above it.
  const pathname = usePathname();
  const onAsk = pathname === '/';
  // In an Area the "Ask about…" pill sits where the toast would, so the toast rises above it.
  // Places sits beside the Areas and has no pill.
  const inArea = /^\/areas\/(?!places$)[^/]+$/.test(pathname);
  // A transcript's playback or audio bar floats where the toast would be; everything here rises above it.
  const base = (onAsk ? layout.toast.liftAsk : inArea ? AREA_TOAST_LIFT : layout.toast.lift) + useFootBarLift();
  // While a recording runs with the recorder put away, its pill sits where the toast would, and the toast above it.
  const { sheetOpen, step } = useCapture();
  const pill = useRecordingId() !== null && !(sheetOpen && step === 'record');
  const lift = base + (pill ? PILL_LIFT : 0);
  return (
    <>
      <RecordingPill lift={base} />
      <CardSlot lift={lift}>
        <ReviewCard />
        <BatchCard lift={lift} />
      </CardSlot>
      {/* Menus, previews and the full-screen viewer of the screen underneath: over the tab bar, under the toast. */}
      <PortalHost />
      <ToastHost lift={lift} />
      <CaptureSheet />
      <ComposeSheet />
      <NewAreaSheet />
      <ReminderSheet />
    </>
  );
}

/**
 * True while any of the on-screen keyboard is on screen. It follows the keyboard's own position, not
 * the show and hide events: after sign-in the tabs arrive with the keyboard already up and focus
 * passing from one field to the next, and the events for that do not say where the keyboard ends up.
 * With a hardware keyboard nothing rises, and the bar stays.
 */
function useKeyboardUp() {
  const { progress } = useReanimatedKeyboardAnimation();
  const [up, setUp] = useState(false);
  useAnimatedReaction(
    () => progress.get() > 0,
    (now, before) => {
      if (now !== before) scheduleOnRN(setUp, now);
    },
  );
  return up;
}

/**
 * The system tab bar: on iOS 26 a glass pill whose selection slides and can be dragged, with
 * Capture as its own circle to the right. Capture is a tab only in name. It is never selected;
 * a tap on it opens the capture sheet. The bar steps back while the sheet is open and while the
 * keyboard is up (PRD 6.1): the iOS 26 keyboard is glass, and the bar would show through it.
 */
function Bar() {
  const { colors } = useTheme();
  const { sheetOpen, openSheet, compose } = useCapture();
  const keyboardSeen = useKeyboardUp();
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), ARRIVAL);
    return () => clearTimeout(timer);
  }, []);
  const keyboardUp = keyboardSeen && arrived;
  return (
    <NativeTabs
      tintColor={colors.accent}
      minimizeBehavior="never"
      // The compose sheet follows the capture sheet (M13): the bar stays away until both are gone.
      hidden={sheetOpen || compose !== null || keyboardUp}
      // Before iOS 26 the bar would go clear over screens it cannot see scrolling, with icons drawn
      // straight on the content. iOS 26 draws its own glass and ignores both.
      blurEffect="systemChromeMaterialDark"
      disableTransparentOnScrollEdge>
      <NativeTabs.Trigger name="(ask)" testID="tab-ask" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf="magnifyingglass" />
        <NativeTabs.Trigger.Label hidden>Ask</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="areas" testID="tab-areas" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf="square.on.square" />
        <NativeTabs.Trigger.Label hidden>Areas</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="reminders" testID="tab-reminders" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf="checkmark.square" />
        <NativeTabs.Trigger.Label hidden>Reminders</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile" testID="tab-profile" disableAutomaticContentInsets>
        <NativeTabs.Trigger.Icon sf="person" />
        <NativeTabs.Trigger.Label hidden>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name="capture"
        role="search"
        disabled
        testID="capture-button"
        accessibilityLabel="Capture"
        listeners={{ tabPress: () => openSheet() }}>
        <NativeTabs.Trigger.Icon sf="plus" />
        {/* Without this, the classic bar (before iOS 26) prints the route's name under the "+". */}
        <NativeTabs.Trigger.Label hidden>Capture</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

export default function TabsLayout() {
  return (
    <FrameProvider>
      <CaptureProvider>
        <RecorderProvider>
          <AskProvider>
            <RemindersProvider>
              <View style={{ flex: 1 }}>
                <Bar />
                <Overlays />
              </View>
            </RemindersProvider>
          </AskProvider>
        </RecorderProvider>
      </CaptureProvider>
    </FrameProvider>
  );
}
