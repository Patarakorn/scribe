// GENERATED from packages/shared/src/chat.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Pasted AI chats. The turns are read from the paste itself, so the thread view shows the
// person's words and the assistant's exactly as pasted; the model only adds takeaways.

export type ChatTurn = { role: 'user' | 'assistant'; text: string };

const USER = ['you said', 'you', 'user', 'human', 'me'];
const ASSISTANT = ['chatgpt said', 'chatgpt', 'assistant', 'claude said', 'claude', 'gemini said', 'gemini', 'copilot said', 'copilot', 'grok', 'perplexity', 'ai'];
const SPEAKER = new RegExp(`^\\s*(${[...USER, ...ASSISTANT].join('|')})\\s*:\\s*(.*)$`, 'i');

export function parseChatTurns(text: string): ChatTurn[] {
  const turns: { role: ChatTurn['role']; lines: string[] }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(SPEAKER);
    if (match) {
      turns.push({ role: USER.includes(match[1].toLowerCase()) ? 'user' : 'assistant', lines: match[2] ? [match[2]] : [] });
    } else if (turns.length > 0) {
      turns[turns.length - 1].lines.push(line);
    }
  }
  return turns.map((turn) => ({ role: turn.role, text: turn.lines.join('\n').trim() })).filter((turn) => turn.text.length > 0);
}

/** Lines of heading allowed before the first turn ("Conversation with Gemini", a title, a date). */
const HEADING_LINES = 2;

/**
 * Whether typed or pasted text is a conversation with an AI rather than a note (M18: with the AI
 * chat tile gone, a transcript pasted into Note is still saved as an AI chat). It is one when its
 * first turn comes at once or after a short heading, it has at least two turns with words in them,
 * and both the person and the assistant speak. A note that only mentions ChatGPT, a list with one
 * speaker, or speaker lines deep inside a longer note stays a note.
 */
export function looksLikeChatTranscript(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const first = lines.findIndex((line) => SPEAKER.test(line));
  if (first < 0 || first > HEADING_LINES) return false;
  const turns = parseChatTurns(lines.slice(first).join('\n'));
  return turns.length >= 2 && turns.some((turn) => turn.role === 'user') && turns.some((turn) => turn.role === 'assistant');
}

/** The assistant's name as the paste labels it ("ChatGPT said:" -> "ChatGPT"), when it names one. */
export function assistantName(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const label = line.match(SPEAKER)?.[1];
    if (!label || USER.includes(label.toLowerCase())) continue;
    const name = label.replace(/\s+said$/i, '');
    return /^(assistant|ai)$/i.test(name) ? null : name;
  }
  return null;
}

/** The link, when the whole paste is one http(s) link and nothing else. */
export function bareUrl(text: string): string | null {
  const trimmed = text.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null;
}
