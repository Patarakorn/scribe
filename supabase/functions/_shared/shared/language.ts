// GENERATED from packages/shared/src/language.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The language Scribe writes in (M17). Profile keeps one choice in `profiles.settings.language`:
// "auto", the default, writes in the language of the source (for Ask, of the question); any other
// writes every word Scribe makes up in that language, whatever the source is in. Words Scribe
// copies (a transcript, what is read off a picture) and names already given (an Area's) stay as
// they are. One rule, the same in every prompt that writes words the person reads.

export const LANGUAGES = [
  { code: 'auto', label: 'Same as the source' },
  { code: 'en', label: 'English' },
  { code: 'th', label: 'Thai' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];

export function isLanguage(value: unknown): value is LanguageCode {
  return typeof value === 'string' && LANGUAGES.some((language) => language.code === value);
}

/** The setting as stored, read: anything not offered (an older or newer build wrote it) is the default. */
export function languageOf(settings: { language?: unknown } | null | undefined): LanguageCode {
  return isLanguage(settings?.language) ? settings.language : 'auto';
}

export function languageLabel(code: unknown): string {
  return LANGUAGES.find((language) => language.code === code)?.label ?? LANGUAGES[0].label;
}

/**
 * The line a prompt carries. `source`: the language of what is being read. `question`: Ask, where
 * the person's own words are what the answer follows.
 */
export function languageRule(code: unknown, follows: 'source' | 'question' = 'source'): string {
  const language = isLanguage(code) ? code : 'auto';
  if (language === 'auto') {
    return follows === 'question'
      ? 'Language: answer in the language of the person’s question, and write every title or label you give in it too.'
      : 'Language: write every word you write in the language most of the source is in. When the source mixes languages, use the one most of it is in.';
  }
  const name = languageLabel(language);
  return `Language: write every word you write in ${name}, whatever language the ${follows === 'question' ? 'question or the saves are' : 'source is'} in. Keep names, quotes, code, addresses and links exactly as they are written.`;
}
