import { describe, expect, it } from 'vitest';

import { launchAccount } from '../e2e-launch-logic';

describe('launchAccount', () => {
  it('reads the account a screen test launched the app with', () => {
    expect(launchAccount('demo')).toBe('demo');
    expect(launchAccount('demo2')).toBe('demo2');
    expect(launchAccount(' owner ')).toBe('owner');
  });

  it('is nothing when the app was launched the usual way', () => {
    expect(launchAccount(undefined)).toBeNull();
    expect(launchAccount(null)).toBeNull();
    expect(launchAccount('')).toBeNull();
  });

  it('needs a plain account name', () => {
    expect(launchAccount('a@b.c')).toBeNull();
    expect(launchAccount('../demo')).toBeNull();
    expect(launchAccount('Demo')).toBeNull();
    expect(launchAccount(1)).toBeNull();
    expect(launchAccount({ key: 'demo' })).toBeNull();
  });
});
