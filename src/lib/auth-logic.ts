// Pure helpers behind the sign-in screen and the greeting. No React, no Supabase client.

/** Design copy for a wrong email or password (Sign-In-Error board). */
export const WRONG_CREDENTIALS = 'That email and password don’t match.';
/** Shown when the server could not be reached. Not drawn in the design; flagged for review. */
export const NO_CONNECTION = 'Couldn’t reach Scribe. Check your connection and try again.';

export function canSubmit(email: string, password: string): boolean {
  return email.trim().length > 0 && password.length > 0;
}

type AuthErrorLike = { code?: string; status?: number; name?: string };

export function signInErrorMessage(error: AuthErrorLike): string {
  const unreachable =
    error.name === 'AuthRetryableFetchError' || error.status === 0 || (error.status !== undefined && error.status >= 500);
  return unreachable ? NO_CONNECTION : WRONG_CREDENTIALS;
}

/** First name for "Hi, {first name}": the display name's first word, else the email's local part. */
export function firstName(displayName: string | null | undefined, email: string | null | undefined): string {
  const fromName = displayName?.trim().split(/\s+/)[0];
  if (fromName) return fromName;
  const local = email?.split('@')[0]?.split(/[._+-]/)[0];
  if (local) return local.charAt(0).toUpperCase() + local.slice(1);
  return 'there';
}

export const NAME_MAX = 60;

/** A name typed on Profile: one line, single spaces, at most sixty characters. Null when nothing is left. */
export function cleanName(text: string): string | null {
  const name = text.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  return name || null;
}

export function initial(name: string): string {
  const first = name.trim().charAt(0);
  return first ? first.toUpperCase() : '?';
}
