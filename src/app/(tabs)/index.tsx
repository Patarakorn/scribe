import { Image } from 'expo-image';
import { useState } from 'react';
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeIn, useAnimatedStyle } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { LargeTitle } from '@/components/text';
import { firstName } from '@/lib/auth-logic';
import { useFrame } from '@/lib/frame';
import { useProfile } from '@/lib/profile';
import { layout, motion } from '@/lib/tokens';
import { Press } from '@/components/press';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

const LOGO = require('@/assets/images/logo.png');

/** First-run chips: they teach capture and asking. The first opens capture; the second starts working with Ask (M3). */
const STARTER_CHIPS = ['Save your first thing with +', 'What can I ask?'];

/** Gap between the composer and the keyboard, and between the composer and the greeting, on the boards. */
const KEYBOARD_GAP = 10;
const GREETING_GAP_OPEN = 6;

export default function Ask() {
  const { session } = useAuth();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { openSheet } = useCapture();
  const profile = useProfile(session?.user.id);
  const [text, setText] = useState('');
  const hasText = text.trim().length > 0;

  const composerBottom = frame.bottom(layout.composer.bottom);
  const { height, progress } = useReanimatedKeyboardAnimation();

  // The composer rides the keyboard's own frame and stops 10 pt above it.
  const composerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: height.get() + progress.get() * (composerBottom - KEYBOARD_GAP) }],
  }));
  // The greeting stays centred in the space that is left, so it moves half as far.
  const greetingStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (height.get() + progress.get() * (composerBottom - GREETING_GAP_OPEN)) / 2 }],
  }));

  // The name is shown once the profile has answered, so it never flickers from one name to another.
  const greetingReady = !profile.isPending;
  const name = firstName(profile.data?.display_name, session?.user.email);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Pressable accessible={false} onPress={Keyboard.dismiss} style={{ flex: 1 }}>
        <Animated.View
          style={[
            {
              position: 'absolute',
              left: 0,
              right: 0,
              top: frame.top(110),
              bottom: composerBottom + layout.composer.minHeight + KEYBOARD_GAP,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
            },
            greetingStyle,
          ]}>
          <View style={{ borderRadius: 18, borderCurve: 'continuous', boxShadow: '0 8px 24px rgba(0,0,0,0.35)', marginBottom: 14 }}>
            <Image source={LOGO} accessibilityLabel="Scribe" style={{ width: 72, height: 72, borderRadius: 18, borderCurve: 'continuous' }} />
          </View>
          {greetingReady ? (
            <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)} style={{ alignItems: 'center', gap: 4 }}>
              <LargeTitle testID="greeting">Hi, {name}</LargeTitle>
              <Text style={{ fontSize: 17, color: colors.t3 }}>explore your memory</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 24, paddingHorizontal: 14 }}>
                {STARTER_CHIPS.map((label, index) => (
                  <Press
                    key={label}
                    disabled={index !== 0}
                    onPress={() => {
                      Keyboard.dismiss();
                      openSheet();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ disabled: index !== 0 }}
                    style={{
                      height: layout.chip.height,
                      paddingHorizontal: layout.chip.paddingX,
                      borderRadius: layout.chip.radius,
                      backgroundColor: colors.s1,
                      justifyContent: 'center',
                    }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>{label}</Text>
                  </Press>
                ))}
              </View>
            </Animated.View>
          ) : null}
        </Animated.View>
      </Pressable>

      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: frame.top(54),
          left: 16,
          right: 16,
          flexDirection: 'row',
          justifyContent: 'space-between',
        }}>
        <CircleButton icon="menu" label="Past conversations" testID="past-conversations" />
        <CircleButton icon="x" label="Clear conversation" color={colors.t3} testID="clear-conversation" />
      </View>

      <Animated.View
        style={[{ position: 'absolute', left: layout.composer.side, right: layout.composer.side, bottom: composerBottom }, composerStyle]}>
        <Glass
          radius={layout.composer.radius}
          style={{
            minHeight: layout.composer.minHeight,
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 6,
            paddingLeft: 2,
            paddingRight: 8,
          }}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="Add context to this question"
            accessibilityState={{ disabled: true }}
            style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.control, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="plus" small color={colors.t2} />
            </View>
          </View>
          <TextInput
            value={text}
            onChangeText={setText}
            autoFocus
            placeholder="Ask anything you saved"
            placeholderTextColor={colors.t3}
            selectionColor={colors.accent}
            keyboardAppearance="dark"
            accessibilityLabel="Ask Scribe"
            testID="composer-input"
            returnKeyType="send"
            submitBehavior="submit"
            style={{ flex: 1, height: layout.minTouch, fontSize: 17, color: colors.t1, paddingVertical: 0 }}
          />
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="Dictate"
            accessibilityState={{ disabled: true }}
            style={{ width: layout.minTouch, height: layout.minTouch, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="mic" color={colors.t2} />
          </View>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: true }}
            testID="send-button"
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              marginLeft: 2,
              backgroundColor: hasText ? colors.accent : colors.control,
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            <Icon name="up" strokeWidth={2.2} color={hasText ? colors.ink : colors.t3} />
          </View>
        </Glass>
      </Animated.View>
    </View>
  );
}
