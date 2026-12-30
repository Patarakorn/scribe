// The settings of Auth that M16 rests on, as this repository holds them for the local stack
// (supabase/config.jsonc). The hosted project's are set in the dashboard: docs/verify/m16.md.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/** JSON with comments and trailing commas, as the Supabase CLI reads it. */
function parseJsonc(text: string): unknown {
  let plain = '';
  for (let at = 0; at < text.length; ) {
    if (text[at] === '"') {
      const from = at++;
      while (at < text.length && text[at] !== '"') at += text[at] === '\\' ? 2 : 1;
      plain += text.slice(from, ++at);
    } else if (text.startsWith('//', at)) {
      while (at < text.length && text[at] !== '\n') at++;
    } else if (text.startsWith('/*', at)) {
      at = text.indexOf('*/', at) + 2;
    } else {
      plain += text[at++];
    }
  }
  return JSON.parse(plain.replace(/,(\s*[}\]])/g, '$1'));
}

type Settings = { auth?: { hook?: Record<string, { enabled?: boolean } | undefined>; oauth_server?: { enabled?: boolean; authorization_url_path?: string; allow_dynamic_registration?: boolean } } };
const settings = parseJsonc(readFileSync(new URL('../../supabase/config.jsonc', import.meta.url), 'utf8')) as Settings;

describe('Auth, as M16 needs it', () => {
  it('reads the file the way the CLI does', () => {
    expect(parseJsonc('{ // a\n "a": "x // y", /* b */ "c": [1, 2,], }')).toEqual({ a: 'x // y', c: [1, 2] });
    expect(settings.auth).toBeTypeOf('object');
  });

  it('has no hook that rewrites access tokens', () => {
    // A custom access token hook decides which claims a token carries. Auth requires such a hook
    // to keep `session_id` and does not require it to keep `client_id`, so a hook is the one
    // realistic way a connected app could come to hold a token without the claim. The database
    // would still know that token by its session (private.caller()), but `mcp` would refuse it
    // and, once its session is gone, nothing would mark it as an app's. A hook must not be added
    // without going through private.caller() and docs/DEVIATIONS.md, M16, again.
    const hook = settings.auth?.hook?.custom_access_token;
    expect(hook === undefined || hook.enabled !== true).toBe(true);
    expect(Object.entries(settings.auth?.hook ?? {}).filter(([, value]) => value?.enabled === true).map(([name]) => name)).toEqual([]);
  });

  it('runs the OAuth server with the page’s path, and lets no app register itself', () => {
    expect(settings.auth?.oauth_server).toEqual({ enabled: true, authorization_url_path: '/oauth/consent', allow_dynamic_registration: false });
  });
});
