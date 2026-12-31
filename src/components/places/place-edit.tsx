import { useState, type ReactNode } from 'react';
import { Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Hairline, MenuRow } from '@/components/save/parts';
import { Sheet, SHEET_INSET, SheetButton, SheetTitle } from '@/components/sheet';
import { DismissScrollView } from '@/lib/drag-dismiss';
import { haptic } from '@/lib/haptics';
import { dismissKeyboard } from '@/lib/keyboard';
import { cleanPlaceName, hitLine, moveLabel, PLACE_NAME_MAX, searchAround, searchWords } from '@/lib/place-edit-logic';
import { movePlace, placeTarget, removePlace, renamePlace } from '@/lib/place-edits';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

import { searchPlaces, type PlaceHit } from '../../../modules/place-search/src/PlaceSearch';

// Editing a saved place (M11): rename it, move its pin, remove it from the map. Reached from a
// place's card (the three dots), from a place that is not on the map yet (its row), and, for
// removing, by a swipe on a row of the list. Every edit is for the real place, in every save it
// came from.

/** What an edit needs to know of a place: a pin, or a place that is not on the map yet. */
export type EditablePlace = {
  id: string;
  merge_id?: string | null;
  name: string;
  neighborhood: string | null;
  lat: number | null;
  lng: number | null;
  item_ids?: readonly string[];
  item_id?: string;
};

type Step = 'menu' | 'rename' | 'move';
const REMOVE_TOAST_MS = 6500;
const field = (colors: { field: string; t1: string }) =>
  ({ height: layout.field.height, borderRadius: layout.field.radius, borderCurve: 'continuous', backgroundColor: colors.field, paddingHorizontal: layout.field.paddingX, paddingVertical: 0, fontSize: 16.5, color: colors.t1 }) as const;

function Rename({ place, onSave, onBack }: { place: EditablePlace; onSave: (name: string) => void; onBack: () => void }) {
  const { colors } = useTheme();
  const [name, setName] = useState(place.name);
  const clean = cleanPlaceName(name);
  const ready = clean !== null && clean !== place.name;
  return (
    <>
      <SheetTitle>Rename</SheetTitle>
      <TextInput
        value={name}
        onChangeText={setName}
        onSubmitEditing={() => ready && onSave(name)}
        autoFocus
        maxLength={PLACE_NAME_MAX}
        placeholder="Name"
        placeholderTextColor={colors.t3}
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        autoCapitalize="words"
        returnKeyType="done"
        accessibilityLabel="Place name"
        testID="place-edit-name"
        style={field(colors)}
      />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
        <SheetButton label="Back" width={110} onPress={onBack} testID="place-edit-back" />
        <PrimaryButton label="Save" dimmed={!ready} onPress={() => onSave(name)} style={{ flex: 1 }} testID="place-edit-save" />
      </View>
    </>
  );
}

