import { useCameraPermissions } from 'expo-camera';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { CameraStep } from '@/components/capture/camera-step';
import { ClipboardRow, LinkStep } from '@/components/capture/link-step';
import { RecorderStep } from '@/components/capture/recorder-step';
import { ReminderStep } from '@/components/capture/reminder-step';
import { TextStep } from '@/components/capture/text-step';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { PermissionSheet } from '@/components/save/permission-sheet';
import { Backdrop, Sheet, SHEET_INSET, SHEET_RADIUS, SheetButton, SheetTitle } from '@/components/sheet';
import { NOT_A_LINK, SOURCES, type Source } from '@/lib/capture-logic';
import { ADD_SOURCES, PICK_LIMIT, pickedFiles } from '@/lib/compose-logic';
import { isPretendingOffline, setPretendOffline } from '@/lib/connectivity';
import { requestDictation } from '@/lib/dictation';
import { useDragToDismiss } from '@/lib/drag-dismiss';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { useFrame } from '@/lib/frame';
import { SHEET_EASING } from '@/lib/motion';
import { usePresence } from '@/lib/presence';
import { sheetsAbove } from '@/lib/quick-capture';
import { MIC_OFF, MIC_REASON, type AttachChoice } from '@/lib/recorder/recorder-logic';
import { REMINDER_STEP } from '@/lib/reminder-step-logic';
import { keepSharedLinkForTest, keepSharedPictureForTest, leaveHandoverForTest } from '@/lib/share';
import { layout, motion } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useRecorder, useRecordingId } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

import { clipboardHasLink } from '../../../modules/clipboard-link/src/ClipboardLink';

const START_SCALE = 0.14;
/** As many as iOS lets one pick comfortably in one go, and as many as one save can be made of. */

