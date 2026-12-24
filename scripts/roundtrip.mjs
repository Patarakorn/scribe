#!/usr/bin/env node
// Remote round-trip check (PRD M0): Supabase -> SQS -> Lambda -> Supabase.
//
//   node scripts/roundtrip.mjs
//
// 1. Calls the deployed pipeline-ping Edge Function with the project's secret key.
// 2. Waits for the job_log row it created to be marked "done" by the ingest Lambda (30 s limit).
// 3. Checks that the dead-letter queue is empty.
//
// It needs the Supabase CLI (logged in, with access to the project) and the AWS CLI (logged in).
// The secret key is read from the Supabase CLI at run time, kept in memory and never printed.
// Exit code 0 when all three steps pass, 1 otherwise.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const REGION = 'us-east-2';
const DLQ_NAME = 'scribe-jobs-dlq';
const TIMEOUT_MS = 30_000;
const POLL_MS = 1_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const step = (ok, text) => console.log(`${ok ? 'ok  ' : 'FAIL'}  ${text}`);

let secretKey = '';
/** Anything that came back from a server is scrubbed before it is printed. */
const scrub = (text) => (secretKey ? String(text).split(secretKey).join('[secret key]') : String(text)).slice(0, 300);

/** New keys (sb_secret_...) go on apikey only; the legacy service-role JWT also goes on Authorization. */
const keyHeaders = () => (secretKey.startsWith('sb_') ? { apikey: secretKey } : { apikey: secretKey, Authorization: `Bearer ${secretKey}` });

async function readSecretKey() {
  let stdout;
  try {
    ({ stdout } = await run('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json'], {
      maxBuffer: 1024 * 1024,
    }));
  } catch (error) {
    throw new Error(`could not list the project's API keys with the Supabase CLI (${error.code ?? 'error'}). Is it installed and logged in?`);
  }
  let keys;
  try {
    keys = JSON.parse(stdout);
  } catch {
    // The parser's own message can quote its input, so it is not passed on.
    throw new Error('the Supabase CLI did not return JSON for the API keys');
  }
  if (!Array.isArray(keys)) throw new Error('the Supabase CLI returned an unexpected API key list');
  const pick =
    keys.find((key) => key.type === 'secret' && key.name === 'default') ??
    keys.find((key) => key.type === 'secret') ??
    keys.find((key) => key.name === 'service_role');
  if (!pick?.api_key || /[·•*]{3,}/.test(pick.api_key)) {
    throw new Error('the Supabase CLI did not return a usable secret key');
  }
  return pick.api_key;
}

async function startPing() {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/pipeline-ping`, {
    method: 'POST',
    headers: { ...keyHeaders(), 'Content-Type': 'application/json' },
    body: '{}',
  });
  const text = await response.text();
  if (response.status !== 202) {
    throw new Error(`pipeline-ping answered ${response.status}: ${scrub(text)}`);
  }
  let jobId;
  try {
    jobId = JSON.parse(text).job_id;
  } catch {
    throw new Error('pipeline-ping did not return JSON');
  }
  if (!/^[0-9a-f-]{36}$/i.test(jobId ?? '')) throw new Error('pipeline-ping did not return a job id');
  return jobId;
}

async function readJob(jobId) {
  const url = `${SUPABASE_URL}/rest/v1/job_log?id=eq.${jobId}&select=id,stage,status,error,created_at,finished_at`;
  const response = await fetch(url, { headers: keyHeaders() });
  const text = await response.text();
  if (!response.ok) throw new Error(`reading job_log answered ${response.status}: ${scrub(text)}`);
  return JSON.parse(text)[0];
}

async function waitForDone(jobId, startedAt) {
  let last;
  while (Date.now() - startedAt < TIMEOUT_MS) {
    last = await readJob(jobId);
    if (last?.status === 'done' || last?.status === 'failed') return last;
    await sleep(POLL_MS);
  }
  return last;
}

async function deadLetterCount() {
  const aws = async (args) => (await run('aws', [...args, '--region', REGION, '--output', 'json'])).stdout;
  const { QueueUrl } = JSON.parse(await aws(['sqs', 'get-queue-url', '--queue-name', DLQ_NAME]));
  const { Attributes } = JSON.parse(
    await aws([
      'sqs',
      'get-queue-attributes',
      '--queue-url',
      QueueUrl,
      '--attribute-names',
      'ApproximateNumberOfMessages',
      'ApproximateNumberOfMessagesNotVisible',
    ]),
  );
  return Number(Attributes.ApproximateNumberOfMessages) + Number(Attributes.ApproximateNumberOfMessagesNotVisible);
}

async function main() {
  let passed = true;
  secretKey = await readSecretKey();

  const startedAt = Date.now();
  const jobId = await startPing();
  step(true, `pipeline-ping queued job ${jobId}`);

  const job = await waitForDone(jobId, startedAt);
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  if (job?.status === 'done') {
    step(true, `job_log row marked done by the Lambda after ${seconds} s (finished_at ${job.finished_at})`);
  } else {
    passed = false;
    step(false, `job_log row is "${job?.status ?? 'missing'}" after ${seconds} s${job?.error ? `: ${scrub(job.error)}` : ''}`);
  }

  try {
    const count = await deadLetterCount();
    if (count === 0) step(true, `dead-letter queue ${DLQ_NAME} is empty`);
    else {
      passed = false;
      step(false, `dead-letter queue ${DLQ_NAME} holds ${count} message(s)`);
    }
  } catch (error) {
    passed = false;
    step(false, `could not read the dead-letter queue with the AWS CLI (${error.code ?? 'error'})`);
  }

  console.log(passed ? '\nRound trip passed.' : '\nRound trip FAILED.');
  return passed;
}

main().then(
  (passed) => process.exit(passed ? 0 : 1),
  (error) => {
    step(false, scrub(error.message));
    console.log('\nRound trip FAILED.');
    process.exit(1);
  },
);
