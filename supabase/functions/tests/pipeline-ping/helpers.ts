// Test doubles for the pipeline-ping tests. Everything runs offline: fetch is a recorder.
import type { PingDeps } from '../../pipeline-ping/handler.ts';

export const SUPABASE_URL = 'https://project.supabase.co';
export const SECRET_KEY = 'sb_secret_test_0123456789abcdef';
export const LEGACY_KEY = 'legacy.service-role.jwt';
export const PUBLISHABLE_KEY = 'sb_publishable_test_0123456789';
export const AWS_ACCESS_KEY_ID = 'AKIATESTTESTTESTTEST';
export const AWS_SECRET_ACCESS_KEY = 'test/secret/access/key/0123456789abcdefgh';
export const REGION = 'us-east-2';
export const QUEUE_URL = 'https://sqs.us-east-2.amazonaws.com/123456789012/scribe-jobs';
export const JOB_ID = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
export const NOW = new Date('2026-12-23T12:00:00.000Z');

export const FULL_ENV: Record<string, string> = {
  SUPABASE_URL,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
  SUPABASE_SERVICE_ROLE_KEY: LEGACY_KEY,
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  SCRIBE_AWS_ACCESS_KEY_ID: AWS_ACCESS_KEY_ID,
  SCRIBE_AWS_SECRET_ACCESS_KEY: AWS_SECRET_ACCESS_KEY,
  SCRIBE_AWS_REGION: REGION,
  SCRIBE_SQS_QUEUE_URL: QUEUE_URL,
};

export type Recorded = { request: Request; body: string };
export type Responder = (request: Request, body: string) => Response | Promise<Response>;

const defaultResponder: Responder = (request) => {
  const url = new URL(request.url);
  if (url.host === 'project.supabase.co' && request.method === 'POST') return new Response(null, { status: 201 });
  if (url.host === 'project.supabase.co' && request.method === 'PATCH') return new Response(null, { status: 204 });
  if (url.host === `sqs.${REGION}.amazonaws.com`) {
    return Response.json({ MessageId: 'message-1', MD5OfMessageBody: 'd41d8cd98f00b204e9800998ecf8427e' });
  }
  return new Response('unexpected request', { status: 599 });
};

export function harness(options: { env?: Record<string, string>; respond?: Responder } = {}) {
  const calls: Recorded[] = [];
  const respond = options.respond ?? defaultResponder;
  const env = options.env ?? FULL_ENV;
  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = await request.clone().text();
    calls.push({ request, body });
    return await respond(request, body);
  }) as typeof fetch;
  const deps: PingDeps = {
    env: { get: (name) => env[name] },
    fetch: fetchImpl,
    now: () => NOW,
    uuid: () => JOB_ID,
  };
  return { deps, calls, defaultResponder };
}

export function post(headers: Record<string, string> = {}): Request {
  return new Request('https://project.supabase.co/functions/v1/pipeline-ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: '{}',
  });
}

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
async function hmac(key: ArrayBuffer | Uint8Array, text: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(text));
}

export type ParsedAuthorization = {
  accessKeyId: string;
  date: string;
  region: string;
  service: string;
  signedHeaders: string[];
  signature: string;
};

export function parseAuthorization(header: string | null): ParsedAuthorization {
  const match = (header ?? '').match(
    /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/,
  );
  if (!match) throw new Error(`not a SigV4 Authorization header: ${header}`);
  return {
    accessKeyId: match[1],
    date: match[2],
    region: match[3],
    service: match[4],
    signedHeaders: match[5].split(';'),
    signature: match[6],
  };
}

/** Independent SigV4 implementation (AWS "Create a signed request" steps 1-4), used to check aws4fetch's output. */
export async function expectedSignature(recorded: Recorded, secretAccessKey: string): Promise<string> {
  const { request, body } = recorded;
  const auth = parseAuthorization(request.headers.get('authorization'));
  const url = new URL(request.url);
  const amzDate = request.headers.get('x-amz-date') ?? '';
  const canonicalHeaders = auth.signedHeaders
    .map((name) => `${name}:${name === 'host' ? url.host : (request.headers.get(name) ?? '').trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const canonicalRequest = [
    request.method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaders,
    auth.signedHeaders.join(';'),
    await sha256(body),
  ].join('\n');
  const scope = `${auth.date}/${auth.region}/${auth.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonicalRequest)].join('\n');
  const kDate = await hmac(encoder.encode(`AWS4${secretAccessKey}`), auth.date);
  const kRegion = await hmac(kDate, auth.region);
  const kService = await hmac(kRegion, auth.service);
  const kSigning = await hmac(kService, 'aws4_request');
  return hex(await hmac(kSigning, stringToSign));
}
