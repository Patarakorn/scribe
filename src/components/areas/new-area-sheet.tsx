import { AREA_EMOJI, AREA_NAME_MAX } from '@scribe/shared/areas';
import { COVER_STYLES, coverStyleInfo, type CoverStyle } from '@scribe/shared/covers';
import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmojiKeyboard, type EmojiKeyboardRef } from '@/components/emoji-keyboard';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Sheet, SHEET_INSET, SheetButton, SheetTitle } from '@/components/sheet';
import { DismissScrollView } from '@/lib/drag-dismiss';
import { dismissKeyboard } from '@/lib/keyboard';
import { FADE_IN } from '@/lib/motion';
import type { AreaRow } from '@/lib/library-logic';
import { layout, typography } from '@/lib/tokens';
import { useCapture, type AreaFormState } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

// One small picture per style, so the choice is seen and not only described.
const SAMPLES: Record<CoverStyle, number> = {
  painting: require('../../../assets/images/covers/painting.jpg'),
  print: require('../../../assets/images/covers/print.jpg'),
  sketch: require('../../../assets/images/covers/sketch.jpg'),
};
/** With the cell that opens the emoji keyboard, the choices fill two rows of seven. */
const QUICK_PICKS = 13;
const slug = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-');
const inOrder = (areas: readonly AreaRow[]) => [...areas].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
const STYLES = COVER_STYLES.map((style) => ({ ...coverStyleInfo(style), sample: SAMPLES[style] }));

