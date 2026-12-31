import { AREA_NAME_MAX } from '@scribe/shared/areas';
import * as ImagePicker from 'expo-image-picker';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { EmojiKeyboard, type EmojiKeyboardRef } from '@/components/emoji-keyboard';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Hairline, MenuRow, Picture } from '@/components/save/parts';
import { MENU_WIDTH, menuPlace } from '@/lib/area-menu-logic';
import { AREA_SUMMARY_MAX } from '@/lib/area-summary-logic';
import { chooseCover, deleteAreaAndRefile, regenerateCover, renameArea, setAreaEmoji, setAreaSummary, uploadCover } from '@/lib/areas';
import { useFrame } from '@/lib/frame';
import { haptic } from '@/lib/haptics';
import { dismissKeyboard } from '@/lib/keyboard';
import { countLabel, type AreaRow } from '@/lib/library-logic';
import { FADE_IN, FADE_OUT, RISE } from '@/lib/motion';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const MENU_EMOJI = ['⭐', '📚', '🌿', '🎧', '🍜', '📌'];
const DELETE_TOAST_MS = 6500;


type AreaMenuProps = {
  area: AreaRow;
  /** The card's top-left corner on the screen. */
  anchor: { x: number; y: number };
  /** Opened to rename: the name field takes the keyboard at once. */
  renaming?: boolean;
  onClose: () => void;
};

/**
 * The menu of an Area (PRD 6.3): rename, emoji, cover, delete. A long press on its card opens it,
 * and so do the three dots and the name on the Area's own page (M10). It sits beside
 * the card it belongs to, over a dimmed screen, and moves clear of the keyboard while the name is typed.
 */
