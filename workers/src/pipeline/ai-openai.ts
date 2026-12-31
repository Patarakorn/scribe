// The real models (PRD 3.6). Model IDs come from packages/shared/src/models.ts and nowhere else.
import { AREA_SUMMARY_JSON_SCHEMA, areaSummaryPrompt } from '@scribe/shared/area-summary';
import { DECK_NOTES_JSON_SCHEMA } from '@scribe/shared/deck';
import { COVER_PICK_INSTRUCTIONS, COVER_PICK_JSON_SCHEMA, COVER_SIZE, coverPickInput } from '@scribe/shared/covers';
import { MODELS } from '@scribe/shared/models';
import { AiError, embed, paint, respond, respondJson, toBase64, transcribe, type AiCall } from '@scribe/shared/openai';
import { GOAL_MATCH_JSON_SCHEMA } from '@scribe/shared/memory';
import { chapterPrompt, CHAPTERS_JSON_SCHEMA, deckNotesPrompt, EXTRACT_IMAGE_INSTRUCTIONS, EXTRACT_PDF_INSTRUCTIONS, goalMatchPrompt, relatePrompt, triagePrompt, understandPrompt, weekdayName } from '@scribe/shared/prompts';
import { SEGMENT_MIME } from '@scribe/shared/recording';
import { RELATE_JSON_SCHEMA } from '@scribe/shared/relate';
import { SLIDE_MATCH_JSON_SCHEMA, SLIDE_MATCH_OUTPUT_TOKENS, slideMatchPrompt } from '@scribe/shared/slides';
import { TRIAGE_JSON_SCHEMA } from '@scribe/shared/triage';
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

    transcribe: (input) =>
      settled(async () => {
        const answer = await transcribe(call, { model: MODELS.transcription, bytes: input.bytes, name: input.name, mime: SEGMENT_MIME, prompt: input.prompt });
        return { text: answer.text, usage: { model: MODELS.transcription, ...answer.usage } };
      }),

    triage: (input) =>
      settled(async () => {
        const prompt = triagePrompt({ type: input.type, text: input.text, fileName: null, image: null, areas: input.areas, goals: input.goals, corrections: [], today: input.today, weekday: weekdayName(input.today), language: input.language });
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'triage', schema: TRIAGE_JSON_SCHEMA }, effort: 'none', maxOutputTokens: 400 });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    relate: (input) =>
      settled(async () => {
        const prompt = relatePrompt(input);
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'relate', schema: RELATE_JSON_SCHEMA }, effort: 'low', maxOutputTokens: 600 });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    matchGoal: (input) =>
      settled(async () => {
        const prompt = goalMatchPrompt(input);
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'goal_match', schema: GOAL_MATCH_JSON_SCHEMA }, effort: 'low', maxOutputTokens: 600 });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    // One small call per Area a save landed in: a sentence or two, from the summary so far and the new save.
    summarizeArea: (input) =>
      settled(async () => {
        const prompt = areaSummaryPrompt(input);
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: [{ type: 'input_text', text: prompt.text }], schema: { name: 'area_summary', schema: AREA_SUMMARY_JSON_SCHEMA }, effort: 'none', maxOutputTokens: 200 });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    // Slides are read with the vision model: a figure or an equation is most of what a slide says.
    deckNotes: (input) =>
      settled(async () => {
        const prompt = deckNotesPrompt({ title: input.title, pageCount: input.pageCount, pages: input.pages.map((page) => ({ n: page.n, text: page.text, image: page.image ? toBase64(page.image) : null })), language: input.language });
        const answer = await respondJson(call, { model: MODELS.vision, instructions: prompt.instructions, content: prompt.content, schema: { name: 'deck_notes', schema: DECK_NOTES_JSON_SCHEMA }, effort: 'low' });
        return { raw: answer.json, usage: { model: MODELS.vision, ...answer.usage } };
      }),

    chapter: (input) =>
      settled(async () => {
        const prompt = chapterPrompt(input);
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: prompt.content, schema: { name: 'chapters', schema: CHAPTERS_JSON_SCHEMA }, effort: 'low' });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    // Which slide was up when (M14): one small call for a lecture with its slides attached.
    matchSlides: (input) =>
      settled(async () => {
        const prompt = slideMatchPrompt(input);
        const answer = await respondJson(call, { model: MODELS.triage, instructions: prompt.instructions, content: [{ type: 'input_text', text: prompt.text }], schema: { name: 'slide_match', schema: SLIDE_MATCH_JSON_SCHEMA }, effort: 'low', maxOutputTokens: SLIDE_MATCH_OUTPUT_TOKENS });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    embed: (texts) =>
      settled(async () => {
        const answer = await embed(call, MODELS.embedding, texts);
        return { vectors: answer.vectors, usage: { model: MODELS.embedding, ...answer.usage } };
      }),

    pickCover: (input) =>
      settled(async () => {
        const answer = await respondJson(call, {
          model: MODELS.triage,
          instructions: COVER_PICK_INSTRUCTIONS,
          content: [{ type: 'input_text', text: coverPickInput(input) }],
          schema: { name: 'cover', schema: COVER_PICK_JSON_SCHEMA },
          effort: 'none',
          maxOutputTokens: 300,
        });
        return { raw: answer.json, usage: { model: MODELS.triage, ...answer.usage } };
      }),

    paint: (input) =>
      settled(async () => {
        const answer = await paint(call, { model: MODELS.image, prompt: input.prompt, count: input.count, size: COVER_SIZE, quality: 'medium' });
        return { images: answer.images, usage: { model: MODELS.image, input_tokens: 0, output_tokens: 0 } };
      }),
  };
}
