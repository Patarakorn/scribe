// GENERATED from packages/shared/src/models.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The only place model IDs live (PRD working agreement 4, section 3.6).
// When an ID here changes, check it against the provider's docs and note the date beside it, as `image` and `transcription` do.

export const MODELS = {
  /** Chat agent, writing, combining saves. */
  chat: 'gpt-6.2-sol',
  /** Reading screenshots, photos, slides, handwriting. */
  vision: 'gpt-6.1-terra',
  /** Triage, tagging, titling, emoji, goal matching, chaptering. */
  triage: 'gpt-6-luna',
  embedding: 'text-embedding-3-small',
  /** Area covers. Checked against the provider's docs on 2026-12-25 (M2): the fast image model. */
  image: 'gpt-image-2.6-flare',
  /** Speech to text. Checked against the provider's docs on 2026-12-28 (M6): plain text only, no timestamps, 25 MB a file. */
  transcription: 'gpt-transcribe',
} as const;

export type ModelRole = keyof typeof MODELS;

export const EMBEDDING_DIMENSIONS = 1536;