function SourceTile({ source, onPress }: { source: Source; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      disabled={!source.available}
      accessibilityRole="button"
      accessibilityLabel={source.label}
      accessibilityState={{ disabled: !source.available }}
      accessibilityHint={source.available ? undefined : 'Not available yet'}
      testID={`source-${source.key}`}
      style={{ flex: 1, alignItems: 'center', gap: 7, paddingVertical: 2 }}>
      <View style={{ width: 62, height: 62, borderRadius: 21, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.11)', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={source.icon} size={25} color={colors.t1} />
      </View>
      <Text numberOfLines={1} style={{ fontSize: 12.5, fontWeight: '600', lineHeight: 15, textAlign: 'center', color: colors.t1 }}>
        {source.label}
      </Text>
    </Press>
  );
}

/** Test builds only: stand-ins for the system pickers, the clipboard and for losing the connection. */
/** What the test builds find in the share card's outbox: a video no other flow saves, so its row can be told apart. */
const E2E_SHARED_LINK = 'https://www.tiktok.com/@hips.daily/video/7301234567890123456';
/**
 * What the stand-in for "Save to Scribe" passes along with its picture, as a Shortcut would (M15).
 * It names an Area no other flow files this picture in, so flow 133 can tell its row apart.
 */
const E2E_HANDOVER_CONTEXT = 'Friction log for the building group';
/** The note typed on the share card before it kept the picture (M15). */
const E2E_SHARED_PICTURE_NOTE = 'Flyer from the gym wall';

function TestStrip({ onClipboard }: { onClipboard: () => void }) {
  const { colors } = useTheme();
  const { openCompose, closeSheet, setStep } = useCapture();
  const { session } = useAuth();
  const [offline, setOffline] = useState(isPretendingOffline());
  const button = (id: string, label: string, onPress: () => void) => (
    <Press key={id} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={id} style={{ flex: 1, minHeight: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 12, color: colors.t3 }}>
        {label}
      </Text>
    </Press>
  );
  const pictures = async (set: 'grocery' | 'six' | 'flyer' | 'pair') => {
    const files = await fixtureFiles(set);
    openCompose(files.map((file) => ({ uri: file.uri, fileName: file.name, mimeType: file.name.endsWith('.jpg') ? 'image/jpeg' : 'image/png' })));
  };
  const document = async (set: 'pdf' | 'slides') => {
    const [file] = await fixtureFiles(set);
    if (file) openCompose([{ uri: file.uri, fileName: file.name, type: 'document' }]);
  };
  return (
    <View style={{ flexDirection: 'row', marginTop: 10, marginBottom: -12 }}>
      {button('e2e-grocery', 'Test: list', () => void pictures('grocery'))}
      {button('e2e-six', 'Test: six', () => void pictures('six'))}
      {button('e2e-flyer', 'Test: flyer', () => void pictures('flyer'))}
      {button('e2e-pair', 'Test: two', () => void pictures('pair'))}
      {button('e2e-pdf', 'Test: PDF', () => void document('pdf'))}
      {button('e2e-slides', 'Test: slides', () => void document('slides'))}
      {button('e2e-clip', 'Test: link', onClipboard)}
      {button('e2e-share', 'Test: share', () => {
        // As the share card leaves a link it could not send: Scribe sends it when it next comes forward.
        if (session) keepSharedLinkForTest(session.user.id, E2E_SHARED_LINK);
        closeSheet();
      })}
      {button('e2e-handover', 'Test: hand over', () => {
        // As "Save to Scribe" leaves a picture while a note is being written. It goes on to the note
        // first, so the picture is held from the moment it lands: nothing opens until the note is
        // left or Scribe is started again, and flow 133 does not depend on when the provider looks.
        setStep('note');
        void fixtureFiles('grocery').then(([file]) => {
          if (session && file) void leaveHandoverForTest(session.user.id, file.uri, file.name, E2E_HANDOVER_CONTEXT);
        });
      })}
      {button('e2e-share-photo', 'Test: share photo', () => {
        // As the share card leaves a picture it could not send: Scribe sends it when it next comes forward.
        void fixtureFiles('flyer').then(([file]) => {
          if (session && file) void keepSharedPictureForTest(session.user.id, file.uri, file.name, E2E_SHARED_PICTURE_NOTE);
        });
        closeSheet();
      })}
      {button('e2e-offline', offline ? 'Test: online' : 'Test: offline', () => {
        setPretendOffline(!offline);
        setOffline(!offline);
        // Back online: step aside so the screen underneath can be seen.
        if (offline) closeSheet();
      })}
    </View>
  );
}

/** The app's own words before iOS asks for the camera (PRD 6.2). */
function CameraPrompt({ open, onNo, onYes }: { open: boolean; onNo: () => void; onYes: () => void }) {
  const { colors } = useTheme();
  return (
    <Sheet open={open} onClose={onNo} style={{ paddingTop: 22, paddingHorizontal: 18, paddingBottom: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ width: 54, height: 54, borderRadius: 17, borderCurve: 'continuous', backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="camera" size={27} color={colors.accent} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1 }}>
            Camera
          </Text>
          <Text style={{ fontSize: 15.5, lineHeight: 21, marginTop: 2, color: colors.t2 }}>To capture what’s in front of you.</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
        <SheetButton label="Not now" width={120} onPress={onNo} />
        <PrimaryButton label="Continue" onPress={onYes} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}

/**
 * The capture sheet (PRD 6.2): dark glass that grows out of the + button, with the eight sources,
 * a row for a link on the clipboard, and the camera, link, note and Reminder steps inside it. Dragging the grabber down, or a tap outside, closes it.
 */
export function CaptureSheet() {
  const capture = useCapture();
  const { sheetOpen: open, step, closeSheet, setStep } = capture;
  const { reduceMotion } = useTheme();
  const toast = useToast();
  const frame = useFrame();
  const [permission, requestPermission] = useCameraPermissions();
  const [asking, setAsking] = useState(false);
  const recorder = useRecorder();
  const recordingId = useRecordingId();
  /** Which recorder the microphone question is for, while it shows. */
  const [micFor, setMicFor] = useState<'voice' | 'record' | null>(null);
  /** The Reminder step waits on this answer while the dictation question shows (M18). */
  const [dictationFor, setDictationFor] = useState<{ answer: (granted: boolean) => void } | null>(null);
  const askDictation = () => new Promise<boolean>((answer) => setDictationFor({ answer }));
  const answerDictation = (allowed: boolean) => {
    const asked = dictationFor;
    setDictationFor(null);
    if (!asked) return;
    if (!allowed) return asked.answer(false);
    void requestDictation().then(asked.answer);
  };
  // The questions are drawn above the sheet: while one shows, a capture link opens nothing under it.
  const questioning = asking || micFor !== null || dictationFor !== null;
  useEffect(() => {
    sheetsAbove.set('capture-question', questioning);
    return () => sheetsAbove.set('capture-question', false);
  }, [questioning]);
  // What has been typed survives Back, and is cleared each time the sheet opens.
  const [drafts, setDrafts] = useState({ note: '', chat: '', link: '' });
  // Save reads what the keyboard last reported, which can be a keystroke ahead of what has been drawn.
  const typed = useRef(drafts);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDrafts({ note: '', chat: '', link: '' });
  }
  useEffect(() => {
    if (open) typed.current = { note: '', chat: '', link: '' };
  }, [open]);

  // A link on the clipboard gets a row of its own. Asking whether there is one does not read it,
  // so iOS shows no "Allow Paste?" question. Once pasted, the row stays away until the person has
  // left the app and come back: that is the only way a new link gets onto the clipboard.
  const [clipboard, setClipboard] = useState(false);
  const pasted = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') pasted.current = false;
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!open) return;
    let current = true;
    if (E2E || pasted.current || process.env.EXPO_OS !== 'ios') setClipboard(false);
    else
      void clipboardHasLink().then(
        (has) => current && setClipboard(has),
        () => current && setClipboard(false),
      );
    return () => {
      current = false;
    };
  }, [open]);
  const pasteClipboard = (text: string) => {
    if (!capture.saveLink(text)) {
      toast.show({ text: NOT_A_LINK });
      return;
    }
    pasted.current = true;
    setClipboard(false);
  };
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  const { mounted, progress } = usePresence(open, { in: motion.sheet.in, out: motion.sheet.out, easingIn: SHEET_EASING }, reduceMotion);
  const { height: keyboard } = useReanimatedKeyboardAnimation();
  // A swipe down anywhere on the sheet closes it, not only on the grabber.
  const dismiss = useDragToDismiss({ direction: 'down', open, onClose: closeSheet, enabled: open });

  const position = useAnimatedStyle(() => ({ transform: [{ translateY: dismiss.drag.get() + keyboard.get() }] }));
  const grow = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, progress.get())), transform: [{ scale: reduceMotion ? 1 : START_SCALE + (1 - START_SCALE) * progress.get() }] }));

  const openCamera = () => {
    if (permission?.granted) setStep('camera');
    else setAsking(true);
  };

  const allowCamera = async () => {
    setAsking(false);
    const answer = permission?.canAskAgain === false ? permission : await requestPermission();
    if (answer.granted) {
      setStep('camera');
      return;
    }
    toast.show({ text: 'Camera is off for Scribe', actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });
  };

  const pickPhotos = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: PICK_LIMIT,
        orderedSelection: true,
        quality: 1,
      });
      if (result.canceled || result.assets.length === 0) return;
      capture.openCompose(result.assets.map((asset) => ({ uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType })));
    } catch {
      toast.show({ text: 'Couldn’t open Photos. Try again.' });
    }
  };

  const pickFile = async () => {
    try {
      // Several at once, as with photos: the sheet makes each its own save.
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: true });
      if (result.canceled || result.assets.length === 0) return;
      capture.openCompose(pickedFiles(result.assets));
    } catch {
      toast.show({ text: 'Couldn’t open Files. Try again.' });
    }
  };

  // Attaching while recording (M14). The second is read when the choice is made, so a slow pick
  // still lands where the person was in the recording. `attachAt` is set while the camera step
  // is open for an attachment, and says so to that step.
  const [attachAt, setAttachAt] = useState<{ t: number; chosenFor: string } | null>(null);
  const attachFrom = async (key: AttachChoice['key']) => {
    const t = recorder.clockNow();
    // The recording this is for, read now: by the time the choice is made it may have ended.
    const chosenFor = recorder.view?.id;
    if (!chosenFor) return;
    if (key === 'camera') {
      setAttachAt({ t, chosenFor });
      openCamera();
      return;
    }
    try {
      if (key === 'photos') {
        const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: PICK_LIMIT, orderedSelection: true, quality: 1 });
        if (!result.canceled) recorder.attach(result.assets.map((asset) => ({ uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType })), t, chosenFor);
      } else {
        const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
        if (!result.canceled && result.assets[0]) recorder.attach([{ uri: result.assets[0].uri, fileName: result.assets[0].name, type: 'document' }], t, chosenFor);
      }
    } catch {
      toast.show({ text: key === 'photos' ? 'Couldn’t open Photos. Try again.' : 'Couldn’t open Files. Try again.' });
    }
  };

  const micOff = () => toast.show({ text: MIC_OFF.title, actions: [{ label: 'Settings', onPress: () => void Linking.openSettings() }] });

  // One recording at a time: while one runs, both tiles open it.
  const openRecorder = async (kind: 'voice' | 'record') => {
    if (recordingId) {
      setStep('record');
      return;
    }
    const permission = await getRecordingPermissionsAsync().catch(() => null);
    if (permission?.granted) recorder.start(kind);
    else if (permission && !permission.canAskAgain) micOff();
    else setMicFor(kind);
  };

  const allowMicrophone = async () => {
    const kind = micFor;
    setMicFor(null);
    if (!kind) return;
    const answer = await requestRecordingPermissionsAsync().catch(() => null);
    if (answer?.granted) recorder.start(kind);
    else micOff();
  };

  /** "Add to this save" (M14): only what can be added is offered, in the same tiles. */
  const adding = capture.adding !== null;
  const tiles = adding ? SOURCES.filter((source) => ADD_SOURCES.includes(source.key)) : SOURCES;
  const rows = [tiles.slice(0, 4), tiles.slice(4)].filter((row) => row.length > 0);

  const choose = (source: Source) => {
    // One recording at a time: a voice note cannot be added while another recording runs.
    if (adding && source.key === 'voice' && recordingId) toast.show({ text: 'A recording is running', sub: 'Stop it to add a voice note' });
    else if (source.key === 'voice' || source.key === 'record') void openRecorder(source.key);
    else if (source.key === 'camera') {
      // From a tile the camera makes a save of its own, also while a recording runs.
      setAttachAt(null);
      openCamera();
    }
    else if (source.key === 'photos') void pickPhotos();
    else if (source.key === 'files') void pickFile();
    else if (source.key === 'note' || source.key === 'link' || source.key === 'reminder') setStep(source.key);
  };

  // A capture link named a source (M15): the same as a tap on its tile, questions included. For
  // the camera this waits until iOS has said whether it is allowed, which on a cold start takes a
  // moment; asked too early, the "Camera" question would show to someone who has already said yes.
  const quickSource = capture.quickSource;
  const cameraKnown = permission !== null;
  useEffect(() => {
    if (!quickSource || !open) return;
    if (quickSource === 'camera' && !cameraKnown) return;
    // After this render, as a tap would be: the sheet is on screen by then.
    const timer = setTimeout(() => {
      capture.clearQuickSource();
      const source = SOURCES.find((entry) => entry.key === quickSource);
      if (source?.available) choose(source);
    }, 0);
    return () => clearTimeout(timer);
    // `choose` reads the permission and the recording as they are now; the link is acted on once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickSource, open, cameraKnown]);

  if (!mounted) return null;

  // The sheet grows from the centre of the + button, which sits just inside its bottom right corner.
  const captureCentre = layout.capture.size / 2;
  const origin = size
    ? [size.width - (layout.tabBar.side + captureCentre - SHEET_INSET), size.height - (frame.bottom(layout.tabBar.bottom) + captureCentre - SHEET_INSET), 0]
    : 'right bottom';

  return (
    <View pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal onAccessibilityEscape={closeSheet} style={StyleSheet.absoluteFill}>
      <Backdrop progress={progress} dim={0.42} onPress={closeSheet} testID="sheet-scrim" />
      <GestureDetector gesture={dismiss.gesture}>
        <Animated.View style={[{ position: 'absolute', left: SHEET_INSET, right: SHEET_INSET, bottom: SHEET_INSET }, position]}>
          <Animated.View onLayout={(event: LayoutChangeEvent) => setSize(event.nativeEvent.layout)} style={[{ transformOrigin: origin }, grow]}>
            <Glass variant="dark" radius={SHEET_RADIUS} testID="capture-sheet" style={{ paddingHorizontal: 16, paddingBottom: 22 }}>
              <View accessible accessibilityRole="button" accessibilityLabel="Close capture" onAccessibilityTap={closeSheet} style={{ height: 30, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.32)' }} />
              </View>
              {step === 'home' || (step === 'record' && !recordingId) ? (
                <View style={{ gap: 16 }}>
                  {adding ? (
                    <View testID="add-header" style={{ marginBottom: -14 }}>
                      <SheetTitle>Add to this save</SheetTitle>
                    </View>
                  ) : clipboard ? (
                    <ClipboardRow onPaste={pasteClipboard} />
                  ) : null}
                  {rows.map((row) => (
                    <View key={row[0].key} style={{ flexDirection: 'row', gap: 4 }}>
                      {row.map((source) => (
                        <SourceTile key={source.key} source={source} onPress={() => choose(source)} />
                      ))}
                      {/* A short row keeps the tiles the size they are in a full one. */}
                      {Array.from({ length: 4 - row.length }, (_, index) => (
                        <View key={`gap-${index}`} style={{ flex: 1 }} />
                      ))}
                    </View>
                  ))}
                  {E2E ? <TestStrip onClipboard={() => setClipboard(true)} /> : null}
                </View>
              ) : step === 'record' ? (
                <RecorderStep onAttach={(key) => void attachFrom(key)} />
              ) : step === 'camera' && attachAt !== null && recordingId ? (
                <CameraStep
                  onPhoto={(uri) => {
                    recorder.attach([{ uri, type: 'photo' }], attachAt.t, attachAt.chosenFor);
                    setAttachAt(null);
                    setStep('record');
                  }}
                  onCancel={() => {
                    setAttachAt(null);
                    setStep('record');
                  }}
                />
              ) : step === 'camera' ? (
                <CameraStep />
              ) : step === 'link' ? (
                <LinkStep
                  text={drafts.link}
                  onChangeText={(text) => {
                    typed.current = { ...typed.current, link: text };
                    setDrafts(typed.current);
                  }}
                  onSave={() => {
                    if (!capture.saveLink(typed.current.link)) toast.show({ text: NOT_A_LINK });
                  }}
                />
              ) : step === 'reminder' ? (
                <ReminderStep askDictation={askDictation} />
              ) : (
                <TextStep
                  key={step}
                  type={step}
                  text={drafts[step]}
                  onChangeText={(text) => {
                    typed.current = { ...typed.current, [step]: text };
                    setDrafts(typed.current);
                  }}
                  onSave={() => capture.saveText(step, typed.current[step])}
                  saveLabel={adding && step === 'note' ? 'Add' : undefined}
                />
              )}
            </Glass>
          </Animated.View>
        </Animated.View>
      </GestureDetector>
      <CameraPrompt open={asking} onNo={() => setAsking(false)} onYes={() => void allowCamera()} />
      <PermissionSheet open={micFor !== null} icon="mic" title="Microphone" line={MIC_REASON} onContinue={() => void allowMicrophone()} onClose={() => setMicFor(null)} />
      <PermissionSheet open={dictationFor !== null} icon="mic" title="Microphone" line={REMINDER_STEP.why} onContinue={() => answerDictation(true)} onClose={() => answerDictation(false)} />
    </View>
  );
}
