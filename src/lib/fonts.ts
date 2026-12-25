import { Newsreader_400Regular } from '@expo-google-fonts/newsreader/400Regular';
import { Newsreader_400Regular_Italic } from '@expo-google-fonts/newsreader/400Regular_Italic';
import { Newsreader_500Medium } from '@expo-google-fonts/newsreader/500Medium';
import { Newsreader_600SemiBold } from '@expo-google-fonts/newsreader/600SemiBold';

/** The article serif (PRD section 9). Only the four cuts the boards use are bundled. */
export const SERIF_FONTS = { Newsreader_400Regular, Newsreader_400Regular_Italic, Newsreader_500Medium, Newsreader_600SemiBold };

export const serif = {
  regular: 'Newsreader_400Regular',
  italic: 'Newsreader_400Regular_Italic',
  medium: 'Newsreader_500Medium',
  semibold: 'Newsreader_600SemiBold',
} as const;
