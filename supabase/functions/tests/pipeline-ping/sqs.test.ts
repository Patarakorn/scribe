import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';

import { sendMessage, SqsError } from '../../_shared/sqs.ts';
import { pingJob } from '../../_shared/job-message.ts';
import { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, expectedSignature, JOB_ID, NOW, parseAuthorization, QUEUE_URL, type Recorded, REGION } from './helpers.ts';

const config = { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY, region: REGION, queueUrl: QUEUE_URL };

function recorder(respond: () => Response | Promise<Response>) {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push({ request, body: await request.clone().text() });
    return await respond();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

Deno.test('sendMessage returns the message id and signs the exact body it sends', async () => {
  const { calls, fetchImpl } = recorder(() => Response.json({ MessageId: 'abc-123' }));
  const result = await sendMessage(config, '{"hello":"world"}', { fetch: fetchImpl, now: () => NOW });

  assertEquals(result, { messageId: 'abc-123' });
  assertEquals(calls.length, 1);
  assertEquals(JSON.parse(calls[0].body), { QueueUrl: QUEUE_URL, MessageBody: '{"hello":"world"}' });
  const auth = parseAuthorization(calls[0].request.headers.get('authorization'));
  assertEquals(`${auth.region}/${auth.service}`, 'us-east-2/sqs');
  assertEquals(auth.signature, await expectedSignature(calls[0], AWS_SECRET_ACCESS_KEY));
});

Deno.test('sendMessage does not retry by itself: one failed request, one error', async () => {
  const { calls, fetchImpl } = recorder(() => Response.json({ __type: 'com.amazonaws.sqs#RequestThrottled' }, { status: 400 }));
  const error = await assertRejects(() => sendMessage(config, 'x', { fetch: fetchImpl, now: () => NOW }), SqsError);
  assertEquals(calls.length, 1);
  assertEquals(error.status, 400);
  assertStringIncludes(error.message, 'RequestThrottled');
});

Deno.test('sendMessage refuses a queue outside the configured region', async () => {
  const { calls, fetchImpl } = recorder(() => Response.json({ MessageId: 'x' }));
  await assertRejects(
    () => sendMessage({ ...config, queueUrl: 'https://sqs.us-west-2.amazonaws.com/123456789012/scribe-jobs' }, 'x', { fetch: fetchImpl, now: () => NOW }),
    Error,
    'us-east-2',
  );
  await assertRejects(() => sendMessage({ ...config, queueUrl: 'https://example.com/123/scribe-jobs' }, 'x', { fetch: fetchImpl, now: () => NOW }));
  assertEquals(calls.length, 0);
});

Deno.test('the ping job built for the queue has the shape the workers parse', () => {
  assertEquals(pingJob(JOB_ID), { v: 1, kind: 'ping', job_id: JOB_ID });
});
