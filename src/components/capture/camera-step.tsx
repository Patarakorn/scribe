import { CameraView } from 'expo-camera';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Press } from '@/components/press';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { once } from '@/lib/motion';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const FLASH = { from: { opacity: 0.9 }, to: { opacity: 0 } } as const;

/**
 * The camera step of the capture sheet: a viewfinder, Cancel back to the sources, and the shutter.
 * While recording (M14) it is also how a photo is attached: `onPhoto` then takes the picture
 * instead of the compose sheet, and `onCancel` goes back to the recorder.
 */
export function CameraStep({ onPhoto, onCancel }: { onPhoto?: (uri: string) => void; onCancel?: () => void } = {}) {
  const { colors, reduceMotion } = useTheme();
  const { openCompose, setStep } = useCapture();
  const toast = useToast();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(0);

  const shoot = async () => {
    if (busy) return;
    setBusy(true);
    if (!reduceMotion) setFlash((count) => count + 1);
    try {
      // A simulator has no camera, so test builds photograph a stored frame.
      const uri = E2E ? (await fixtureFiles('frame'))[0]?.uri : ready ? (await camera.current?.takePictureAsync({ quality: 0.9, shutterSound: false }))?.uri : undefined;
      if (!uri) throw new Error('no picture');
      // The photo goes to the compose sheet, where it can be given context before it is saved (M13).
      if (onPhoto) onPhoto(uri);
      else openCompose([{ uri, type: 'photo' }]);
    } catch {
      setBusy(false);
      toast.show({ text: 'Couldn’t take the photo. Try again.' });
    }
  };

  return (
    <View>
      <View style={{ height: 470, borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: '#000' }}>
        <CameraView ref={camera} facing="back" onCameraReady={() => setReady(true)} accessibilityLabel="Camera preview" style={StyleSheet.absoluteFill} />
        {flash > 0 ? (
          <Animated.View
            key={flash}
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: '#fff', opacity: 0, ...once(FLASH, motion.shutter.duration) },
            ]}
          />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 16, paddingHorizontal: 12 }}>
        <Press
          onPress={onCancel ?? (() => setStep('home'))}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          testID="camera-cancel"
          style={{ minHeight: layout.minTouch, minWidth: 64, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 16, color: colors.t2 }}>Cancel</Text>
        </Press>
        <Press
          onPress={shoot}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Take photo"
          testID="shutter"
          style={{ width: 70, height: 70, borderRadius: 35, padding: 7, boxShadow: `inset 0 0 0 3px ${colors.t1}` }}>
          <View style={{ flex: 1, borderRadius: 28, backgroundColor: colors.t1 }} />
        </Press>
        <View style={{ width: 64 }} />
      </View>
    </View>
  );
}
