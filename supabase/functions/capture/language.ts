// The language chosen in Profile (M17), for an action that writes words the person reads and has
// not read the profile already. A profile that cannot be read writes as the source does.
import { languageOf, type LanguageCode } from '../_shared/shared/language.ts';
import type { Context } from './handler.ts';

export async function userLanguage(context: Pick<Context, 'user' | 'userId'>): Promise<LanguageCode> {
  const found = await context.user.select(`profiles?select=settings&id=eq.${context.userId}`);
  return languageOf((found.rows[0] as { settings?: { language?: unknown } | null } | undefined)?.settings);
}
