// Entry point. All behaviour lives in handler.ts so it can be tested without a server.
import { handleMcp } from './handler.ts';

Deno.serve((request) => handleMcp(request, { env: Deno.env, fetch, now: () => new Date() }));