function Move({ place, onPick, onBack }: { place: EditablePlace; onPick: (hit: PlaceHit) => void; onBack: () => void }) {
  const { colors } = useTheme();
  const [words, setWords] = useState(() => searchWords(place));
  /** What Maps answered for the words last looked for; null before the first search. */
  const [hits, setHits] = useState<readonly PlaceHit[] | null>(null);
  const [looking, setLooking] = useState(false);
  const ready = words.trim() !== '' && !looking;

  const search = async () => {
    if (!ready) return;
    setLooking(true);
    const found = await searchPlaces(words.trim(), searchAround(place));
    setHits(found.slice(0, 6));
    setLooking(false);
  };

  return (
    <>
      <SheetTitle>{moveLabel(place)}</SheetTitle>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TextInput
          value={words}
          onChangeText={setWords}
          onSubmitEditing={() => void search()}
          autoFocus
          placeholder="Name or address"
          placeholderTextColor={colors.t3}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search Maps"
          testID="place-edit-search"
          style={[field(colors), { flex: 1 }]}
        />
        <Press
          onPress={() => void search()}
          disabled={!ready}
          accessibilityRole="button"
          accessibilityLabel="Search"
          accessibilityState={{ disabled: !ready, busy: looking }}
          testID="place-edit-search-go"
          style={{ width: layout.field.height, height: layout.field.height, borderRadius: layout.field.height / 2, backgroundColor: ready ? colors.t1 : colors.disabled, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="search" color={ready ? colors.bg : colors.t3} />
        </Press>
      </View>
      <View accessibilityLiveRegion="polite" style={{ marginTop: 10 }}>
        {looking ? (
          <Text style={{ fontSize: 13.5, color: colors.t3, marginHorizontal: 4, marginVertical: 8 }}>Looking in Maps…</Text>
        ) : hits === null ? (
          <Text style={{ fontSize: 13.5, lineHeight: 18.5, color: colors.t3, marginHorizontal: 4, marginVertical: 8 }}>Search for the place, then choose where its pin belongs.</Text>
        ) : hits.length === 0 ? (
          <Text style={{ fontSize: 13.5, color: colors.t3, marginHorizontal: 4, marginVertical: 8 }} testID="place-edit-none">
            Maps found nothing for that. Try other words.
          </Text>
        ) : (
          hits.map((hit, index) => {
            const line = hitLine(hit, place);
            return (
              <Press
                key={`${hit.latitude},${hit.longitude},${index}`}
                haptic
                onPress={() => onPick(hit)}
                accessibilityRole="button"
                accessibilityLabel={[hit.name, line].filter(Boolean).join(', ')}
                accessibilityHint="Puts the pin here"
                testID={`place-edit-hit-${index + 1}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 14 }}>
                <Icon name="pin" size={18} color={colors.t2} />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text numberOfLines={1} style={{ fontSize: 16, color: colors.t1 }}>
                    {hit.name}
                  </Text>
                  {line ? <Text style={{ fontSize: 13, color: colors.t3 }}>{line}</Text> : null}
                </View>
              </Press>
            );
          })
        )}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 12 }}>
        <SheetButton label="Back" width={110} onPress={onBack} testID="place-edit-back" />
      </View>
    </>
  );
}

type EditorProps = { place: EditablePlace; onRename: (name: string) => void; onMove: (hit: PlaceHit) => void; onRemove: () => void };

function Editor({ place, onRename, onMove, onRemove }: EditorProps) {
  const { colors } = useTheme();
  const [step, setStep] = useState<Step>('menu');
  const back = () => {
    dismissKeyboard();
    setStep('menu');
  };
  if (step === 'rename') return <Rename place={place} onSave={onRename} onBack={back} />;
  if (step === 'move') return <Move place={place} onPick={onMove} onBack={back} />;
  return (
    <>
      <Text accessibilityRole="header" numberOfLines={2} style={{ fontSize: 20, fontWeight: '700', letterSpacing: -0.2, color: colors.t1, paddingHorizontal: 10, paddingBottom: 8 }}>
        {place.name}
      </Text>
      <MenuRow label="Rename" icon="pencil" onPress={() => setStep('rename')} testID="place-edit-rename" />
      <MenuRow label={moveLabel(place)} icon="pin" onPress={() => setStep('move')} testID="place-edit-move" />
      <Hairline />
      <MenuRow label="Remove from map" icon="trash" color={colors.red} onPress={onRemove} testID="place-edit-remove" />
    </>
  );
}

type Options = {
  /** On a save's own map: the save, for a place that names no save of its own. */
  itemId?: string;
  /** The place was removed: a card showing it closes. */
  onRemoved?: (place: EditablePlace) => void;
  /** Its pin was moved: the map follows it. */
  onMoved?: (place: EditablePlace, at: { lat: number; lng: number }) => void;
};

/**
 * The edits a map offers for its places. `edit` opens the sheet with the three choices, `remove`
 * removes at once (the swipe in the list), and `sheet` is drawn once by the screen.
 */
export function usePlaceEditor({ itemId, onRemoved, onMoved }: Options = {}): { edit: (place: EditablePlace) => void; remove: (place: EditablePlace) => void; sheet: ReactNode } {
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const [open, setOpen] = useState(false);
  // What was last asked for stays drawn while the sheet fades out.
  const [shown, setShown] = useState<{ place: EditablePlace; seq: number } | null>(null);

  const close = () => {
    dismissKeyboard();
    setOpen(false);
  };
  const edit = (place: EditablePlace) => {
    setShown((before) => ({ place, seq: (before?.seq ?? 0) + 1 }));
    setOpen(true);
  };

  const remove = (place: EditablePlace) => {
    close();
    if (!userId) return;
    haptic('removed');
    onRemoved?.(place);
    void removePlace(userId, placeTarget(place, itemId)).then((result) => {
      if (!result.ok) return toast.show({ text: 'Couldn’t remove the place. Try again.' });
      toast.show({
        text: 'Removed from the map',
        sub: place.name,
        durationMs: REMOVE_TOAST_MS,
        actions: [
          {
            label: 'Undo',
            onPress: () =>
              void result.undo().then((ok) => {
                if (!ok) toast.show({ text: 'Couldn’t bring the place back.' });
              }),
          },
        ],
      });
    });
  };
  const rename = (place: EditablePlace, name: string) => {
    close();
    if (!userId) return;
    void renamePlace(userId, placeTarget(place, itemId), name).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t rename the place. Try again.' });
    });
  };
  const move = (place: EditablePlace, hit: PlaceHit) => {
    close();
    if (!userId) return;
    const at = { lat: hit.latitude, lng: hit.longitude };
    void movePlace(userId, placeTarget(place, itemId), at).then((ok) => {
      toast.show({ text: ok ? 'Pin moved' : 'Couldn’t move the pin. Try again.' });
      if (ok) onMoved?.(place, at);
    });
  };

  const sheet = (
    <Portal>
      <Sheet open={open} onClose={close} testID="place-edit-sheet">
        <DismissScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: window.height - insets.top - keyboard - SHEET_INSET * 2 }}
          contentContainerStyle={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
          {shown ? (
            <Editor
              key={shown.seq}
              place={shown.place}
              onRename={(name) => rename(shown.place, name)}
              onMove={(hit) => move(shown.place, hit)}
              onRemove={() => remove(shown.place)}
            />
          ) : null}
        </DismissScrollView>
      </Sheet>
    </Portal>
  );
  return { edit, remove, sheet };
}
