import { sourceLine, typeLabel } from '@scribe/shared/items';
import { linkLabel } from '@scribe/shared/links';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { WebView } from 'react-native-webview';

import { CircleButton } from '@/components/circle-button';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { savePicture } from '@/components/save/original';
import { Picture } from '@/components/save/parts';
import { DismissScroll, DismissScrollView, useDragToDismiss } from '@/lib/drag-dismiss';
import { serif } from '@/lib/fonts';
import { useFrame } from '@/lib/frame';
import { useSave } from '@/lib/save';
import type { SaveDetail } from '@/lib/save-logic';
import { useSignedUrl } from '@/lib/signed-url';
import { openInAppLabel, playable } from '@/lib/player-logic';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const PAPER = '#f4f1ea';
const PAPER_INK = '#1c1915';
const SETTLE = { duration: 300, dampingRatio: 1 } as const;

/**
 * A picture that can be pinched larger and dragged while it is. Two taps put it back.
 * `onZoom` says whether it is larger than it fits: only then does a drag move the picture
 * instead of closing the viewer.
 */
function Zoomable({ children, zoomed, onZoom }: { children: React.ReactNode; zoomed: boolean; onZoom: (zoomed: boolean) => void }) {
  const scale = useSharedValue(1);
  const from = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const fromX = useSharedValue(0);
  const fromY = useSharedValue(0);

  const reset = () => {
    'worklet';
    scale.set(withSpring(1, SETTLE));
    x.set(withSpring(0, SETTLE));
    y.set(withSpring(0, SETTLE));
    scheduleOnRN(onZoom, false);
  };
  const pinch = Gesture.Pinch()
    .onStart(() => {
      from.set(scale.get());
    })
    .onUpdate((event) => {
      scale.set(Math.max(0.6, Math.min(5, from.get() * event.scale)));
    })
    .onEnd(() => {
      if (scale.get() <= 1) return reset();
      if (scale.get() > 4) scale.set(withSpring(4, SETTLE));
      scheduleOnRN(onZoom, true);
    });
  const pan = Gesture.Pan()
    .enabled(zoomed)
    .minPointers(1)
    .onStart(() => {
      fromX.set(x.get());
      fromY.set(y.get());
    })
    .onUpdate((event) => {
      if (scale.get() <= 1) return;
      x.set(fromX.get() + event.translationX);
      y.set(fromY.get() + event.translationY);
    });
  const twice = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.get() > 1) return reset();
      scale.set(withSpring(2.5, SETTLE));
      scheduleOnRN(onZoom, true);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }] }));

  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, twice)}>
      <Animated.View style={[{ flex: 1 }, style]}>{children}</Animated.View>
    </GestureDetector>
  );
}

function Pdf({ path }: { path: string }) {
  const source = useSignedUrl('originals', path);
  if (!source) return <View style={{ flex: 1 }} />;
  return <WebView source={{ uri: source.uri }} originWhitelist={['*']} style={{ flex: 1, backgroundColor: '#000' }} containerStyle={{ backgroundColor: '#000' }} testID="viewer-pdf" />;
}

/** A link's way out: a video in its app, a page in the browser inside Scribe. */
function openLink(url: string) {
  if (playable(url)) void Linking.openURL(url).catch(() => undefined);
  else void WebBrowser.openBrowserAsync(url).catch(() => undefined);
}

