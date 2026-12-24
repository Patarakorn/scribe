// The real models (PRD 3.6). Model IDs come from packages/shared/src/models.ts and nowhere else.
import { MODELS } from '@scribe/shared/models';
import { AiError, embed, respond, respondJson, toBase64, type AiCall } from '@scribe/shared/openai';
import { EXTRACT_IMAGE_INSTRUCTIONS, EXTRACT_PDF_INSTRUCTIONS, understandPrompt, weekdayName } from '@scribe/shared/prompts';
import { UNDERSTAND_JSON_SCHEMA } from '@scribe/shared/understand';

import { type Ai, PermanentError } from './types';

/** A refusal or a rejected request will not go differently next time; everything else may. */
async function settled<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AiError && !error.retryable) throw new PermanentError('Scribe couldn’t read this one.');
    throw error;
  }
}

export function createOpenAiAi(apiKey: string, fetchImpl: typeof fetch = fetch): Ai {
  const call: AiCall = { apiKey, fetch: fetchImpl };
  return {
    read: (input) =>
      settled(async () => {
        const data = toBase64(input.bytes);
        const answer = await respond(call, {
          model: MODELS.vision,
          instructions: input.kind === 'pdf' ? EXTRACT_PDF_INSTRUCTIONS : EXTRACT_IMAGE_INSTRUCTIONS,
          content:
            input.kind === 'pdf'
              ? [{ type: 'input_file', filename: input.name ?? 'document.pdf', file_data: `data:application/pdf;base64,${data}` }]
              : [{ type: 'input_image', image_url: `data:image/jpeg;base64,${data}`, detail: 'high' }],
          effort: 'low',
        });
        return { text: answer.text.trim(), usage: { model: MODELS.vision, ...answer.usage } };
      }),

    understand: (input) =>
      settled(async () => {
        const prompt = understandPrompt({ ...input, weekday: weekdayName(input.today) });
        const answer = await respondJson(call, {
          model: MODELS.chat,
          instructions: prompt.instructions,
          content: prompt.content,
          schema: { name: 'understand', schema: UNDERSTAND_JSON_SCHEMA },
          effort: 'low',
        });
        return { raw: answer.json, usage: { model: MODELS.chat, ...answer.usage } };
      }),

    embed: (texts) =>
      settled(async () => {
        const answer = await embed(call, MODELS.embedding, texts);
        return { vectors: answer.vectors, usage: { model: MODELS.embedding, ...answer.usage } };
      }),
  };
}
