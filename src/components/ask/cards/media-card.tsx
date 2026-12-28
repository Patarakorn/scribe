import type { MediaCard as MediaCardData } from '@scribe/shared/ask';
import type { ItemType } from '@scribe/shared/items';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { PlaybackProvider, Player, usePlayback } from '@/components/save/playback';
import { useThumbUri } from '@/components/thumb';
import { mediaClock } from '@/lib/ask-logic';
import { typeIcon } from '@/lib/capture-logic';
import { playerHeight } from '@/lib/player-logic';
import { useTheme } from '@/providers/theme';

/** The link, opened at the moment the answer points to where the site understands a start time. */
export function linkAt(url: string, seconds: number | null): string {
  if (!seconds || seconds <= 0) return url;
  try {
    const link = new URL(url);
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(link.hostname)) {
      link.searchParams.set('t', `${Math.floor(seconds)}s`);
      return link.toString();
    }
  } catch {
    // Not a link we can add a time to.
  }
  return url;
}

/**
 * A video or recording behind an answer, with the moment it was found at. A video whose site has a
 * player plays here, where the poster was, and "Jump to" moves it. Any other link opens at that
 * moment in the browser, and a save without a link opens as a save.
 */
export function MediaCard({ card, onOpen }: { card: MediaCardData; onOpen: (itemId: string) => void }) {
  return (
    <PlaybackProvider url={card.source_url} platform={null} duration={card.duration_seconds}>
      <Media card={card} onOpen={onOpen} />
    </PlaybackProvider>
  );
}

const POSTER = 200;

function Media({ card, onOpen }: { card: MediaCardData; onOpen: (itemId: string) => void }) {
  const { colors } = useTheme();
  const playback = usePlayback();
  const [width, setWidth] = useState(0);
  const picture = useThumbUri(card.item_id, card.thumb_path);
  const shown = playback.active && playback.media !== null;
  const at = shown ? playback.current : (card.at_seconds ?? 0);
  const length = (shown ? playback.duration : null) ?? card.duration_seconds;
  const play = (seconds: number | null) => {
    if (playback.media) playback.playAt(seconds ?? 0);
    else if (card.source_url) void WebBrowser.openBrowserAsync(linkAt(card.source_url, seconds)).catch(() => undefined);
    else onOpen(card.item_id);
  };

  return (
    <CardShell testID="card-media" style={{ overflow: 'hidden' }}>
      {shown && playback.media ? (
        <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ height: width > 0 ? playerHeight(playback.media.kind, width) : POSTER, backgroundColor: '#000' }}>
          <Player style={StyleSheet.absoluteFill} />
        </View>
      ) : (
      <Press onPress={() => play(card.at_seconds)} flashRadius={0} accessibilityRole="button" accessibilityLabel="Play" testID="media-play" style={{ height: POSTER, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
        {picture ? (
          <Image source={picture} contentFit="cover" transition={150} accessibilityIgnoresInvertColors style={StyleSheet.absoluteFill} />
        ) : (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'flex-start', paddingTop: 18 }]}>
            <Icon name={typeIcon(card.type as ItemType)} color={colors.t3} />
          </View>
        )}
        <Glass fades radius={28} style={{ width: 56, height: 56, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="play" size={26} color={colors.t1} />
        </Glass>
      </Press>
      )}
      {length ? (
        <View accessible accessibilityLabel={`At ${mediaClock(at)} of ${mediaClock(length)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 12, paddingHorizontal: 14 }}>
          <Text style={[{ fontSize: 12.5, color: colors.t2 }, tabular]}>{mediaClock(at)}</Text>
          <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.s3, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, Math.max(0, (at / length) * 100))}%`, height: 4, borderRadius: 2, backgroundColor: colors.t1 }} />
          </View>
          <Text style={[{ fontSize: 12.5, color: colors.t2 }, tabular]}>{mediaClock(length)}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 10, paddingHorizontal: 14, paddingBottom: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: colors.t1 }}>
            {card.title}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {card.meta}
          </Text>
        </View>
        {card.at_seconds !== null ? (
          <Press
            onPress={() => play(card.at_seconds)}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="button"
            accessibilityLabel={`Jump to ${mediaClock(card.at_seconds)}`}
            testID="media-jump"
            style={{ height: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: colors.s3, justifyContent: 'center' }}>
            <Text style={[{ fontSize: 14, fontWeight: '500', color: colors.t1 }, tabular]}>Jump to {mediaClock(card.at_seconds)}</Text>
          </Press>
        ) : null}
      </View>
    </CardShell>
  );
}