export function AreaMenu({ area, anchor, renaming = false, onClose }: AreaMenuProps) {
  const { colors, reduceMotion } = useTheme();
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  const frame = useFrame();
  const window = useWindowDimensions();
  const { progress } = useReanimatedKeyboardAnimation();
  const [name, setName] = useState(area.name);
  // Null until the person types in it: Scribe may rewrite the line while the menu is open, and that is not an edit.
  const [summary, setSummary] = useState<string | null>(null);
  // Closing reads what the keyboard last reported, which can be a keystroke ahead of what has been drawn.
  const typed = useRef<{ name: string; summary: string | null }>({ name: area.name, summary: null });

  const { left, top, rise, close: closeStrip } = menuPlace(anchor, window, frame.top(70));
  const clear = useAnimatedStyle(() => ({ transform: [{ translateY: progress.get() * rise }] }));

  const emojiKeyboard = useRef<EmojiKeyboardRef>(null);
  // The emoji in use, four suggestions, and a last cell that opens the emoji keyboard for any other.
  const emoji = [area.emoji, ...MENU_EMOJI.filter((choice) => choice !== area.emoji)].slice(0, 5);
  const covers = area.cover_alternates ?? [];

  /** The name and "What goes here" are kept as typed and saved when the menu closes. */
  const close = () => {
    dismissKeyboard();
    onClose();
    if (!userId) return;
    const { name: newName, summary: line } = typed.current;
    if (line !== null) {
      void setAreaSummary(userId, area, line).then((ok) => {
        if (!ok) toast.show({ text: 'Couldn’t save what goes here. Try again.' });
      });
    }
    if (newName.trim() === area.name) return;
    void renameArea(userId, area, newName).then((result) => {
      if (result === 'exists') toast.show({ text: 'You already have an Area with that name.' });
      else if (result === 'failed') toast.show({ text: 'Couldn’t rename the Area. Try again.' });
    });
  };

  const regenerate = () => {
    close();
    if (!userId) return;
    void regenerateCover(userId, area).then((result) => {
      if (!result.ok && result.message) toast.show({ text: result.message });
    });
  };

  const upload = async () => {
    close();
    if (!userId) return;
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (picked.canceled || !picked.assets[0]) return;
      if (!(await uploadCover(userId, area, picked.assets[0].uri))) toast.show({ text: 'Couldn’t use that picture. Try again.' });
    } catch {
      toast.show({ text: 'Couldn’t open Photos. Try again.' });
    }
  };

  // The Area leaves the grid and the toast shows in the same moment; the server catches up behind.
  const remove = () => {
    dismissKeyboard();
    onClose();
    if (!userId) return;
    haptic('removed');
    const result = deleteAreaAndRefile(userId, area);
    void result.done.then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t delete the Area. Try again.' });
    });
    toast.show({
      text: `Deleted ${area.emoji} ${area.name}`,
      sub: result.count > 0 ? `${countLabel(result.count)} moved to other Areas` : undefined,
      durationMs: DELETE_TOAST_MS,
      actions: [
        {
          label: 'Undo',
          onPress: () =>
            void result.undo().then((ok) => {
              if (!ok) toast.show({ text: 'Couldn’t bring the Area back.' });
            }),
        },
      ],
    });
  };

  return (
    <View accessibilityViewIsModal onAccessibilityEscape={close} style={StyleSheet.absoluteFill}>
      <Animated.View
        entering={reduceMotion ? undefined : FADE_IN}
        exiting={reduceMotion ? undefined : FADE_OUT}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
        {/* A tap anywhere on the dimmed screen closes the menu. */}
        <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFill} />
        {/*
          The control VoiceOver and the screen tests use: the strip beside the panel, whose middle is never
          over the panel or under the keyboard (see menuPlace). The whole screen's middle is the panel itself.
        */}
        <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Close menu" testID="area-menu-close" style={{ position: 'absolute', ...closeStrip }} />
      </Animated.View>
      <Animated.View entering={reduceMotion ? undefined : RISE} style={[{ position: 'absolute', left, top, width: MENU_WIDTH }, clear]}>
        <Glass variant="dark" radius={24} testID="area-menu" style={{ paddingTop: 8, paddingHorizontal: 10, paddingBottom: 10 }}>
          <TextInput
            value={name}
            onChangeText={(text) => {
              typed.current.name = text;
              setName(text);
            }}
            onSubmitEditing={close}
            autoFocus={renaming}
            maxLength={AREA_NAME_MAX}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            autoCapitalize="words"
            returnKeyType="done"
            accessibilityLabel="Area name"
            testID="area-menu-name"
            style={{ height: 46, paddingHorizontal: 10, paddingVertical: 0, fontSize: 18, fontWeight: '600', color: colors.t1 }}
          />
          <View style={{ flexDirection: 'row' }}>
            {emoji.map((choice, index) => (
              <Press
                key={choice}
                haptic
                onPress={() => userId && void setAreaEmoji(userId, area, choice)}
                accessibilityRole="button"
                accessibilityLabel={`Use ${choice}`}
                accessibilityHint="Use this emoji"
                accessibilityState={{ selected: choice === area.emoji }}
                testID={`area-menu-emoji-${index}`}
                style={{ flex: 1, minHeight: layout.minTouch, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: choice === area.emoji ? 'rgba(255,255,255,0.14)' : 'transparent' }}>
                <Text style={{ fontSize: 21 }}>{choice}</Text>
              </Press>
            ))}
            <Press
              haptic
              onPress={() => void emojiKeyboard.current?.open()}
              accessibilityRole="button"
              accessibilityLabel="More emoji"
              accessibilityHint="Opens the emoji keyboard"
              testID="area-menu-emoji-more"
              style={{ flex: 1, minHeight: layout.minTouch, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="smile" color={colors.t2} />
            </Press>
          </View>
          <EmojiKeyboard ref={emojiKeyboard} onPick={(choice) => userId && void setAreaEmoji(userId, area, choice)} />
          <Hairline />
          {/* What Scribe reads when it decides whether a save belongs here (M13). It keeps the line itself until the person writes one. */}
          <View style={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: 10, gap: 6 }}>
            <Text style={{ fontSize: 13, color: colors.t3 }}>What goes here</Text>
            <TextInput
              value={summary ?? area.summary ?? ''}
              onChangeText={(text) => {
                typed.current.summary = text;
                setSummary(text);
              }}
              multiline
              scrollEnabled
              maxLength={AREA_SUMMARY_MAX}
              placeholder="Scribe fills this in as you save. Write your own to steer it."
              placeholderTextColor={colors.t3}
              selectionColor={colors.accent}
              keyboardAppearance="dark"
              textAlignVertical="top"
              accessibilityLabel="What goes here"
              accessibilityHint="Scribe reads this when it files a save."
              testID="area-menu-summary"
              style={{ minHeight: 64, maxHeight: 96, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.field, paddingHorizontal: 10, paddingTop: 9, paddingBottom: 9, fontSize: 14.5, lineHeight: 19, color: colors.t1 }}
            />
          </View>
          <Hairline />
          <MenuRow label="Regenerate cover" icon="refresh" onPress={regenerate} testID="area-menu-regenerate" />
          {covers.length > 0 ? (
            <View style={{ paddingHorizontal: 10, paddingTop: 2, paddingBottom: 8, gap: 8 }}>
              <Text style={{ fontSize: 13, color: colors.t3 }}>Or choose one</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {covers.slice(0, 4).map((path, index) => {
                  const on = path === area.cover_path;
                  return (
                    <Press
                      key={path}
                      haptic
                      onPress={() => userId && void chooseCover(userId, area, path)}
                      accessibilityRole="button"
                      accessibilityLabel={`Cover ${index + 1}`}
                      accessibilityHint="Use this cover"
                      accessibilityState={{ selected: on }}
                      testID={`area-menu-cover-${index}`}
                      style={{ borderRadius: 11, borderCurve: 'continuous', boxShadow: on ? `0 0 0 2px ${colors.accent}` : undefined }}>
                      <Picture bucket="covers" path={path} style={{ width: 56, height: 46, borderRadius: 11, borderCurve: 'continuous' }} />
                    </Press>
                  );
                })}
              </View>
            </View>
          ) : null}
          <MenuRow label="Upload your own" icon="share" onPress={() => void upload()} testID="area-menu-upload" />
          <Hairline />
          <MenuRow label="Delete Area" icon="trash" color={colors.red} onPress={remove} testID="area-menu-delete" />
        </Glass>
      </Animated.View>
    </View>
  );
}
