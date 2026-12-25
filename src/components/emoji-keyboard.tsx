import { isSingleEmoji } from '@scribe/shared/areas';
import type { Ref } from 'react';

import { EmojiKeyboardView, type EmojiKeyboardRef } from '../../modules/emoji-keyboard/src/EmojiKeyboardView';

export type { EmojiKeyboardRef };

/**
 * The system emoji keyboard, for choosing any emoji and not only the ones the app suggests.
 * It draws nothing: keep a ref and call `open()`. The keyboard closes itself after a pick.
 */
export function EmojiKeyboard({ ref, onPick, onClose }: { ref: Ref<EmojiKeyboardRef>; onPick: (emoji: string) => void; onClose?: () => void }) {
  return (
    <EmojiKeyboardView
      ref={ref}
      onEmoji={(event) => {
        const { emoji } = event.nativeEvent;
        if (isSingleEmoji(emoji)) onPick(emoji);
      }}
      onClose={onClose}
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
    />
  );
}
