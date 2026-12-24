import { describe, expect, it } from 'vitest';

import { canSubmit, firstName, initial, signInErrorMessage } from '../auth-logic';

describe('canSubmit', () => {
  it('needs both an email and a password', () => {
    expect(canSubmit('', '')).toBe(false);
    expect(canSubmit('perce@example.com', '')).toBe(false);
    expect(canSubmit('   ', 'secret')).toBe(false);
    expect(canSubmit(' perce@example.com ', 'secret')).toBe(true);
  });
});

describe('signInErrorMessage', () => {
  it('uses the design copy for wrong credentials', () => {
    expect(signInErrorMessage({ code: 'invalid_credentials', status: 400 })).toBe(
      'That email and password don’t match.',
    );
  });

  it('treats malformed input from the server as wrong credentials', () => {
    expect(signInErrorMessage({ code: 'validation_failed', status: 400 })).toBe(
      'That email and password don’t match.',
    );
  });

  it('says something different when the server could not be reached', () => {
    const message = signInErrorMessage({ name: 'AuthRetryableFetchError', status: 0 });
    expect(message).not.toBe('That email and password don’t match.');
    expect(message.length).toBeGreaterThan(0);
  });
});

describe('firstName', () => {
  it('takes the first word of the display name', () => {
    expect(firstName('Perce Mato', 'x@example.com')).toBe('Perce');
  });

  it('falls back to the email local part, capitalised', () => {
    expect(firstName(null, 'perce.mato@example.com')).toBe('Perce');
    expect(firstName('  ', 'sam@example.com')).toBe('Sam');
  });

  it('never returns an empty string', () => {
    expect(firstName(null, null)).toBe('there');
  });
});

describe('initial', () => {
  it('is the uppercased first letter of the first name', () => {
    expect(initial('perce')).toBe('P');
    expect(initial('')).toBe('?');
  });
});
