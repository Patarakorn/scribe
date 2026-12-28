// The sweeper function (PRD 3.5, 8.4): a standard Lambda on a daily schedule. See sweeper-core.ts.
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { executionName } from '@scribe/shared/jobs';

import { loadSupabaseConfig } from './config';
import { createRestDb } from './pipeline/rest-db';
import { sweep, type SweepResult } from './sweeper-core';

let client: LambdaClient | undefined;

export const handler = async (): Promise<SweepResult> => {
  const ingestArn = process.env.INGEST_FUNCTION_ARN ?? '';
  const encoder = new TextEncoder();
  const result = await sweep({
    db: createRestDb(await loadSupabaseConfig()),
    now: () => new Date().toISOString(),
    // The same start the dispatcher makes: a named durable execution, so it cannot run twice.
    start: async (job) => {
      client ??= new LambdaClient({});
      await client.send(new InvokeCommand({ FunctionName: ingestArn, InvocationType: 'Event', DurableExecutionName: executionName(job), Payload: encoder.encode(JSON.stringify(job)) }));
    },
  });
  // Counts only.
  console.log('sweep', result);
  return result;
};
