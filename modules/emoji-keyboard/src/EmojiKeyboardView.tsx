import { requireNativeView } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/** What a ref to the view can do. */
export type EmojiKeyboardRef = {
  /** Brings up the system emoji keyboard. */
  open: () => Promise<void>;
  close: () => Promise<void>;
};

export type EmojiKeyboardViewProps = {
  ref?: Ref<EmojiKeyboardRef>;
  /** One emoji was picked. The keyboard leaves by itself. */
  onEmoji?: (event: { nativeEvent: { emoji: string } }) => void;
  /** The keyboard left, with or without a pick. */
  onClose?: () => void;
  style?: StyleProp<ViewStyle>;
};

/** A view that draws nothing and owns the system emoji keyboard (iOS). */
export const EmojiKeyboardView: ComponentType<EmojiKeyboardViewProps> = requireNativeView('EmojiKeyboard');