function AreaForm({ initial }: { initial: AreaFormState }) {
  const { colors, reduceMotion } = useTheme();
  const { library, closeAreaForm, submitAreaForm, pickFormArea } = useCapture();
  const [name, setName] = useState(initial.name);
  const [emoji, setEmoji] = useState(initial.emoji);
  const [picking, setPicking] = useState(false);
  const [coverStyle, setCoverStyle] = useState<CoverStyle>('painting');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = name.trim().length > 0 && !saving;
  const emojiKeyboard = useRef<EmojiKeyboardRef>(null);
  // The emoji in use leads, then the ones on the board. The last cell opens the emoji keyboard for any other.
  const choices = [emoji, ...AREA_EMOJI.filter((choice) => choice !== emoji)].slice(0, QUICK_PICKS);

  const create = async () => {
    if (!ready) return;
    setSaving(true);
    setError(null);
    const result = await submitAreaForm({ name: name.trim(), emoji, coverStyle });
    if (result === 'ok') return;
    // The sheet stays open with what was typed, so it can be tried again.
    setSaving(false);
    setError(result === 'exists' ? 'You already have an Area with that name.' : 'Couldn’t create the Area. Try again.');
  };

  return (
    <>
      <SheetTitle>New Area</SheetTitle>
      {initial.hint ? <Text style={{ fontSize: 14, lineHeight: 19, color: colors.t2, marginHorizontal: 4, marginTop: -6, marginBottom: 12 }}>{initial.hint}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Press
          haptic
          onPress={() => {
            // The picker needs the room the keyboard takes.
            if (!picking) dismissKeyboard();
            setPicking(!picking);
          }}
          accessibilityRole="button"
          accessibilityLabel="Choose an emoji"
          accessibilityState={{ expanded: picking }}
          testID="emoji-button"
          style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: picking ? colors.soft : colors.field, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 24 }}>{emoji}</Text>
        </Press>
        <TextInput
          value={name}
          onChangeText={(next) => {
            setName(next);
            setError(null);
          }}
          onSubmitEditing={() => void create()}
          maxLength={AREA_NAME_MAX}
          placeholder="Name"
          placeholderTextColor={colors.t3}
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          autoCapitalize="words"
          returnKeyType="done"
          accessibilityLabel="Area name"
          testID="area-name"
          style={{ flex: 1, height: layout.field.height, borderRadius: layout.field.radius, borderCurve: 'continuous', backgroundColor: colors.field, paddingHorizontal: layout.field.paddingX, paddingVertical: 0, fontSize: 16.5, color: colors.t1 }}
        />
      </View>

      {error ? (
        <Text accessibilityRole="alert" style={{ fontSize: 13.5, color: colors.red, marginTop: 8, marginHorizontal: 4 }}>
          {error}
        </Text>
      ) : null}

      {picking ? (
        <Animated.View
          entering={reduceMotion ? undefined : FADE_IN}
          style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, borderRadius: 18, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.08)', padding: 4 }}>
          {choices.map((choice, index) => (
            <Press
              key={choice}
              haptic
              onPress={() => {
                setEmoji(choice);
                setPicking(false);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Use ${choice}`}
              accessibilityState={{ selected: choice === emoji }}
              testID={`emoji-${index}`}
              style={{ width: 48, minHeight: layout.minTouch, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: choice === emoji ? 'rgba(255,255,255,0.14)' : 'transparent' }}>
              <Text style={{ fontSize: 21 }}>{choice}</Text>
            </Press>
          ))}
          <Press
            haptic
            onPress={() => void emojiKeyboard.current?.open()}
            accessibilityRole="button"
            accessibilityLabel="More emoji"
            accessibilityHint="Opens the emoji keyboard"
            testID="emoji-more"
            style={{ width: 48, minHeight: layout.minTouch, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="smile" color={colors.t2} />
          </Press>
        </Animated.View>
      ) : null}
      <EmojiKeyboard
        ref={emojiKeyboard}
        onPick={(choice) => {
          setEmoji(choice);
          setPicking(false);
        }}
      />

      <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginTop: 18, marginHorizontal: 4, marginBottom: 8 }]}>
        Cover
      </Text>
      <View style={{ gap: 8 }}>
        {STYLES.map((style) => {
          const on = style.key === coverStyle;
          return (
            <Press
              key={style.key}
              haptic
              onPress={() => setCoverStyle(style.key)}
              accessibilityRole="radio"
              accessibilityLabel={style.label}
              accessibilityHint={style.desc}
              accessibilityState={{ selected: on }}
              testID={`cover-style-${style.key}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 8, paddingLeft: 8, paddingRight: 12, borderRadius: 18, borderCurve: 'continuous', backgroundColor: on ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.06)' }}>
              <Image source={style.sample} contentFit="cover" accessibilityIgnoresInvertColors style={{ width: 72, height: 52, borderRadius: 12, backgroundColor: colors.s3 }} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>{style.label}</Text>
                <Text style={{ fontSize: 13.5, lineHeight: 17.5, color: colors.t2 }}>{style.desc}</Text>
              </View>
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
            </Press>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
        <SheetButton label="Cancel" width={110} onPress={closeAreaForm} testID="area-cancel" />
        <PrimaryButton label="Create Area" dimmed={!ready} onPress={() => void create()} style={{ flex: 1 }} testID="area-create" />
      </View>

      {initial.moveItemId && library.areas.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginTop: 22, marginHorizontal: 4, marginBottom: 8 }]}>
            Or add to an Area you have
          </Text>
          <View style={{ borderRadius: 18, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
            {inOrder(library.areas).map((area, index) => (
              <Press
                key={area.id}
                haptic
                onPress={() => pickFormArea(area.id)}
                accessibilityRole="button"
                accessibilityLabel={`Add to ${area.name}`}
                testID={`existing-area-${slug(area.name)}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  minHeight: 50,
                  paddingHorizontal: 14,
                  borderTopWidth: index === 0 ? 0 : 0.5,
                  borderTopColor: colors.line,
                }}>
                <Text style={{ fontSize: 20 }}>{area.emoji}</Text>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, color: colors.t1 }}>
                  {area.name}
                </Text>
                <Icon name="plus" small color={colors.t3} />
              </Press>
            ))}
          </View>
        </>
      ) : null}
    </>
  );
}

/**
 * The New Area sheet: a name, an emoji and a cover style. It opens from the Areas screen and from
 * the card after a capture, where the new Area takes that save.
 */
export function NewAreaSheet() {
  const { areaForm, closeAreaForm } = useCapture();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  // What was last asked for stays drawn while the sheet fades out.
  const [shown, setShown] = useState<{ form: AreaFormState; seq: number } | null>(null);
  if (areaForm && areaForm !== shown?.form) setShown({ form: areaForm, seq: (shown?.seq ?? 0) + 1 });

  return (
    <Sheet open={Boolean(areaForm)} onClose={closeAreaForm} testID="new-area-sheet">
      <DismissScrollView
        bounces={false}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={{ maxHeight: window.height - insets.top - keyboard - SHEET_INSET * 2 }}
        contentContainerStyle={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
        {shown ? <AreaForm key={shown.seq} initial={shown.form} /> : null}
      </DismissScrollView>
    </Sheet>
  );
}
