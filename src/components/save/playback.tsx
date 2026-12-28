import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type Ref, type RefObject } from 'react';
import { Linking, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';

import { Press } from '@/components/press';
import { canSeek, openInAppLabel, playable, PLAYER_ORIGIN, playerSource, readPlayerMessage, seekScript, toggleScript, type Playable } from '@/lib/player-logic';
import { useTheme } from '@/providers/theme';

// One saved video's playback (PRD 6.5): the site's own player, shown where the poster was. Chips,
// chapters and transcript times all talk to the same player through this.

type Playback = {
  /** The video behind the link, or null when its site has no player (the link then opens outside). */
  media: Playable | null;
  url: string | null;
  platform: string | null;
  /** The player is on screen. */
  active: boolean;
  playing: boolean;
  /** Seconds. The moment asked for until the player reports its own. */
  current: number;
  duration: number | null;
  /** The site refused to play it here. */
  failed: boolean;
  /** Starts the player at a moment, or moves it there when it is already on screen. */
  playAt: (seconds: number) => void;
  toggle: () => void;
  stop: () => void;
  openOutside: () => void;
};

type PlayerPlumbing = { start: number; round: number; onMessage: (event: WebViewMessageEvent) => void; /** The page could not be loaded, or the web view's process stopped. */ onStopped: () => void };

// The web view's own typing does not take a ref together with its props.
const Web = WebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebView> }>;

const PlaybackContext = createContext<Playback | null>(null);
const PlumbingContext = createContext<PlayerPlumbing | null>(null);
/** The web view the player runs in, so that a tap elsewhere can tell it where to go. */
const WebContext = createContext<RefObject<WebView | null> | null>(null);

type Now = { active: boolean; start: number; round: number; playing: boolean; current: number; duration: number | null; failed: boolean };
/** How long a player may take to say its first word. */
const SILENCE_MS = 15_000;
const IDLE: Now = { active: false, start: 0, round: 0, playing: false, current: 0, duration: null, failed: false };

export function PlaybackProvider({ url, platform, duration, children }: { url: string | null; platform: string | null; duration: number | null; children: ReactNode }) {
  const media = useMemo(() => playable(url), [url]);
  const [now, setNow] = useState<Now>(IDLE);
  const web = useRef<WebView | null>(null);
  /** A working player is on screen. Kept beside the state so that a tap can act on it at once. */
  const shown = useRef(false);

  const openOutside = useCallback(() => {
    if (url) void Linking.openURL(url).catch(() => undefined);
  }, [url]);

  const playAt = useCallback(
    (seconds: number) => {
      if (!media) return openOutside();
      const moves = canSeek(media.kind);
      const at = moves ? Math.max(0, Math.floor(seconds)) : 0;
      // A player that is on screen and can be moved is told where to go. Otherwise it starts
      // (again): one that cannot be moved, and one that failed, which gets another try.
      if (shown.current && moves) {
        web.current?.injectJavaScript(seekScript(at));
        setNow((was) => ({ ...was, current: at, playing: true }));
        return;
      }
      shown.current = true;
      setNow((was) => ({ ...IDLE, active: true, start: at, current: at, round: was.round + 1 }));
    },
    [media, openOutside],
  );

  const toggle = useCallback(() => {
    if (!media) return openOutside();
    if (shown.current) {
      web.current?.injectJavaScript(toggleScript());
      return;
    }
    shown.current = true;
    setNow((was) => ({ ...IDLE, active: true, round: was.round + 1 }));
  }, [media, openOutside]);

  const stop = useCallback(() => {
    shown.current = false;
    setNow((was) => ({ ...IDLE, round: was.round }));
  }, []);

  /** The player has said something since it was last started. */
  const heard = useRef(false);

  const onStopped = useCallback(() => {
    shown.current = false;
    setNow((was) => (was.active ? { ...was, failed: true, playing: false } : was));
  }, []);

  // A player that says nothing at all is not left as a black box: after a while it counts as refused.
  const { active: on, round } = now;
  useEffect(() => {
    if (!on) return;
    heard.current = false;
    const timer = setTimeout(() => {
      if (!heard.current) onStopped();
    }, SILENCE_MS);
    return () => clearTimeout(timer);
  }, [on, round, onStopped]);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    const said = readPlayerMessage(event.nativeEvent.data);
    if (!said) return;
    heard.current = true;
    // After a refusal the next Play starts the player afresh.
    if (said.type === 'error') shown.current = false;
    setNow((was) => {
      if (!was.active) return was;
      if (said.type === 'time') return { ...was, current: said.current, duration: said.duration ?? was.duration };
      if (said.type === 'state') return { ...was, playing: said.playing };
      if (said.type === 'error') return { ...was, failed: true, playing: false };
      return was;
    });
  }, []);

  const { active, playing, current: seconds, failed } = now;
  const length = now.duration ?? duration;
  const value = useMemo<Playback>(
    () => ({ media, url, platform, active, playing, current: seconds, duration: length, failed, playAt, toggle, stop, openOutside }),
    [media, url, platform, active, playing, seconds, length, failed, playAt, toggle, stop, openOutside],
  );
  const plumbing = useMemo<PlayerPlumbing>(() => ({ start: now.start, round: now.round, onMessage, onStopped }), [now.start, now.round, onMessage, onStopped]);

  return (
    <PlaybackContext value={value}>
      <PlumbingContext value={plumbing}>
        <WebContext value={web}>{children}</WebContext>
      </PlumbingContext>
    </PlaybackContext>
  );
}

