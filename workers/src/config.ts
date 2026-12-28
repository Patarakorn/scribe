// Worker configuration lives in Parameter Store (PRD 3.5), not in function environment
// variables: the service key is a SecureString, decrypted on read and held in memory only.
import { GetParametersCommand, SSMClient, type GetParametersCommandInput, type GetParametersCommandOutput } from '@aws-sdk/client-ssm';

import type { SupabaseConfig } from './job-log';

export const SUPABASE_URL_PARAMETER = '/scribe/supabase-url';
export const SERVICE_KEY_PARAMETER = '/scribe/supabase-service-role-key';
export const OPENAI_KEY_PARAMETER = '/scribe/openai-api-key';
export const SUPADATA_KEY_PARAMETER = '/scribe/supadata-api-key';

export type GetParameters = (
  input: GetParametersCommandInput,
) => Promise<Pick<GetParametersCommandOutput, 'Parameters' | 'InvalidParameters'>>;

/**
 * Returns a loader that reads both parameters once per container. A failed read is not cached,
 * so the next step retry or the next job asks again.
 */
export function createConfigLoader(getParameters: GetParameters): () => Promise<SupabaseConfig> {
  let cached: Promise<SupabaseConfig> | undefined;

  const read = async (): Promise<SupabaseConfig> => {
    const output = await getParameters({
      Names: [SUPABASE_URL_PARAMETER, SERVICE_KEY_PARAMETER],
      WithDecryption: true,
    });
    const value = (name: string) => output.Parameters?.find((parameter) => parameter.Name === name)?.Value;
    const supabaseUrl = value(SUPABASE_URL_PARAMETER);
    const serviceKey = value(SERVICE_KEY_PARAMETER);
    const missing = [!supabaseUrl && SUPABASE_URL_PARAMETER, !serviceKey && SERVICE_KEY_PARAMETER].filter(Boolean);
    if (!supabaseUrl || !serviceKey) {
      throw new Error(`missing Parameter Store entries: ${missing.join(', ')}`);
    }
    return { supabaseUrl: supabaseUrl.replace(/\/+$/, ''), serviceKey };
  };

  return () => {
    cached ??= read().catch((error) => {
      cached = undefined;
      throw error;
    });
    return cached;
  };
}

/**
 * The model key is its own parameter and its own read: the ping job never needs it, so the
 * round trip keeps working on a stack where the key has not been stored yet.
 */
export function createSecretLoader(getParameters: GetParameters, name: string): () => Promise<string> {
  let cached: Promise<string> | undefined;
  const read = async () => {
    const output = await getParameters({ Names: [name], WithDecryption: true });
    const value = output.Parameters?.find((parameter) => parameter.Name === name)?.Value;
    if (!value) throw new Error(`missing Parameter Store entries: ${name}`);
    return value;
  };
  return () => {
    cached ??= read().catch((error) => {
      cached = undefined;
      throw error;
    });
    return cached;
  };
}

let client: SSMClient | undefined;

/** The loader the deployed functions use. The client is created on first use, not at import. */
export const loadSupabaseConfig = createConfigLoader((input) => {
  client ??= new SSMClient({});
  return client.send(new GetParametersCommand(input));
});

export const loadOpenAiKey = createSecretLoader((input) => {
  client ??= new SSMClient({});
  return client.send(new GetParametersCommand(input));
}, OPENAI_KEY_PARAMETER);

/** The link reader's key. Read only when a link is being read. */
export const loadSupadataKey = createSecretLoader((input) => {
  client ??= new SSMClient({});
  return client.send(new GetParametersCommand(input));
}, SUPADATA_KEY_PARAMETER);
