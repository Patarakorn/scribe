// Which kind of token a caller holds.
//
// Supabase Auth's OAuth server gives an app the person connected (through the `mcp` function) an
// access token that is an ordinary session token of that person with one more claim, `client_id`.
// Auth answers "yes, this is them" for it at GET /auth/v1/user, the same as for the Scribe app's
// own session. So every function has to look at the claim itself:
//
//   mcp                     serves only tokens that have it
//   chat, capture, account  refuse tokens that have it
//
// Nothing here checks a signature. That is Auth's work, and each function asks Auth about the
// same token string before or after it reads the claim. A token Auth accepted was signed by Auth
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
