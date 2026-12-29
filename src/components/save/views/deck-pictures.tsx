import type { DeckPage } from '@scribe/shared/understand';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { createContext, use } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { thumbChunks } from '@/lib/deck-logic';
import { useSignedUrl, type Signed } from '@/lib/signed-url';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/providers/theme';

// A deck's pictures are private, so each is shown through a link that lasts an hour. Sixty slides
// are a hundred and twenty pictures: the small ones get their links twenty at a time, in one
// request, and only for the part of the strip that is mounted; a page's own picture gets its link
// when the page is the open one or next to it.

const BUCKET = 'derived';
const LINK_SECONDS = 60 * 60;
/** The same lifetimes as a single link (`signed-url.ts`): asked for again ten minutes before it runs out. */
const options = { staleTime: (LINK_SECONDS - 600) * 1000, gcTime: (LINK_SECONDS - 300) * 1000 };

/** A slide's small picture. A page drawn without one falls back on its full picture. */
const smallPath = (page: DeckPage): string => page.thumb_path || page.image_path;

type Link = readonly [path: string, uri: string];

async function signMany(paths: string[]): Promise<Link[]> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, LINK_SECONDS);
  if (error) throw error;
  // A picture that could not be signed is left out; its tile stays plain.
  return data.flatMap((entry) => (entry.path && entry.signedUrl && !entry.error ? [[entry.path, entry.signedUrl] as const] : []));
}

/** Outside the hook, so the same map is handed back until a request lands. */
function gather(results: UseQueryResult<Link[]>[]): ReadonlyMap<string, string> {
  const links = new Map<string, string>();
  for (const result of results) for (const [path, uri] of result.data ?? []) links.set(path, uri);
  return links;
}

export type ThumbLinks = ReadonlyMap<string, string>;

/** Links to the small pictures of the slides `shown.from` to `shown.to` (and the rest of their twenties), by path. */
export function useThumbLinks(pages: readonly DeckPage[], shown: { from: number; to: number }): ThumbLinks {
  return useQueries({
    queries: thumbChunks(shown, pages.length).map((chunk) => {
      const paths = pages.slice(chunk.from - 1, chunk.to).map(smallPath);
      return { queryKey: ['signed-many', BUCKET, paths] as const, queryFn: () => signMany(paths), ...options };
    }),
    combine: gather,
  });
}

/** A slide's small picture as something to draw, or null until its link has arrived. The phone keeps the picture under its path, not its link. */
export function thumbOf(links: ThumbLinks, page: DeckPage | undefined): Signed | null {
  if (!page) return null;
  const path = smallPath(page);
  const uri = links.get(path);
  return uri ? { uri, cacheKey: `${BUCKET}/${path}` } : null;
}

/** What the open deck knows about its pictures, for the pages inside the pager. */
export type DeckPictures = { thumbs: ThumbLinks; /** The slides whose full picture is wanted now: the open one and its neighbours. */ near: readonly number[] };
export const DeckPicturesContext = createContext<DeckPictures>({ thumbs: new Map(), near: [] });

type SlidePictureProps = {
  page: DeckPage;
  /** Its place in the deck, from 1. */
  n: number;
  /** Asked for by the full-screen slide, which is drawn outside the deck and cannot read its context. */
  thumb?: Signed | null;
  wanted?: boolean;
  fit?: 'cover' | 'contain';
  style?: StyleProp<ViewStyle>;
};

/**
 * One slide's picture. The small picture stands in until the full one has arrived, so a page is
 * never an empty box while it loads; the box itself is sized by whoever draws it, from the size
 * kept with the page.
 */
export function SlidePicture({ page, n, thumb, wanted, fit = 'cover', style }: SlidePictureProps) {
  const { colors } = useTheme();
  const deck = use(DeckPicturesContext);
  const small = thumb === undefined ? thumbOf(deck.thumbs, page) : thumb;
  const full = useSignedUrl(BUCKET, (wanted ?? deck.near.includes(n)) ? page.image_path : null);
  const source = full ?? small;
  if (!source) return <View style={[{ backgroundColor: colors.s2 }, style]} />;
  return (
    <Image
      source={source}
      placeholder={full ? small : null}
      placeholderContentFit={fit}
      contentFit={fit}
      transition={150}
      accessibilityIgnoresInvertColors
      accessible={false}
      style={[{ backgroundColor: colors.s2 }, style as never]}
    />
  );
}

/** A slide's small picture alone: a thumbnail in the strip, and the preview while scrubbing. */
export function ThumbPicture({ source, style }: { source: Signed | null; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  if (!source) return <View style={[{ backgroundColor: colors.s3 }, style]} />;
  return <Image source={source} contentFit="cover" transition={150} accessibilityIgnoresInvertColors accessible={false} style={[{ backgroundColor: colors.s3 }, style as never]} />;
}