/** What a save with no picture shows: its words on paper, and for a link the way to it. */
function Paper({ detail }: { detail: SaveDetail }) {
  const { item } = detail;
  const link = item.source_url;
  const label = link ? (playable(link) ? openInAppLabel(item.source_platform) : 'Open link') : '';
  const words = item.raw_text?.trim() || [item.dek, item.source_line ?? sourceLine(item.type, item.captured_at, zone())].filter(Boolean).join('\n\n');
  return (
    <DismissScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
      <View style={{ backgroundColor: PAPER, borderRadius: 18, borderCurve: 'continuous', paddingVertical: 26, paddingHorizontal: 24, gap: 10 }} testID="viewer-paper">
        <Text style={{ fontSize: 13, fontWeight: '600', color: PAPER_INK, opacity: 0.6 }}>{typeLabel(item.type)}</Text>
        <Text style={{ fontFamily: serif.semibold, fontSize: 24, lineHeight: 29, color: PAPER_INK }}>{item.title}</Text>
        {link ? (
          <Press
            onPress={() => openLink(link)}
            accessibilityRole="link"
            accessibilityLabel={`${label}, ${linkLabel(link)}`}
            testID="viewer-open-link"
            style={{ minHeight: 48, borderRadius: 14, borderCurve: 'continuous', backgroundColor: 'rgba(28,25,21,0.08)', paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: PAPER_INK }}>{label}</Text>
              <Text numberOfLines={1} style={{ fontSize: 13, color: PAPER_INK, opacity: 0.6 }}>
                {linkLabel(link)}
              </Text>
            </View>
            <Icon name="out" small color={PAPER_INK} />
          </Press>
        ) : null}
        <Text selectable style={{ fontSize: 15.5, lineHeight: 23, color: PAPER_INK }}>
          {words}
        </Text>
      </View>
    </DismissScrollView>
  );
}

type ViewerProps = {
  itemId: string;
  /** Under the picture. From a save: its headline and source line. From Files: the stored name and when it was added. */
  title: string;
  meta: string;
  onClose: () => void;
};

/**
 * A save's original, full screen on black (PRD 6.5 and 6.11): a picture to pinch, a PDF to page through, or the words of a note.
 * A swipe down closes it, unless the picture is zoomed in. A PDF keeps its own scrolling, so it closes with the X.
 */
export function Viewer({ itemId, title, meta, onClose }: ViewerProps) {
  const { reduceMotion } = useTheme();
  const frame = useFrame();
  const detail = useSave(itemId).data;
  const picture = detail ? savePicture(detail) : null;
  const pdf = detail?.item.original_mime === 'application/pdf' ? detail.item.original_path : null;
  const fills = detail?.item.type === 'reel' || detail?.item.type === 'photo';
  const [zoomed, setZoomed] = useState(false);
  const dismiss = useDragToDismiss({ direction: 'down', onClose, enabled: !zoomed && !pdf });
  // The black fades as the original is pulled away, so what is behind shows through.
  const backdrop = useAnimatedStyle(() => ({ opacity: 1 - Math.min(0.6, Math.max(0, dismiss.drag.get()) / 500) }));
  const content = useAnimatedStyle(() => ({ transform: [{ translateY: dismiss.drag.get() }] }));

  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
      exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      testID="viewer"
      style={StyleSheet.absoluteFill}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, backdrop]} />
      <GestureDetector gesture={dismiss.gesture}>
        <Animated.View style={[{ flex: 1, paddingTop: frame.top(110) }, content]}>
          <DismissScroll value={dismiss.scroll}>
            <View style={{ flex: 1, overflow: 'hidden' }}>
              {!detail ? null : pdf ? (
                <Pdf path={pdf} />
              ) : picture && picture.bucket === 'originals' ? (
                <Zoomable zoomed={zoomed} onZoom={setZoomed}>
                  <Picture bucket="originals" path={picture.path} fit={fills ? 'cover' : 'contain'} label={title} style={{ flex: 1, backgroundColor: '#000' }} />
                </Zoomable>
              ) : (
                <Paper detail={detail} />
              )}
            </View>
            <View style={{ paddingTop: 16, paddingHorizontal: 20, paddingBottom: frame.bottom(46), gap: 3 }}>
              <Text numberOfLines={2} style={{ fontSize: 16, fontWeight: '600', color: '#fff' }} testID="viewer-title">
                {title}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: 13, color: 'rgba(255,255,255,0.66)' }}>
                {meta}
              </Text>
            </View>
          </DismissScroll>
        </Animated.View>
      </GestureDetector>
      <View style={{ position: 'absolute', top: frame.top(54), right: 16 }}>
        <CircleButton icon="x" label="Close" onPress={onClose} testID="viewer-close" />
      </View>
    </Animated.View>
  );
}
