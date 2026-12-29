import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeIn } from 'react-native-reanimated';

import { PrimaryButton } from '@/components/primary-button';
import { Caption, LargeTitle } from '@/components/text';
import { ToastHost } from '@/components/toast';
import { DELETED_TOAST, UNDO_FAILED, UNDO_LABEL, UNDO_RETRY_MS, undoLeft } from '@/lib/account-logic';
import { canSubmit } from '@/lib/auth-logic';
import { useFrame } from '@/lib/frame';
import { layout, motion } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const LOGO = require('@/assets/images/logo.png');
const FIELD_HEIGHT = 54;

type TextInputRef = React.ComponentRef<typeof TextInput>;

function Field({ ref, ...props }: TextInputProps & { ref?: React.Ref<TextInputRef> }) {
  const { colors } = useTheme();
  return (
    <TextInput
      ref={ref}
      placeholderTextColor={colors.t3}
      selectionColor={colors.accent}
      keyboardAppearance="dark"
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      style={{
        height: FIELD_HEIGHT,
        borderRadius: layout.field.radius,
        borderCurve: 'continuous',
        paddingHorizontal: layout.field.paddingX,
        fontSize: 16.5,
        color: colors.t1,
        backgroundColor: colors.field,
      }}
      {...props}
    />
  );
}

export default function SignIn() {
  const { signIn, leaving, undoLeave } = useAuth();
  const toast = useToast();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<TextInputRef>(null);
  const ready = canSubmit(email, password) && !busy;

  // Profile · Account: the account was just deleted. The toast says so and offers the way back.
  const offer = useRef({ toast, undoLeave });
  useEffect(() => {
    offer.current = { toast, undoLeave };
  });
  useEffect(() => {
    if (!leaving) return;
    const ms = undoLeft(leaving, Date.now());
    if (ms <= 0) return;
    const undo = () =>
      void offer.current.undoLeave().then((result) => {
        // Kept: the root layout swaps this screen for the tabs. Otherwise the person is told.
        if (result === 'retry') offer.current.toast.show({ text: UNDO_FAILED, durationMs: UNDO_RETRY_MS, actions: [{ label: UNDO_LABEL, onPress: undo }] });
        else if (result === 'gone') offer.current.toast.show({ text: UNDO_FAILED });
      });
    offer.current.toast.show({ text: DELETED_TOAST, durationMs: ms, actions: [{ label: UNDO_LABEL, onPress: undo }] });
  }, [leaving]);

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const message = await signIn(email, password);
    // On success the root layout swaps this screen for the tabs, so there is nothing left to update here.
    if (message) {
      setError(message);
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
    <KeyboardAwareScrollView
      bottomOffset={24}
      bounces={false}
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ alignItems: 'center', paddingTop: frame.top(150), paddingHorizontal: 28, paddingBottom: 40 }}>
      <View style={{ borderRadius: 22, borderCurve: 'continuous', boxShadow: '0 10px 28px rgba(0,0,0,0.4)' }}>
        <Image
          source={LOGO}
          accessibilityLabel="Scribe"
          style={{ width: 88, height: 88, borderRadius: 22, borderCurve: 'continuous' }}
        />
      </View>
      <LargeTitle style={{ marginTop: 20, marginBottom: 34 }}>Scribe</LargeTitle>

      <View style={{ alignSelf: 'stretch', gap: 10 }}>
        <Field
          value={email}
          onChangeText={(text) => {
            setEmail(text);
            setError(null);
          }}
          placeholder="Email"
          accessibilityLabel="Email"
          testID="email"
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />
        <Field
          ref={passwordRef}
          value={password}
          onChangeText={(text) => {
            setPassword(text);
            setError(null);
          }}
          placeholder="Password"
          accessibilityLabel="Password"
          testID="password"
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        {error ? (
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}>
            <Text
              selectable
              accessibilityRole="alert"
              testID="sign-in-error"
              style={{ marginTop: 2, marginHorizontal: 4, fontSize: 14.5, lineHeight: 19.6, color: colors.red }}>
              {error}
            </Text>
          </Animated.View>
        ) : null}
        <PrimaryButton
          label="Sign in"
          onPress={submit}
          dimmed={!ready}
          height={FIELD_HEIGHT}
          style={{ marginTop: 8 }}
          testID="sign-in-button"
        />
      </View>

      <Caption style={{ marginTop: 26, fontSize: 14 }}>Scribe is invitation only.</Caption>
    </KeyboardAwareScrollView>
    <ToastHost />
    </View>
  );
}
