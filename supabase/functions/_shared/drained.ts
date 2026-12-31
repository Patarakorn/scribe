// What a handler leaves unread of a request is read off before the answer goes.
//
// A handler that refuses a request early (no token, a token of the wrong shape) answers without
// reading the body. On the hosted runtime the next request on that worker then waited until the
// platform stopped the worker, and was answered 503 after 160 s (the share card's picture, M15's
// hosted acceptance, 31 Dec 2026). A body is never larger than the platform lets in.

export function drained(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    const response = await handler(request);
    if (request.body !== null && !request.bodyUsed) {
      try {
        await request.arrayBuffer();
      } catch {
        // The caller went away: there is nothing left to read.
      }
    }
    return response;
  };
}
