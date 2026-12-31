import { rowMetaLine } from '@scribe/shared/files';
import { Image } from 'expo-image';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Label } from '@/components/save/parts';
import { useThumbUri } from '@/components/thumb';
import { typeIcon } from '@/lib/capture-logic';
import { useOpenSave } from '@/lib/routes';
import { offerFactFrom } from '@/lib/fact-offer';
import { itemAreaIds, type AreaRow, type ItemRow, type Library } from '@/lib/library-logic';
import { useRelatedIds } from '@/lib/relations';
import { orderRelated } from '@/lib/relations-logic';
import { setSaveAreas } from '@/lib/save';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const slug = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-');
const inOrder = (library: Library) => [...library.areas].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));

/** The Areas a save is filed under, in the order the Areas screen shows them. */
export function useSaveAreas(itemId: string): AreaRow[] {
  const { library } = useCapture();
  const ids = itemAreaIds(library, itemId);
  return inOrder(library).filter((area) => ids.includes(area.id));
}

const CHIP = { height: 36, borderRadius: 18, flexDirection: 'row', alignItems: 'center' } as const;

/**
 * The Areas of a save as chips: tap × to take it out of one, "Add Area" to file it under another
 * (PRD 6.5). Each change is remembered as a correction, so Scribe files the next one better.
 */
export function AreaChips({ itemId }: { itemId: string }) {
  const { colors } = useTheme();
  const { library, openAreaForm } = useCapture();
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  const [adding, setAdding] = useState(false);

  const memberIds = itemAreaIds(library, itemId);
  const all = inOrder(library);
  const members = all.filter((area) => memberIds.includes(area.id));
  const others = all.filter((area) => !memberIds.includes(area.id));

  const file = (ids: string[]) => {
    if (!userId) return;
    void setSaveAreas(userId, itemId, ids).then((ok) => {
      if (!ok) return toast.show({ text: 'Couldn’t change the Areas. Try again.' });
      // The same move made twice may be a habit worth one line in Profile (PRD 11).
      if (ids.length > 0) void offerFactFrom(userId, { kind: 'area', item_id: itemId }, toast.show);
    });
  };

  // M17: a new Area made here takes this save, beside the Areas it is in already.
  const newArea = (
    <Press
      haptic
      onPress={() => {
        setAdding(false);
        openAreaForm({ hint: 'This save goes into it too.', onCreated: (area) => file([...memberIds.filter((id) => id !== area.id), area.id]) });
      }}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityLabel="New Area"
      accessibilityHint="Makes an Area and adds this save to it"
      testID="save-new-area"
      style={[CHIP, { gap: 5, paddingLeft: 10, paddingRight: 13, boxShadow: `inset 0 0 0 1.5px ${colors.line}` }]}>
      <Icon name="plus" small color={colors.t2} />
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>
        New Area…
      </Text>
    </Press>
  );

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} testID="area-chips">
      {members.map((area) => (
        <View key={area.id} style={[CHIP, { backgroundColor: colors.soft, paddingLeft: 13 }]} testID={`member-${slug(area.name)}`}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: colors.accent }}>
            {area.emoji} {area.name}
          </Text>
          <Press
            onPress={() => file(memberIds.filter((id) => id !== area.id))}
            hitSlop={{ top: 4, bottom: 4, right: 4 }}
            accessibilityRole="button"
            accessibilityLabel={`Remove from ${area.name}`}
            testID={`remove-from-${slug(area.name)}`}
            style={{ width: 34, height: 36, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" small color={colors.accent} />
          </Press>
        </View>
      ))}
      {adding || members.length === 0 ? (
        [...others.map((area) => (
          <Press
            key={area.id}
            haptic
            onPress={() => {
              setAdding(false);
              file([...memberIds, area.id]);
            }}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="button"
            accessibilityLabel={`Add to ${area.name}`}
            testID={`add-to-${slug(area.name)}`}
            style={[CHIP, { gap: 5, paddingLeft: 10, paddingRight: 13, boxShadow: `inset 0 0 0 1.5px ${colors.line}` }]}>
            <Icon name="plus" small color={colors.t2} />
            <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>
              {area.emoji} {area.name}
            </Text>
          </Press>
        )), <View key="new">{newArea}</View>]
      ) : others.length > 0 ? (
        <Press
          onPress={() => setAdding(true)}
          hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel="Add to another Area"
          testID="add-area"
          style={[CHIP, { gap: 5, paddingLeft: 10, paddingRight: 13, boxShadow: `inset 0 0 0 1.5px ${colors.line}` }]}>
          <Icon name="plus" small color={colors.t2} />
          <Text style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>Add Area</Text>
        </Press>
      ) : (
        newArea
      )}
    </View>
  );
}

function RelatedCard({ item }: { item: ItemRow }) {
  const { colors } = useTheme();
  const source = useThumbUri(item.id, item.thumb_path);
  const openSave = useOpenSave();
  return (
    <Press
      onPress={() => openSave(item.id)}
      accessibilityRole="button"
      accessibilityLabel={item.title ?? 'Save'}
      testID={`related-${item.id}`}
      style={{ width: 140, gap: 3 }}>
      {source ? (
        <Image source={source} contentFit="cover" transition={150} accessibilityIgnoresInvertColors style={{ width: 140, height: 96, borderRadius: 14, backgroundColor: colors.s2, marginBottom: 5 }} />
      ) : (
        <View style={{ width: 140, height: 96, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center', marginBottom: 5 }}>
          <Icon name={typeIcon(item.type)} size={26} color={colors.t2} />
        </View>
      )}
      <Text numberOfLines={2} style={{ fontSize: 14, fontWeight: '600', lineHeight: 18, color: colors.t1 }}>
        {item.title}
      </Text>
      <Text numberOfLines={1} style={{ fontSize: 12, color: colors.t3 }}>
        {rowMetaLine(item, zone())}
      </Text>
    </Press>
  );
}

/**
 * What every opened save ends with: other saves beside it, then its Areas.
 * Related shows the saves nearest to this one by what they say, and saves from the same Area when there are few.
 */
export function SaveFooter({ itemId, side }: { itemId: string; /** The page's side padding, so the cards scroll to the screen's edge. */ side: number }) {
  const { library } = useCapture();
  const nearest = useRelatedIds(itemId);
  const related = orderRelated(library, itemId, nearest.data ?? null);
  return (
    <View>
      {related.length > 0 ? (
        <View style={{ marginTop: 38 }}>
          <Label>Related</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -side }} contentContainerStyle={{ gap: 12, paddingHorizontal: side }}>
            {related.map((item) => (
              <RelatedCard key={item.id} item={item} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      <View style={{ marginTop: 38 }}>
        <Label>Areas</Label>
        <AreaChips itemId={itemId} />
      </View>
    </View>
  );
}
