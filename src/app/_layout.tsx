import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { startAlerts } from '@/lib/alerts';
import { E2E } from '@/lib/env';
import { SERIF_FONTS } from '@/lib/fonts';
import { stackAnimation } from '@/lib/motion-logic';
import { persistOptions, queryClient } from '@/lib/query';
import { quickCapture } from '@/lib/quick-capture';
import { palettes } from '@/lib/tokens';
import { AuthProvider, useAuth } from '@/providers/auth';
import { ThemeProvider, useTheme } from '@/providers/theme';
import { ToastProvider } from '@/providers/toast';

SplashScreen.preventAutoHideAsync();

// Before any screen: a button on an alert can start the app without showing it (see alerts.ts).
startAlerts();

const BACKGROUND = palettes.standard.bg;
const NAVIGATION_THEME = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: BACKGROUND, card: BACKGROUND, primary: palettes.standard.accent },
};

function Screens() {
  const { loading, session } = useAuth();
  const signedIn = Boolean(session);
  const { reduceMotion } = useTheme();

  // The article serif is read from the bundle. If it cannot be, the app opens anyway with the system serif.
  const [fontsLoaded, fontsFailed] = useFonts(SERIF_FONTS);
  const waiting = loading || (!fontsLoaded && !fontsFailed);

  // The splash stays up until the stored session has been read, so sign-in never flashes for a signed-in person.
  useEffect(() => {
    if (!waiting) SplashScreen.hide();
  }, [waiting]);

  // A capture link opened while signed out opens nothing, now or after signing in (M15). While the
  // stored session is still being read the link waits: the capture provider takes it once it is there.
  useEffect(() => {
    if (loading || signedIn) return;
    quickCapture.clear();
    return quickCapture.subscribe(() => quickCapture.clear());
  }, [loading, signedIn]);

  if (waiting) return null;

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: BACKGROUND }, animation: stackAnimation(reduceMotion, 'fade') }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      {/* Signed in only: with two open routes the router would pick the first by name, and sign-in must be the only one. */}
      <Stack.Protected guard={E2E && signedIn}>
        <Stack.Screen name="gallery" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: BACKGROUND }}>
      <KeyboardProvider>
        {/* What was last loaded is kept on the phone, so the app opens with content and works offline. */}
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <AuthProvider>
            <ThemeProvider>
              <ToastProvider>
                <NavigationTheme value={NAVIGATION_THEME}>
                  <StatusBar style="light" />
                  <Screens />
                </NavigationTheme>
              </ToastProvider>
            </ThemeProvider>
          </AuthProvider>
        </PersistQueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
