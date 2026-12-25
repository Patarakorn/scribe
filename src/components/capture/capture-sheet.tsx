import { useCameraPermissions } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { CameraStep } from '@/components/capture/camera-step';
import { TextStep } from '@/components/capture/text-step';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Backdrop, Sheet, SHEET_INSET, SHEET_RADIUS, SheetButton } from '@/components/sheet';
import { SOURCES, shouldCloseSheet, type Source } from '@/lib/capture-logic';
import { isPretendingOffline, setPretendOffline } from '@/lib/connectivity';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { useFrame } from '@/lib/frame';
import { usePresence } from '@/lib/presence';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const GROW_EASING = Easing.bezier(0.2, 0.9, 0.25, 1.06);
const SNAP_BACK = { duration: 220, easing: Easing.bezier(0.2, 0.8, 0.2, 1) };
const START_SCALE = 0.14;
/** As many as iOS lets one pick comfortably in one go; each becomes its own save. */
const PICK_LIMIT = 20;

function SourceTile({ source, onPress }: { source: Source; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Press
      onPress={onPress}
      disabled={!source.available}
      accessibilityRole="button"
      accessibilityLabel={source.label}
      accessibilityState={{ disabled: !source.available }}
      accessibilityHint={source.available ? source.hint || undefined : 'Not available yet'}
      testID={`source-${source.key}`}
      style={{ flex: 1, alignItems: 'center', gap: 7, paddingVertical: 2 }}>
      <View style={{ width: 62, height: 62, borderRadius: 21, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.11)', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={source.icon} size={25} color={colors.t1} />
      </View>
      <Text numberOfLines={1} style={{ fontSize: 12.5, fontWeight: '600', lineHeight: 15, textAlign: 'center', color: colors.t1 }}>
        {source.label}
      </Text>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} style={{ alignSelf: 'stretch', fontSize: 11.5, lineHeight: 14, minHeight: 14, marginTop: -5, textAlign: 'center', color: colors.t2 }}>
        {source.hint}
      </Text>
    </Press>
  );
}

