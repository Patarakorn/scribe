// Entry point. All behaviour lives in handler.ts so it can be tested without a server.
import { drained } from '../_shared/drained.ts';
import { handleChat } from './handler.ts';

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void } | undefined;

Deno.serve(drained((request) =>
  handleChat(request, {
    env: Deno.env,
    fetch,
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
    // The answer is saved after the response has ended, also when the person stops it.
    background: (work) => {
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work);
    },
  })
));
