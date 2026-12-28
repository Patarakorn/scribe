// SQS -> durable function. A standard Lambda with one job: start a named durable execution of
// the ingest function for each queue message, asynchronously. One kind of job goes elsewhere: a
// recording's segment is a single model call, so it runs in the plain segment function.
//
// Why not point the queue at the durable function directly: an SQS event source mapping invokes
// synchronously (the whole execution is then capped at 30 minutes) and cannot name the execution, so a
// redelivered message would start a second run. Naming the execution after the job makes the
// start idempotent, and an asynchronous start lets the execution outlive this invocation.
import { InvokeCommand, LambdaClient, type InvokeCommandInput } from '@aws-sdk/client-lambda';
import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';

import { dispatchRecords } from './dispatch-core';

export type Invoke = (input: InvokeCommandInput) => Promise<unknown>;
export type DispatchDeps = { invoke: Invoke; ingestFunctionArn: string; /** The plain function that transcribes one segment of a recording. */ segmentFunctionArn?: string };

export function createDispatchHandler(deps: DispatchDeps) {
  // Durable functions must be invoked through a version or alias. Checked when the container
  // starts, so a bad deployment fails on its first message and not silently later.
  if (!/^arn:aws[a-z-]*:lambda:[a-z0-9-]+:\d{12}:function:[A-Za-z0-9-_]+:[A-Za-z0-9-_$]+$/.test(deps.ingestFunctionArn)) {
    throw new Error('INGEST_FUNCTION_ARN must be a qualified Lambda ARN (function:name:alias)');
  }
  const encoder = new TextEncoder();

  return async (event: SQSEvent): Promise<SQSBatchResponse> =>
    dispatchRecords(
      event.Records.map((record) => ({ messageId: record.messageId, body: record.body })),
      async (name, message) => {
        if (message.kind === 'segment') {
          if (!deps.segmentFunctionArn) throw new Error('SEGMENT_FUNCTION_ARN is not set');
          // Not durable, so it has no name. The segment itself is claimed in one statement, which is what keeps a redelivery from doing it twice.
          await deps.invoke({ FunctionName: deps.segmentFunctionArn, InvocationType: 'Event', Payload: encoder.encode(JSON.stringify(message)) });
          return;
        }
        await deps.invoke({
          FunctionName: deps.ingestFunctionArn,
          InvocationType: 'Event',
          DurableExecutionName: name,
          Payload: encoder.encode(JSON.stringify(message)),
        });
      },
    );
}

let client: LambdaClient | undefined;
let configured: ((event: SQSEvent) => Promise<SQSBatchResponse>) | undefined;

export const handler = (event: SQSEvent): Promise<SQSBatchResponse> => {
  configured ??= createDispatchHandler({
    ingestFunctionArn: process.env.INGEST_FUNCTION_ARN ?? '',
    segmentFunctionArn: process.env.SEGMENT_FUNCTION_ARN,
    invoke: (input) => {
      client ??= new LambdaClient({});
      return client.send(new InvokeCommand(input));
    },
  });
  return configured(event);
};
