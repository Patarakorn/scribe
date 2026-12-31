// Found by the hosted M15 acceptance (31 Dec 2026): capture refused a share card's token before it
// read the picture sent with it, and the next request on that worker hung until the platform
// stopped it (503 after 160 s). Whatever a handler leaves unread of a request is read off before
// the answer goes.
import { assertEquals } from '@std/assert';
import { drained } from '../../_shared/drained.ts';

const big = () => new Request('http://localhost/', { method: 'POST', body: 'x'.repeat(300_000) });

Deno.test('drained: a body the handler did not read is read off, and the answer is the handler’s', async () => {
  const request = big();
  const response = await drained(() => Promise.resolve(new Response('no', { status: 401 })))(request);
  assertEquals(request.bodyUsed, true);
  assertEquals([response.status, await response.text()], [401, 'no']);
});

Deno.test('drained: a body the handler read is left as it is', async () => {
  const request = big();
  let length = 0;
  const response = await drained(async (r) => {
    length = (await r.text()).length;
    return new Response('ok');
  })(request);
  assertEquals([length, response.status], [300_000, 200]);
});

Deno.test('drained: a request with no body is answered as it is', async () => {
  const response = await drained(() => Promise.resolve(new Response(null, { status: 405 })))(new Request('http://localhost/'));
  assertEquals(response.status, 405);
});
