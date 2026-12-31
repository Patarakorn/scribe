// The language chosen in Profile (M17), read for a stage that writes words the person reads and
// does not read the profile already. A profile that cannot be read writes as the source does.
import { languageOf, type LanguageCode } from '@scribe/shared/language';

import type { PipelineDeps } from './types';

export async function languageFor(deps: PipelineDeps, userId: string): Promise<LanguageCode> {
  const [profile] = await deps.db.select<{ settings: { language?: unknown } | null }>('profiles', { id: userId }, { columns: 'settings', limit: 1 });
  return languageOf(profile?.settings);
}
