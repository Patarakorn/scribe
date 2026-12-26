import { PERIODS, PERIOD_LABELS, TYPE_GROUPS, TYPE_GROUP_LABELS, type Chip as ContextChip, type TypeGroup } from '@scribe/shared/ask';
import { shortDate } from '@scribe/shared/dates';
import { typeLabel } from '@scribe/shared/items';
import { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { Chip } from '@/components/chip';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Label } from '@/components/save/parts';
import { Sheet } from '@/components/sheet';
import { Thumb } from '@/components/thumb';
import { contextDoneLabel, hasChip, recentSaves } from '@/lib/ask-logic';
import { pickQuestionPhoto } from '@/lib/ask-photo';
import { DismissScrollView } from '@/lib/drag-dismiss';
import { layout } from '@/lib/tokens';
import { useAsk } from '@/providers/ask';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/** How many recent saves "About something specific" offers. */
const RECENT = 2;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function Heading({ children, tight = false }: { children: string; tight?: boolean }) {
  return <Label style={{ marginTop: 18, marginHorizontal: 4, marginBottom: tight ? 4 : 8 }}>{children}</Label>;
}

function Check({ on }: { on: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        width: layout.tick,
        height: layout.tick,
        borderRadius: layout.tick / 2,
        borderWidth: 1.6,
        borderColor: on ? colors.accent : colors.t3,
        backgroundColor: on ? colors.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {on ? <Icon name="tick" small color={colors.ink} /> : null}
    </View>
  );
}

function Row({ picture, title, meta, on, onPress, testID }: { picture: React.ReactNode; title: string; meta: string; on: boolean; onPress: () => void; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Press
      haptic
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityLabel={`${title}, ${meta}`}
      accessibilityState={{ checked: on }}
      testID={testID}
      style={{ minHeight: 54, paddingVertical: 5, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14 }}>
      {picture}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: colors.t1 }}>
          {title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t2 }}>
          {meta}
        </Text>
      </View>
      <Check on={on} />
    </Press>
  );
}

/**
 * "Add context": narrows the next questions to Areas, a type of save, when it was saved, or one
 * save, or sends a photo along with the next question. What is chosen shows as chips over the field.
 */
export function ContextSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const toast = useToast();
  const { height } = useWindowDimensions();
  const { store, state } = useAsk();
  const { library } = useCapture();
  const [picking, setPicking] = useState(false);
  const chips = state.chips;
  const toggle = (chip: ContextChip) => store.toggleChip(chip);

  const recent = recentSaves(library.items, RECENT);
  // A save set from "Ask about this" stays listed, so it can be taken off here too.
  const chosen = chips.find((chip) => chip.kind === 'item');
  const chosenElsewhere = chosen && chosen.kind === 'item' && !recent.some((item) => item.id === chosen.id) ? chosen : null;
  const chosenSave = chosenElsewhere ? library.items.find((item) => item.id === chosenElsewhere.id) : undefined;
  const photoOn = chips.some((chip) => chip.kind === 'photo');

  const photo = async () => {
    if (photoOn) return store.setPhoto(null);
    if (picking) return;
    setPicking(true);
    const picked = await pickQuestionPhoto();
    setPicking(false);
    if (picked.kind === 'photo') store.setPhoto(picked.photo);
    else if (picked.kind === 'failed') toast.show({ text: 'Couldn’t read that photo. Try another.' });
  };

  return (
    <Sheet open={open} onClose={onClose} dim={0.42} testID="context-sheet" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1, paddingHorizontal: 4 }}>
        Add context
      </Text>
      <DismissScrollView style={{ maxHeight: height * 0.64 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {library.areas.length > 0 ? (
          <>
            <Heading>In an Area</Heading>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {library.areas.map((area) => {
                const chip: ContextChip = { kind: 'area', id: area.id, label: `${area.emoji} ${area.name}`.trim() };
                return <Chip key={area.id} label={chip.label} on={hasChip(chips, chip)} onPress={() => toggle(chip)} testID={`context-area-${area.name}`} />;
              })}
            </View>
          </>
        ) : null}
        <Heading>Of a type</Heading>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {(Object.keys(TYPE_GROUPS) as TypeGroup[]).map((group) => {
            const chip: ContextChip = { kind: 'type', group, label: TYPE_GROUP_LABELS[group] };
            return <Chip key={group} label={chip.label} on={hasChip(chips, chip)} onPress={() => toggle(chip)} testID={`context-type-${group}`} />;
          })}
        </View>
        <Heading>Saved</Heading>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {PERIODS.map((period) => {
            const chip: ContextChip = { kind: 'period', period, label: PERIOD_LABELS[period] };
            return <Chip key={period} label={chip.label} on={hasChip(chips, chip)} onPress={() => toggle(chip)} testID={`context-period-${period}`} />;
          })}
        </View>
        <Heading tight>About something specific</Heading>
        {chosenElsewhere ? (
          <Row
            picture={
              chosenSave ? (
                <Thumb item={chosenSave} size={42} radius={10} iconSize={20} />
              ) : (
                <View style={{ width: 42, height: 42, borderRadius: 10, borderCurve: 'continuous', backgroundColor: colors.field, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="doc" size={20} color={colors.t2} />
                </View>
              )
            }
            title={chosenElsewhere.label}
            meta={chosenSave ? `${typeLabel(chosenSave.type)} · saved ${shortDate(new Date(chosenSave.captured_at), zone())}` : 'The save you asked about'}
            on
            onPress={() => toggle(chosenElsewhere)}
          />
        ) : null}
        {recent.map((item) => {
          const chip: ContextChip = { kind: 'item', id: item.id, label: (item.title ?? 'This save').slice(0, 120) };
          return (
            <Row
              key={item.id}
              picture={<Thumb item={item} size={42} radius={10} iconSize={20} />}
              title={item.title ?? 'Save'}
              meta={`${typeLabel(item.type)} · saved ${shortDate(new Date(item.captured_at), zone())}`}
              on={hasChip(chips, chip)}
              onPress={() => toggle(chip)}
              testID={`context-item-${item.id}`}
            />
          );
        })}
        <Row
          picture={
            <View style={{ width: 42, height: 42, borderRadius: 10, borderCurve: 'continuous', backgroundColor: colors.field, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="camera" size={20} color={colors.t2} />
            </View>
          }
          title="A photo or screenshot"
          meta="This question only"
          on={photoOn}
          onPress={() => void photo()}
          testID="context-photo"
        />
      </DismissScrollView>
      <PrimaryButton label={contextDoneLabel(chips.length)} onPress={onClose} style={{ marginTop: 14 }} testID="context-done" />
    </Sheet>
  );
}
