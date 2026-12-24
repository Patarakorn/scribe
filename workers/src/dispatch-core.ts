// SQS batch -> one named durable execution per message. Pure: the Lambda client is injected.
import { executionName, parseJobMessage, type JobMessage } from '@scribe/shared/jobs';

export type QueueRecord = { messageId: string; body: string };
export type StartExecution = (name: string, message: JobMessage) => Promise<void>;
export type BatchResponse = { batchItemFailures: { itemIdentifier: string }[] };

/**
 * Failed messages are reported individually so SQS redelivers only those; after three receives
 * they land in the dead-letter queue. An execution that already exists is a success: the name is
 * derived from the job, so a redelivery cannot start a second run.
 */
export async function dispatchRecords(records: QueueRecord[], start: StartExecution): Promise<BatchResponse> {
  const batchItemFailures: BatchResponse['batchItemFailures'] = [];
  for (const record of records) {
    const parsed = parseJobMessage(record.body);
    if (!parsed.ok) {
      console.error('dropping malformed job', { messageId: record.messageId, error: parsed.error });
      batchItemFailures.push({ itemIdentifier: record.messageId });
      continue;
    }
    try {
      await start(executionName(parsed.message), parsed.message);
    } catch (error) {
      if ((error as { name?: string }).name === 'DurableExecutionAlreadyStartedException') continue;
      console.error('could not start execution', { messageId: record.messageId, error });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
