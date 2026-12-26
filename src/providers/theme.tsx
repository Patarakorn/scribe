import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo } from 'react-native';

import { useProfile, useSetSettings } from '@/lib/profile';
import { palettes, type Contrast, type Palette } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';

type Theme = {
  contrast: Contrast;
  colors: Palette;
  /** Reduce Transparency is on in iOS Settings. Glass becomes a solid surface. */
  reduceTransparency: boolean;
  /** Reduce Motion is on in iOS Settings. Animations are removed. */
  reduceMotion: boolean;
  /** Increase Contrast is on in iOS Settings. */
  systemContrast: boolean;
  /** The person's own "Increase contrast" switch on Profile. */
  userContrast: boolean;
  setUserContrast: (value: boolean) => void;
};

const ThemeContext = createContext<Theme | null>(null);

function useAccessibilitySetting(
  read: () => Promise<boolean>,
  event: 'darkerSystemColorsChanged' | 'reduceTransparencyChanged' | 'reduceMotionChanged',
) {
  const [value, setValue] = useState(false);
  useEffect(() => {
    let live = true;
    read().then((next) => live && setValue(next));
    const subscription = AccessibilityInfo.addEventListener(event, setValue);
    return () => {
      live = false;
      subscription.remove();
    };
  }, [read, event]);
  return value;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemContrast = useAccessibilitySetting(AccessibilityInfo.isDarkerSystemColorsEnabled, 'darkerSystemColorsChanged');
  const reduceTransparency = useAccessibilitySetting(AccessibilityInfo.isReduceTransparencyEnabled, 'reduceTransparencyChanged');
  const reduceMotion = useAccessibilitySetting(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');

  // The switch on Profile is saved with the account, so it follows the person to another phone.
  const userId = useAuth().session?.user.id;
  const userContrast = useProfile(userId).data?.settings.increased_contrast === true;
  const { mutate: setSettings } = useSetSettings(userId);
  const setUserContrast = (value: boolean) => setSettings({ increased_contrast: value });

  const contrast: Contrast = systemContrast || userContrast ? 'increased' : 'standard';

  return (
    <ThemeContext
      value={{
        contrast,
        colors: palettes[contrast],
        reduceTransparency,
        reduceMotion,
        systemContrast,
        userContrast,
        setUserContrast,
      }}>
      {children}
    </ThemeContext>
  );
}

export function useTheme(): Theme {
  const theme = use(ThemeContext);
  if (!theme) throw new Error('useTheme must be used inside ThemeProvider');
  return theme;
}
