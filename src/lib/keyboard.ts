import { KeyboardController } from 'react-native-keyboard-controller';

/**
 * Puts the keyboard away by asking the field that really has focus.
 *
 * React Native's own `Keyboard.dismiss()` goes by the field it last saw take focus. After sign-in the password field
 * leaves the screen while the Ask field takes focus on its own, React Native loses track, and its call does nothing:
 * the keyboard stays up and covers the tab bar. This one asks iOS for the current field, so it always works.
 */
export function dismissKeyboard() {
  void KeyboardController.dismiss();
}