/** Test builds only: stand-ins for the system pickers and for losing the connection. */
function TestStrip() {
  const { colors } = useTheme();
  const { savePictures, saveDocument, closeSheet } = useCapture();
  const [offline, setOffline] = useState(isPretendingOffline());
  const button = (id: string, label: string, onPress: () => void) => (
    <Press key={id} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} testID={id} style={{ flex: 1, minHeight: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: 12, color: colors.t3 }}>{label}</Text>
    </Press>
  );
  const pictures = async (set: 'grocery' | 'six' | 'flyer') => {
    const files = await fixtureFiles(set);
    savePictures(files.map((file) => ({ uri: file.uri, fileName: file.name, mimeType: file.name.endsWith('.jpg') ? 'image/jpeg' : 'image/png' })));
  };
  return (
    <View style={{ flexDirection: 'row', marginTop: 10, marginBottom: -12 }}>
      {button('e2e-grocery', 'Test: list', () => void pictures('grocery'))}
      {button('e2e-six', 'Test: six', () => void pictures('six'))}
      {button('e2e-flyer', 'Test: flyer', () => void pictures('flyer'))}
      {button('e2e-pdf', 'Test: PDF', () => void fixtureFiles('pdf').then(([file]) => file && saveDocument(file)))}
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
 * and the camera, note and AI chat steps inside it. Dragging the grabber down, or a tap outside, closes it.
 */
export function CaptureSheet() {
  const capture = useCapture();
  const { sheetOpen: open, step, closeSheet, setStep } = capture;
  const { reduceMotion } = useTheme();
  const toast = useToast();
  const frame = useFrame();
  const [permission, requestPermission] = useCameraPermissions();
  const [asking, setAsking] = useState(false);
  // What has been typed survives Back, and is cleared each time the sheet opens.
  const [drafts, setDrafts] = useState({ note: '', chat: '' });
  // Save reads what the keyboard last reported, which can be a keystroke ahead of what has been drawn.
  const typed = useRef(drafts);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDrafts({ note: '', chat: '' });
  }
  useEffect(() => {
    if (open) typed.current = { note: '', chat: '' };
  }, [open]);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  const { mounted, progress } = usePresence(open, { in: motion.sheet.in, out: motion.sheet.out, easingIn: GROW_EASING });
  const drag = useSharedValue(0);
  const { height: keyboard } = useReanimatedKeyboardAnimation();

  useEffect(() => {
    if (open) drag.set(0);
  }, [open, drag]);

  const position = useAnimatedStyle(() => ({ transform: [{ translateY: drag.get() + keyboard.get() }] }));
  const grow = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.get())),
    transform: [{ scale: reduceMotion ? 1 : START_SCALE + (1 - START_SCALE) * progress.get() }],
  }));

  const pan = Gesture.Pan()
    .onUpdate((event) => {
      drag.set(Math.max(0, event.translationY));
    })
    .onEnd((event) => {
      if (shouldCloseSheet(event.translationY, event.velocityY)) scheduleOnRN(closeSheet);
      else drag.set(withTiming(0, SNAP_BACK));
    });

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
      capture.savePictures(result.assets.map((asset) => ({ uri: asset.uri, fileName: asset.fileName, mimeType: asset.mimeType })));
    } catch {
      toast.show({ text: 'Couldn’t open Photos. Try again.' });
    }
  };

  const pickFile = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
      if (result.canceled || !result.assets[0]) return;
      capture.saveDocument({ uri: result.assets[0].uri, name: result.assets[0].name });
    } catch {
      toast.show({ text: 'Couldn’t open Files. Try again.' });
    }
  };

  const choose = (source: Source) => {
    if (source.key === 'camera') openCamera();
    else if (source.key === 'photos') void pickPhotos();
    else if (source.key === 'files') void pickFile();
    else if (source.key === 'note' || source.key === 'chat') setStep(source.key);
  };

  if (!mounted) return null;

  // The sheet grows from the centre of the + button, which sits just inside its bottom right corner.
  const captureCentre = layout.capture.size / 2;
  const origin = size
    ? [size.width - (layout.tabBar.side + captureCentre - SHEET_INSET), size.height - (frame.bottom(layout.tabBar.bottom) + captureCentre - SHEET_INSET), 0]
    : 'right bottom';

  return (
    <View pointerEvents={open ? 'auto' : 'none'} accessibilityViewIsModal onAccessibilityEscape={closeSheet} style={StyleSheet.absoluteFill}>
      <Backdrop progress={progress} dim={0.42} onPress={closeSheet} />
      <Animated.View style={[{ position: 'absolute', left: SHEET_INSET, right: SHEET_INSET, bottom: SHEET_INSET }, position]}>
        <Animated.View onLayout={(event: LayoutChangeEvent) => setSize(event.nativeEvent.layout)} style={[{ transformOrigin: origin }, grow]}>
          <Glass variant="dark" radius={SHEET_RADIUS} testID="capture-sheet" style={{ paddingHorizontal: 16, paddingBottom: 22 }}>
            <GestureDetector gesture={pan}>
              <View accessible accessibilityRole="button" accessibilityLabel="Close capture" onAccessibilityTap={closeSheet} style={{ height: 30, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.32)' }} />
              </View>
            </GestureDetector>
            {step === 'home' ? (
              <View style={{ gap: 16 }}>
                {[SOURCES.slice(0, 4), SOURCES.slice(4)].map((row) => (
                  <View key={row[0].key} style={{ flexDirection: 'row', gap: 4 }}>
                    {row.map((source) => (
                      <SourceTile key={source.key} source={source} onPress={() => choose(source)} />
                    ))}
                  </View>
                ))}
                {E2E ? <TestStrip /> : null}
              </View>
            ) : step === 'camera' ? (
              <CameraStep />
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
              />
            )}
          </Glass>
        </Animated.View>
      </Animated.View>
      <CameraPrompt open={asking} onNo={() => setAsking(false)} onYes={() => void allowCamera()} />
    </View>
  );
}
