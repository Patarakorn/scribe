// Which kind of token a caller holds.
//
// Supabase Auth's OAuth server gives an app the person connected (through the `mcp` function) an
// access token that is an ordinary session token of that person with one more claim, `client_id`.
// Auth answers "yes, this is them" for it at GET /auth/v1/user, the same as for the Scribe app's
// own session. So every function has to tell the two apart itself:
//
//   mcp                     serves only tokens that have the claim
//   chat, capture, account  serve only the person's own session (`callerKind`)
//
// The claim is not the only thing that marks an app. Auth keeps a session for each connected app,
// and the database can see whose a session is (`private.caller()`, migration m16_mcp_review). A
// token that names an app's session is an app's token also when the claim is missing from it:
// Auth always writes the claim today, and nothing here depends on that staying so.
//
// Nothing here checks a signature. That is Auth's work, and each function asks Auth about the
// same token string before it acts on what it read here. A token Auth accepted was signed by Auth
// over exactly these bytes, so the claims read here are the ones Auth wrote.

/** The claims of a token shaped like a JWT, or null when it is not one. Not verified. */
export function tokenClaims(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) return null;
  try {
    const base64 = parts[1].replaceAll('-', '+').replaceAll('_', '/').replace(/=+$/, '');
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** True when the token was given to a connected app. Anything at all in `client_id` counts. */
export function isOAuthClientToken(token: string): boolean {
  const claims = tokenClaims(token);
  return claims !== null && claims.client_id !== undefined && claims.client_id !== null;
}

/** The connected app's id, when the claim holds one as Auth writes it. */
export function oauthClientOf(token: string): string | null {
  const client = tokenClaims(token)?.client_id;
  return typeof client === 'string' && client.length > 0 ? client : null;
}

export type CallerKind = 'person' | 'app' | 'app_gone';

/**
 * Whose token this is: the person's own session, an app they connected, or an app whose session
 * is gone. Null when that could not be found out, which is a reason to try again and never a
 * reason to let the caller in. It never rejects, so it can be started beside the question to Auth.
 *
 *   - the `client_id` claim: an app, and nothing is asked;
 *   - no claim and no session named: the person, as the database would say too;
 *   - no claim and a session named: the database is asked, with the token itself, whether Auth
 *     made that session for an app (`caller_kind`). One request, for every call from the Scribe app.
 */
export async function callerKind(keys: { supabaseUrl: string; publishableKey: string }, fetchImpl: typeof fetch, token: string): Promise<CallerKind | null> {
  if (isOAuthClientToken(token)) return 'app';
  const session = tokenClaims(token)?.session_id;
  if (session === undefined || session === null) return 'person';
  try {
    const answer = await fetchImpl(`${keys.supabaseUrl}/rest/v1/rpc/caller_kind`, {
      method: 'POST',
      headers: { apikey: keys.publishableKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    });
    if (!answer.ok) {
      await answer.body?.cancel();
      return null;
    }
    const kind: unknown = await answer.json();
    return kind === 'person' || kind === 'app' || kind === 'app_gone' ? kind : null;
  } catch {
    return null;
  }
}
