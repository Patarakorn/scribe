// One SQS SendMessage call, signed with SigV4 (PRD 3.5: Edge Functions hold an IAM key that may
// only send to the scribe-jobs queue). No AWS SDK: aws4fetch signs a plain fetch request.
import { AwsClient } from 'npm:aws4fetch@1.0.20';

export type SqsConfig = {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  queueUrl: string;
};

export type SqsDeps = {
  fetch: typeof fetch;
  now: () => Date;
};

export class SqsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'SqsError';
  }
}

/** 2026-12-23T12:00:00.000Z -> 20261223T120000Z, the format SigV4 puts in X-Amz-Date. */
function amzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * Sends one message and returns its id. It does not retry: the caller decides what a failed
 * send means (pipeline functions mark the job failed).
 */
export async function sendMessage(
  config: SqsConfig,
  messageBody: string,
  deps: SqsDeps = { fetch, now: () => new Date() },
): Promise<{ messageId: string }> {
  const endpoint = `https://sqs.${config.region}.amazonaws.com/`;
  // The key is only valid for one queue in one region; a queue URL from somewhere else is a
  // configuration mistake, and signing for the wrong region would fail with a vaguer error.
  if (!config.queueUrl.startsWith(endpoint)) {
    throw new Error(`queue URL is not an SQS queue in ${config.region}`);
  }

  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 'sqs',
    region: config.region,
    retries: 0,
  });
  const request = await client.sign(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.0',
      'X-Amz-Target': 'AmazonSQS.SendMessage',
    },
    body: JSON.stringify({ QueueUrl: config.queueUrl, MessageBody: messageBody }),
    aws: { datetime: amzDate(deps.now()) },
  });

  const response = await deps.fetch(request);
  const text = await response.text();
  if (!response.ok) {
    throw new SqsError(`SQS SendMessage failed with ${response.status}${errorType(text)}`, response.status);
  }
  let messageId = '';
  try {
    messageId = String((JSON.parse(text) as { MessageId?: unknown }).MessageId ?? '');
  } catch {
    // A 2xx without a JSON body still means the message was accepted.
  }
  return { messageId };
}

/** The error code only (for example QueueDoesNotExist). The message text is not passed on. */
function errorType(body: string): string {
  try {
    const type = (JSON.parse(body) as { __type?: unknown }).__type;
    if (typeof type === 'string' && type.length > 0) {
      return ` (${type.split('#').pop()!.replace(/[^A-Za-z0-9.]/g, '').slice(0, 80)})`;
    }
  } catch {
    // Not JSON (for example an XML error from a proxy): the status code is enough.
  }
  return '';
}
