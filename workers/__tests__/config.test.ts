import { describe, expect, it, vi } from 'vitest';

import { createConfigLoader, SERVICE_KEY_PARAMETER, SUPABASE_URL_PARAMETER } from '../src/config';

const found = [
  { Name: SUPABASE_URL_PARAMETER, Value: 'https://example.supabase.co/' },
  { Name: SERVICE_KEY_PARAMETER, Value: 'sb_secret_test' },
];

describe('worker configuration from Parameter Store', () => {
  it('reads both parameters in one decrypted call', async () => {
    const getParameters = vi.fn().mockResolvedValue({ Parameters: found, InvalidParameters: [] });
    const load = createConfigLoader(getParameters);

    await expect(load()).resolves.toEqual({ supabaseUrl: 'https://example.supabase.co', serviceKey: 'sb_secret_test' });
    expect(getParameters).toHaveBeenCalledWith({
      Names: ['/scribe/supabase-url', '/scribe/supabase-service-role-key'],
      WithDecryption: true,
    });
  });

  it('asks Parameter Store once per container, however many jobs run', async () => {
    const getParameters = vi.fn().mockResolvedValue({ Parameters: found });
    const load = createConfigLoader(getParameters);
    await Promise.all([load(), load(), load()]);
    await load();
    expect(getParameters).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failure: the next job tries again', async () => {
    const getParameters = vi
      .fn()
      .mockRejectedValueOnce(new Error('ThrottlingException'))
      .mockResolvedValueOnce({ Parameters: found });
    const load = createConfigLoader(getParameters);
    await expect(load()).rejects.toThrow(/Throttling/);
    await expect(load()).resolves.toMatchObject({ serviceKey: 'sb_secret_test' });
  });

  it('names a missing parameter without printing any value', async () => {
    const getParameters = vi.fn().mockResolvedValue({ Parameters: [found[0]], InvalidParameters: [SERVICE_KEY_PARAMETER] });
    const load = createConfigLoader(getParameters);
    const error = await load().catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('/scribe/supabase-service-role-key');
    expect((error as Error).message).not.toContain('example.supabase.co');
  });
});

describe('the model key from Parameter Store', () => {
  it('is its own decrypted read, cached per container', async () => {
    const { createSecretLoader, OPENAI_KEY_PARAMETER } = await import('../src/config');
    const getParameters = vi.fn().mockResolvedValue({ Parameters: [{ Name: OPENAI_KEY_PARAMETER, Value: 'sk-test' }] });
    const load = createSecretLoader(getParameters, OPENAI_KEY_PARAMETER);
    await expect(load()).resolves.toBe('sk-test');
    await load();
    expect(getParameters).toHaveBeenCalledTimes(1);
    expect(getParameters).toHaveBeenCalledWith({ Names: ['/scribe/openai-api-key'], WithDecryption: true });
  });

  it('names the missing parameter and tries again next time', async () => {
    const { createSecretLoader, OPENAI_KEY_PARAMETER } = await import('../src/config');
    const getParameters = vi.fn().mockResolvedValueOnce({ Parameters: [] }).mockResolvedValueOnce({ Parameters: [{ Name: OPENAI_KEY_PARAMETER, Value: 'sk-test' }] });
    const load = createSecretLoader(getParameters, OPENAI_KEY_PARAMETER);
    await expect(load()).rejects.toThrow('/scribe/openai-api-key');
    await expect(load()).resolves.toBe('sk-test');
  });
});
