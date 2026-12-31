import { originalLabel, storedName } from '@scribe/shared/files';
import { clockLabel, linkLabel } from '@scribe/shared/links';
import { linkedChatLabel, pagerLabel } from '@scribe/shared/relate';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Label, Picture, tabular } from '@/components/save/parts';
import { Player, usePlayback } from '@/components/save/playback';
import { typeIcon } from '@/lib/capture-logic';
import { openInAppLabel, playerHeight } from '@/lib/player-logic';
import { linkedChats } from '@/lib/relations-logic';
import { useOpenSave } from '@/lib/routes';
import type { SaveDetail } from '@/lib/save-logic';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Where a save's picture is kept: the saved image itself, else the picture that leads its article, else its thumbnail. */
export function savePicture(detail: SaveDetail): { bucket: 'originals' | 'derived'; path: string } | null {
  const { item } = detail;
  if (item.original_path && item.original_mime?.startsWith('image/')) return { bucket: 'originals', path: item.original_path };
  if (item.article?.hero?.path) return { bucket: 'originals', path: item.article.hero.path };
  return item.thumb_path ? { bucket: 'derived', path: item.thumb_path } : null;
}

/** A saved video: its poster, which becomes the site's own player on Play, the moments worth jumping to, and the way out to the app. */
function VideoOriginal({ detail }: { detail: SaveDetail }) {
  const { colors } = useTheme();
  const playback = usePlayback();
  const [width, setWidth] = useState(0);
  const { item } = detail;
  const picture = savePicture(detail);
  const marks = item.article?.marks ?? [];
  const length = playback.duration;
  const poster = item.type === 'reel' ? 250 : 196;
  const height = playback.active && playback.media ? playerHeight(playback.media.kind, width) : poster;
  const share = length ? Math.min(100, Math.max(0, (playback.current / length) * 100)) : 0;

  return (
    <View style={{ backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous', overflow: 'hidden' }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} testID="original-video">
      <View style={{ height, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
        {playback.active ? (
          <Player style={StyleSheet.absoluteFill} />
        ) : (
          <>
            {picture ? <Picture bucket={picture.bucket} path={picture.path} style={StyleSheet.absoluteFill} /> : null}
            <Press onPress={playback.toggle} accessibilityRole="button" accessibilityLabel="Play" testID="original-play">
              <Glass radius={30} style={{ width: 60, height: 60, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="play" size={26} color={colors.t1} />
              </Glass>
            </Press>
          </>
        )}
      </View>
      <View
        accessible
        accessibilityLabel={length ? `At ${clockLabel(playback.current)} of ${clockLabel(length)}` : `At ${clockLabel(playback.current)}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 12 }}>
        <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]} testID="original-time">
          {clockLabel(playback.current)}
        </Text>
        <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.s3, overflow: 'hidden' }}>
          <View style={{ width: `${share}%`, height: 4, borderRadius: 2, backgroundColor: colors.t1 }} />
        </View>
        {length ? <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]}>{clockLabel(length)}</Text> : null}
      </View>
      {marks.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 14, paddingBottom: 14 }}>
          {marks.map((mark) => (
            <Press
              key={`${mark.time}-${mark.label}`}
              haptic
              onPress={() => playback.playAt(mark.time)}
              hitSlop={{ top: 6, bottom: 6 }}
              accessibilityRole="button"
              accessibilityLabel={`Play from ${clockLabel(mark.time)}, ${mark.label}`}
              testID={`mark-${mark.time}`}
              style={{ height: 32, paddingHorizontal: 11, borderRadius: 16, backgroundColor: colors.s3, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[tabular, { fontSize: 13, color: colors.t2 }]}>{clockLabel(mark.time)}</Text>
              <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t1 }}>
                {mark.label}
              </Text>
            </Press>
          ))}
        </ScrollView>
      ) : null}
      {item.source_url ? (
        <Press
          onPress={playback.openOutside}
          accessibilityRole="link"
          accessibilityLabel={openInAppLabel(item.source_platform)}
          testID="original-open-app"
          style={{ minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line }}>
          <Text style={{ fontSize: 14.5, fontWeight: '500', color: colors.t2 }}>{openInAppLabel(item.source_platform)}</Text>
          <Icon name="out" small color={colors.t3} />
        </Press>
      ) : null}
    </View>
  );
}

type Page = NonNullable<SaveDetail['item']['article']>['pages'][number];
const PAGE_HEIGHT = 300;

/** A combined guide keeps every source (PRD 10.4): one page at a time, with the source named under it. */
function Pager({ pages, onOpen }: { pages: readonly Page[]; onOpen: (itemId: string) => void }) {
  const { colors } = useTheme();
  const [at, setAt] = useState(0);
  const index = Math.min(at, pages.length - 1);
  const page = pages[index];
  const label = pagerLabel(page.label, index, pages.length);
  const arrow = (to: number, name: 'chevLeft' | 'chevRight', says: string, testID: string) => {
    const off = to < 0 || to >= pages.length;
    return (
      <Press
        haptic
        onPress={() => setAt(to)}
        disabled={off}
        accessibilityRole="button"
        accessibilityLabel={says}
        accessibilityState={{ disabled: off }}
        testID={testID}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: off ? 0.3 : 1 }}>
        <Icon name={name} size={20} color={colors.t2} />
      </Press>
    );
  };
  const opens = page.item_id;
  return (
    <View style={{ backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous', overflow: 'hidden' }} testID="original-pager">
      <Press
        onPress={opens ? () => onOpen(opens) : undefined}
        disabled={!opens}
        accessibilityRole="button"
        accessibilityLabel={`Open ${page.label} full screen`}
        testID="pager-page"
        style={{ height: PAGE_HEIGHT, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
        {page.path && page.bucket ? (
          <Picture key={page.path} bucket={page.bucket} path={page.path} position="top" style={StyleSheet.absoluteFill} />
        ) : (
          <Icon name="doc" size={34} color={colors.t3} />
        )}
      </Press>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: 4 }}>
        {arrow(index - 1, 'chevLeft', 'Previous page', 'pager-prev')}
        <Text numberOfLines={1} accessibilityLiveRegion="polite" testID="pager-label" style={[tabular, { flex: 1, textAlign: 'center', fontSize: 14, color: colors.t2 }]}>
          {label}
        </Text>
        {arrow(index + 1, 'chevRight', 'Next page', 'pager-next')}
      </View>
      {/* What the person wrote under this photo when they saved it (M13). */}
      {page.note ? (
        <Text selectable accessibilityLiveRegion="polite" testID="pager-note" style={{ paddingHorizontal: 16, paddingBottom: 14, fontSize: 14.5, lineHeight: 20, textAlign: 'center', color: colors.t1 }}>
          {page.note}
        </Text>
      ) : null}
    </View>
  );
}

/** The AI chats linked to this save: each opens as its own save, which it still is. */
function LinkedChats({ itemId }: { itemId: string }) {
  const { colors } = useTheme();
  const { library } = useCapture();
  const openSave = useOpenSave();
  const chats = linkedChats(library, itemId);
  return chats.map((chat) => (
    <Press
      key={chat.id}
      onPress={() => openSave(chat.id)}
      accessibilityRole="button"
      accessibilityLabel={`${linkedChatLabel(chat.captured_at, zone())}, ${chat.title ?? ''}`}
      testID={`linked-chat-${chat.id}`}
      style={{ marginTop: 10, backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 10, paddingRight: 14 }}>
      <View style={{ width: 48, height: 48, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="chat" color={colors.t2} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: colors.t1 }}>
          {linkedChatLabel(chat.captured_at, zone())}
        </Text>
        {chat.title ? (
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {chat.title}
          </Text>
        ) : null}
      </View>
      <Icon name="chevRight" size={18} color={colors.t3} />
    </Press>
  ));
}

/**
 * What was saved, under the article (PRD 6.5). A picture, document, note or chat opens full screen.
 * A video plays where its poster is. A web page is named by its address and opens in the browser inside Scribe.
 * A combined guide pages through its sources, and a linked AI chat sits under whichever of these it is.
 */
export function Original({ detail, onOpen, onOpenSource }: { detail: SaveDetail; onOpen: () => void; /** One source of a combined guide, full screen. */ onOpenSource?: (itemId: string) => void }) {
  const { colors } = useTheme();
  const { item } = detail;
  const picture = savePicture(detail);
  const card = { backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous' as const, overflow: 'hidden' as const };
  const pages = item.article?.pages ?? [];

  if (pages.length > 0) {
    return (
      <View style={{ marginTop: 38 }}>
        <Label>Original</Label>
        <Pager pages={pages} onOpen={(id) => onOpenSource?.(id)} />
        <LinkedChats itemId={item.id} />
      </View>
    );
  }

  if (item.type === 'reel' || item.type === 'video') {
    return (
      <View style={{ marginTop: 38 }}>
        <Label>Original</Label>
        <VideoOriginal detail={detail} />
        <LinkedChats itemId={item.id} />
      </View>
    );
  }

  const title = originalLabel(item, zone());
  return (
    <View style={{ marginTop: 38 }}>
      <Label>Original</Label>
      <Press
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={item.source_url ? `Open ${linkLabel(item.source_url)}` : `Open ${title} full screen`}
        testID="original-open"
        style={[card, { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, paddingLeft: 10, paddingRight: 14 }]}>
        {picture ? (
          <Picture bucket={picture.bucket} path={picture.path} position="top left" style={{ width: 66, height: 88, borderRadius: 10 }} />
        ) : (
          <View style={{ width: 52, height: 52, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={typeIcon(item.type)} color={colors.t2} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
            {title}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {item.source_url ? linkLabel(item.source_url) : storedName(item, zone())}
          </Text>
        </View>
        <Icon name="out" size={20} color={colors.t3} />
      </Press>
      <LinkedChats itemId={item.id} />
    </View>
  );
}
