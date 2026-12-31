// Entry point. All behaviour lives in handler.ts so it can be tested without a server.
import { drained } from '../_shared/drained.ts';
import { handleCapture } from './handler.ts';

Deno.serve(drained((request) =>
  handleCapture(request, {
    env: Deno.env,
    fetch,
    now: () => new Date(),
    uuid: () => crypto.randomUUID(),
  })
));
