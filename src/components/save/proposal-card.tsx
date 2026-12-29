import { rowMetaLine } from '@scribe/shared/files';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { ShimmerText } from '@/components/shimmer';
import { Thumb } from '@/components/thumb';
import type { ItemRow } from '@/lib/library-logic';
import { acceptProposal, declineProposal, undoCombine, undoLink } from '@/lib/relations';
import { combiningGuide, proposalFor, proposalSaves } from '@/lib/relations-logic';
import { useOpenSave, useReplaceSave } from '@/lib/routes';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** Longer than most toasts: this Undo takes back the most a single tap changes. */
const COMBINED_MS = 6000;

/** One of the other saves an offer is about: its picture and title, and a tap opens it. */
function OfferedSave({ item }: { item: ItemRow }) {
  const { colors } = useTheme();
  const openSave = useOpenSave();
  return (
    <Press
      onPress={() => openSave(item.id)}
      accessibilityRole="button"
      accessibilityLabel={item.title ?? 'Save'}
      accessibilityHint="Opens this save"
      testID={`proposal-save-${item.id}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: layout.minTouch, paddingVertical: 4 }}>
      <Thumb item={item} size={36} radius={9} iconSize={17} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>
          {item.title ?? 'Still being read'}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 12.5, color: colors.t3 }}>
          {rowMetaLine(item, zone())}
        </Text>
      </View>
      <Icon name="chevRight" small color={colors.t3} />
    </Press>
  );
}

/**
 * Scribe's offer at the top of a save (PRD 10.4): combine it with related saves into one guide,
 * or link the AI chat that is about it. The card names the other saves, each a way to open it,
 * and shows on every save the offer is about (M10). Not now ends the offer for good. Combine
 * takes a moment, because the guide is written from its sources: the card says so, and when the
 * guide is ready it takes this save's place on screen, with Undo.
 */
export function ProposalCard({ itemId }: { itemId: string }) {
  const { colors } = useTheme();
  const { library } = useCapture();
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  const replaceSave = useReplaceSave();
  const proposal = proposalFor(library, itemId, zone());
  const others = proposal ? proposalSaves(library, proposal, itemId) : [];

  // The guide being written from this save, whether Combine was tapped here or somewhere else.
  const [sending, setSending] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [watched, setWatched] = useState<string | null>(null);
  // The guide whose writing has ended, and how: said once, in the effect below.
  const [ended, setEnded] = useState<{ id: string; outcome: 'ready' | 'failed' } | null>(null);
  const writing = (asked !== ended?.id ? asked : null) ?? combiningGuide(library, itemId);
  if (writing && writing !== watched) setWatched(writing);

  const guide = watched ? library.items.find((item) => item.id === watched) : undefined;
  // Written, or given up on: a guide that could not be written is removed and the offer comes back.
  const outcome = !watched ? null : guide?.status === 'ready' ? 'ready' : guide?.status === 'failed' || (!guide && proposal?.kind === 'combined' && !sending) ? 'failed' : null;
  if (watched && outcome && ended?.id !== watched) setEnded({ id: watched, outcome });

  useEffect(() => {
    if (!ended || !userId) return;
    if (ended.outcome === 'failed') {
      toast.show({ text: 'Couldn’t combine these. Try again.' });
      return;
    }
    const guideId = ended.id;
    toast.show({
      text: 'Combined into one save',
      durationMs: COMBINED_MS,
      actions: [
        {
          label: 'Undo',
          onPress: () =>
            void undoCombine(userId, guideId).then((ok) => {
              if (ok) replaceSave(itemId);
              else toast.show({ text: 'Couldn’t undo that. Try again.' });
            }),
        },
      ],
    });
    replaceSave(guideId);
    // Only a guide's writing ending starts this: the toast and the route are the same from one render to the next.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended]);

  const combining = sending || Boolean(watched && ended?.id !== watched);
  if (!proposal && !combining) return null;

  const accept = async () => {
    if (!userId || !proposal) return;
    if (proposal.kind === 'combined') setSending(true);
    const answered = await acceptProposal(userId, proposal);
    setSending(false);
    if (!answered.ok) {
      toast.show({ text: proposal.kind === 'combined' ? 'Couldn’t combine these. Try again.' : 'Couldn’t link these. Try again.' });
      return;
    }
    if (proposal.kind === 'combined') return setAsked(answered.guideId);
    const [chatId] = proposal.otherIds;
    toast.show({
      text: 'Linked',
      actions: [
        {
          label: 'Undo',
          onPress: () =>
            void undoLink(userId, proposal.itemId, chatId).then((ok) => {
              if (!ok) toast.show({ text: 'Couldn’t undo that. Try again.' });
            }),
        },
      ],
    });
  };
  const notNow = () => {
    if (!userId || !proposal) return;
    void declineProposal(userId, proposal).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save that. Try again.' });
    });
  };

  const button = { minHeight: layout.minTouch, paddingHorizontal: 10, justifyContent: 'center' as const };
  return (
    <Glass radius={22} testID="proposal-card" style={{ paddingTop: 14, paddingRight: 8, paddingBottom: 4, paddingLeft: 16, marginBottom: 22 }}>
      <View style={{ paddingRight: 8, gap: 3 }}>
        <Text accessibilityRole="header" style={{ fontSize: 16.5, fontWeight: '600', lineHeight: 21, color: colors.t1 }}>
          {combining ? 'Combining into one save' : proposal!.title}
        </Text>
        {combining ? (
          <Text style={{ fontSize: 13, lineHeight: 17, color: colors.t3 }}>Your saves stay where they are until the guide is ready.</Text>
        ) : proposal!.reason ? (
          <Text style={{ fontSize: 13, lineHeight: 17, color: colors.t3 }}>{proposal!.reason}</Text>
        ) : null}
        {combining || others.length === 0 ? null : (
          <View style={{ marginTop: 8 }} testID="proposal-saves">
            {others.map((item) => (
              <OfferedSave key={item.id} item={item} />
            ))}
          </View>
        )}
      </View>
      {combining ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Combining" accessibilityLiveRegion="polite" testID="proposal-combining" style={{ minHeight: layout.minTouch, paddingRight: 10, alignItems: 'flex-end', justifyContent: 'center' }}>
          <ShimmerText style={{ fontSize: 15, fontWeight: '600' }}>Combining…</ShimmerText>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 2 }}>
          <Press onPress={notNow} accessibilityRole="button" accessibilityLabel="Not now" testID="proposal-not-now" style={button}>
            <Text style={{ fontSize: 15, fontWeight: '500', color: colors.t2 }}>Not now</Text>
          </Press>
          <Press haptic onPress={() => void accept()} accessibilityRole="button" accessibilityLabel={proposal!.cta} testID="proposal-accept" style={button}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>{proposal!.cta}</Text>
          </Press>
        </View>
      )}
    </Glass>
  );
}
