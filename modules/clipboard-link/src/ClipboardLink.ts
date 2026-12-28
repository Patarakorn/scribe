import { requireOptionalNativeModule } from 'expo';
import * as Clipboard from 'expo-clipboard';

type ClipboardLinkModule = { hasLink(): Promise<boolean> };

// Absent on Android, on the web and in a build made before the module was added.
const native = requireOptionalNativeModule<ClipboardLinkModule>('ClipboardLink');

/**
 * Whether the clipboard holds a web link, copied as a link or as plain words. It asks what kind of
 * thing is there and never what it says, so iOS does not ask "Allow Paste?".
 * Without the module only a link copied as a link is seen (`expo-clipboard` knows no other kind).
 */
export async function clipboardHasLink(): Promise<boolean> {
  try {
    return native ? await native.hasLink() : await Clipboard.hasUrlAsync();
  } catch {
    return false;
  }
}
