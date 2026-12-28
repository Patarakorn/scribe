// GENERATED from packages/shared/src/openai.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The OpenAI calls Scribe makes, as plain fetch (PRD 3.6): Responses with a strict JSON
// answer, embeddings, and image generation for Area covers. Shared by the capture function (Deno) and the workers (Node).
//
// Errors carry the status and the provider's error code only. The response body can quote the
// prompt back, and the prompt holds what the person saved, so the body never leaves this file.

export type AiCall = { apiKey: string; fetch: typeof fetch; signal?: AbortSignal };
export type Usage = { input_tokens: number; output_tokens: number };

export class AiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** False when sending the same request again cannot help (a refusal, a bad request). */
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export type InputPart =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail?: 'low' | 'high' | 'auto' }
  | { type: 'input_file'; filename: string; file_data: string };

export type ResponseRequest = {
  model: string;
  instructions: string;
  content: InputPart[];
  /** Strict structured output. Without it the answer is plain text. */
  schema?: { name: string; schema: unknown };
  effort?: 'none' | 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
};

const code = (body: unknown): string => {
  const error = (body as { error?: { code?: unknown; type?: unknown } } | null)?.error;
  const value = typeof error?.code === 'string' ? error.code : typeof error?.type === 'string' ? error.type : '';
  return value ? ` (${value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60)})` : '';
};

async function post(call: AiCall, path: string, body: unknown): Promise<any> {
  const response = await call.fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${call.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: call.signal,
  });
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    // Not JSON: the status is all there is to report.
  }
  if (!response.ok) {
    const retryable = response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
    throw new AiError(`model call failed with ${response.status}${code(parsed)}`, response.status, retryable);
  }
  return parsed;
}

export async function respond(call: AiCall, request: ResponseRequest): Promise<{ text: string; usage: Usage }> {
  const body: Record<string, unknown> = {
    model: request.model,
    input: [
      { role: 'developer', content: request.instructions },
      { role: 'user', content: request.content },
    ],
    store: false,
  };
  if (request.schema) body.text = { format: { type: 'json_schema', name: request.schema.name, schema: request.schema.schema, strict: true } };
  if (request.effort) body.reasoning = { effort: request.effort };
  if (request.maxOutputTokens) body.max_output_tokens = request.maxOutputTokens;

  const result = await post(call, 'responses', body);
  if (result?.status !== 'completed') {
    const reason = typeof result?.incomplete_details?.reason === 'string' ? result.incomplete_details.reason : String(result?.status ?? 'unknown');
    throw new AiError(`model answer was not complete (${reason.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 60)})`, null, reason !== 'content_filter');
  }
  let text = '';
  for (const item of Array.isArray(result.output) ? result.output : []) {
    if (item?.type !== 'message') continue;
    for (const part of Array.isArray(item.content) ? item.content : []) {
      if (part?.type === 'refusal') throw new AiError('the model declined to read this', null, false);
      if (part?.type === 'output_text' && typeof part.text === 'string') text += part.text;
    }
  }
  if (!text) throw new AiError('model answer was empty', null, true);
  return { text, usage: { input_tokens: Number(result.usage?.input_tokens ?? 0), output_tokens: Number(result.usage?.output_tokens ?? 0) } };
}

/** `respond` with a schema, parsed. Throws a retryable error when the text is not JSON. */
export async function respondJson(call: AiCall, request: ResponseRequest & { schema: { name: string; schema: unknown } }): Promise<{ json: unknown; usage: Usage }> {
  const { text, usage } = await respond(call, request);
  try {
    return { json: JSON.parse(text), usage };
  } catch {
    throw new AiError('model answer was not JSON', null, true);
  }
}

export async function embed(call: AiCall, model: string, inputs: string[]): Promise<{ vectors: number[][]; usage: Usage }> {
  const result = await post(call, 'embeddings', { model, input: inputs });
  const data = Array.isArray(result?.data) ? [...result.data].sort((a, b) => a.index - b.index) : [];
  const vectors = data.map((entry) => entry.embedding as number[]);
  if (vectors.length !== inputs.length) throw new AiError('embedding count did not match', null, true);
  return { vectors, usage: { input_tokens: Number(result.usage?.prompt_tokens ?? 0), output_tokens: 0 } };
}

export type PaintRequest = { model: string; prompt: string; count: number; size: string; quality?: 'low' | 'medium' | 'high' };

/** Image generation. Returns JPEG bytes, one per picture asked for. */
export async function paint(call: AiCall, request: PaintRequest): Promise<{ images: Uint8Array[] }> {
  const result = await post(call, 'images/generations', {
    model: request.model,
    prompt: request.prompt,
    n: request.count,
    size: request.size,
    quality: request.quality ?? 'medium',
    output_format: 'jpeg',
    output_compression: 85,
  });
  const images: Uint8Array[] = [];
  for (const entry of Array.isArray(result?.data) ? result.data : []) {
    if (typeof entry?.b64_json === 'string' && entry.b64_json.length > 0) images.push(fromBase64(entry.b64_json));
  }
  if (images.length === 0) throw new AiError('image answer was empty', null, true);
  return { images };
}

export type TranscribeRequest = {
  model: string;
  bytes: Uint8Array;
  /** The file's name with its extension: the provider reads the format from it. */
  name: string;
  mime: string;
  /** Words that came just before this audio, so names and terms are spelled the same way. */
  prompt?: string | null;
};

/**
 * Speech to text for one audio file. The answer is the words only: this model gives no times.
 * Silence comes back as an empty text, which is an answer and not an error.
 */
export async function transcribe(call: AiCall, request: TranscribeRequest): Promise<{ text: string; usage: Usage }> {
  const form = new FormData();
  form.append('file', new Blob([request.bytes as Uint8Array<ArrayBuffer>], { type: request.mime }), request.name);
  form.append('model', request.model);
  if (request.prompt?.trim()) form.append('prompt', request.prompt.trim());
  const response = await call.fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${call.apiKey}` },
    body: form,
    signal: call.signal,
  });
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    // Not JSON: the status is all there is to report.
  }
  if (!response.ok) {
    const retryable = response.status === 408 || response.status === 409 || response.status === 429 || response.status >= 500;
    throw new AiError(`transcription failed with ${response.status}${code(parsed)}`, response.status, retryable);
  }
  const answer = parsed as { text?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } } | null;
  if (typeof answer?.text !== 'string') throw new AiError('transcription answer had no text', null, true);
  return { text: answer.text.trim(), usage: { input_tokens: Number(answer.usage?.input_tokens ?? 0), output_tokens: Number(answer.usage?.output_tokens ?? 0) } };
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64 for request bodies, in pieces so a 25 MB PDF does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
