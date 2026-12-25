// A model that follows a script: each time it is called it is given the next step (some words,
// some tool calls, or both) and streams it the way a real model would. The local stand-in for
// the chat model is this with the project's fixed rules as the script; tests write their own.
import type { LanguageModel } from 'ai';

import type { FakeChatStep } from '../_shared/shared/fake-ai.ts';

/** What a model is handed on each call: the conversation so far and the tools it may use. */
export type ModelCall = { prompt: unknown; tools?: { name: string }[]; abortSignal?: AbortSignal };

const USAGE = { inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 0, text: 0, reasoning: 0 } };

export function stepModel(next: (call: ModelCall) => FakeChatStep, delayMs = 0): LanguageModel {
  let calls = 0;
  const model = {
    specificationVersion: 'v4',
    provider: 'scribe',
    modelId: 'stand-in',
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error('the stand-in model only streams')),
    doStream: (call: ModelCall) => {
      const step = next(call);
      const turn = ++calls;
      const chunks: Record<string, unknown>[] = [{ type: 'stream-start', warnings: [] }];
      if (step.text) {
        const id = `text-${turn}`;
        chunks.push({ type: 'text-start', id });
        // Word by word, spaces kept, so the thread fills in the way it does with a real model.
        for (const word of step.text.match(/\S+\s*/g) ?? []) chunks.push({ type: 'text-delta', id, delta: word });
        chunks.push({ type: 'text-end', id });
      }
      (step.calls ?? []).forEach((entry, index) => {
        chunks.push({ type: 'tool-call', toolCallId: `call-${turn}-${index}`, toolName: entry.tool, input: JSON.stringify(entry.input) });
      });
      chunks.push({ type: 'finish', finishReason: { unified: (step.calls ?? []).length > 0 ? 'tool-calls' : 'stop', raw: undefined }, usage: USAGE });

      let index = 0;
      const stream = new ReadableStream({
        async pull(controller) {
          if (call.abortSignal?.aborted) return controller.error(new DOMException('The answer was stopped.', 'AbortError'));
          if (index >= chunks.length) return controller.close();
          const chunk = chunks[index++];
          if (delayMs > 0 && chunk.type === 'text-delta') await new Promise((resolve) => setTimeout(resolve, delayMs));
          controller.enqueue(chunk);
        },
      });
      return Promise.resolve({ stream });
    },
  };
  return model as unknown as LanguageModel;
}