export function usePlayback(): Playback {
  const value = use(PlaybackContext);
  if (!value) throw new Error('usePlayback needs a PlaybackProvider');
  return value;
}

/** The same, for parts that are also drawn where nothing can be played (a list of blocks in a preview). */
export const usePlaybackMaybe = (): Playback | null => use(PlaybackContext);

/**
 * The site's player. Drawn only while `active`; there is one per provider. When the site refuses
 * (some videos may not be embedded), it says so and offers the way out to the app.
 */
export function Player({ style }: { style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const playback = usePlayback();
  const plumbing = use(PlumbingContext);
  const web = use(WebContext);
  const { media } = playback;
  const page = useMemo(() => (media && plumbing ? playerSource(media, plumbing.start) : null), [media, plumbing]);
  if (!media || !plumbing || !page || !playback.active) return null;

  if (playback.failed) {
    return (
      <View style={[{ backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24 }, style]} testID="player-failed">
        <Text style={{ fontSize: 15, color: colors.t2, textAlign: 'center' }}>This video can’t be played here.</Text>
        <Press onPress={playback.openOutside} accessibilityRole="button" accessibilityLabel={openInAppLabel(media.kind)} style={{ height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: colors.control, justifyContent: 'center' }}>
          <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>{openInAppLabel(media.kind)}</Text>
        </Press>
      </View>
    );
  }

  return (
    <View style={[{ backgroundColor: '#000', overflow: 'hidden' }, style]} testID="player">
      <Web
        key={plumbing.round}
        ref={web ?? undefined}
        source={page}
        originWhitelist={['*']}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsFullscreenVideo
        scrollEnabled={false}
        bounces={false}
        onMessage={plumbing.onMessage}
        onContentProcessDidTerminate={plumbing.onStopped}
        onError={plumbing.onStopped}
        // The page stays where it is: a tap on the site's logo or a link opens outside Scribe.
        onShouldStartLoadWithRequest={(request) => {
          if (!request.isTopFrame || request.url.startsWith(PLAYER_ORIGIN) || request.url === 'about:blank') return true;
          void Linking.openURL(request.url).catch(() => undefined);
          return false;
        }}
        style={{ flex: 1, backgroundColor: '#000' }}
        containerStyle={{ backgroundColor: '#000' }}
      />
    </View>
  );
}
