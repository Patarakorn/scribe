#!/usr/bin/env node
// Puts Scribe's secrets where they are needed without showing them to anyone.
//
//   node workers/scripts/wire-secrets.mjs supabase-to-aws [--dry-run]
//     Supabase URL + secret key  ->  Parameter Store (/scribe/supabase-url, /scribe/supabase-service-role-key)
//     so the ingest Lambda can write back to Supabase.
//
//   node workers/scripts/wire-secrets.mjs aws-to-supabase [--dry-run] [--rotate]
//     a new access key of the send-only IAM user + the queue URL  ->  Edge Function secrets
//     (SCRIBE_AWS_ACCESS_KEY_ID, SCRIBE_AWS_SECRET_ACCESS_KEY, SCRIBE_AWS_REGION, SCRIBE_SQS_QUEUE_URL)
//     so the Edge Functions can send to scribe-jobs. Run it after `sam deploy`.
//
//   node workers/scripts/wire-secrets.mjs openai [--dry-run]
//     asks for the OpenAI API key (typing is hidden)  ->  Edge Function secret OPENAI_API_KEY
//     and Parameter Store (/scribe/openai-api-key, SecureString), so `capture` can run triage
//     and the ingest Lambda can read saves. Run it yourself in a terminal: the key is typed
//     once, never shown, never stored in a file inside the repository.
//
//   node workers/scripts/wire-secrets.mjs supadata [--dry-run]
//     asks for the Supadata API key (typing is hidden)  ->  Parameter Store
//     (/scribe/supadata-api-key, SecureString), so the ingest Lambda can read links.
//
// Values are read from one CLI and handed to the other in memory. Nothing secret is printed,
// passed as a command-line argument or written inside the repository. The Supabase CLI only
// takes secrets as arguments or as a file, so that one step uses a file readable by you alone,
// in a private temporary folder, deleted as soon as the CLI returns.
// --dry-run does every read and no write.
import { execFile } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const REGION = 'us-east-2';
const STACK = 'scribe-workers';
const URL_PARAMETER = '/scribe/supabase-url';
const KEY_PARAMETER = '/scribe/supabase-service-role-key';
const OPENAI_PARAMETER = '/scribe/openai-api-key';
const SUPADATA_PARAMETER = '/scribe/supadata-api-key';

const [command, ...flags] = process.argv.slice(2);
const dryRun = flags.includes('--dry-run');
const rotate = flags.includes('--rotate');
const say = (text) => console.log(text);

/** Runs a CLI and returns its JSON output. Errors carry the tool and exit code only, never output. */
async function json(tool, args) {
  let stdout;
  try {
    ({ stdout } = await run(tool, args, { maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`${tool} ${args.slice(0, 2).join(' ')} failed (${error.code ?? 'error'})`);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`${tool} ${args.slice(0, 2).join(' ')} did not return JSON`);
  }
}

async function supabaseToAws() {
  const keys = await json('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json']);
  const secret = Array.isArray(keys) ? keys.find((key) => key.type === 'secret' && key.name === 'default')?.api_key : undefined;
  if (!secret || !secret.startsWith('sb_secret_') || /[·•*]{3,}/.test(secret)) {
    throw new Error('the Supabase CLI did not return the project\'s default secret key');
  }
  const parameters = [
    { Name: URL_PARAMETER, Type: 'String', Value: `https://${PROJECT_REF}.supabase.co`, Description: 'Scribe Supabase project URL' },
    { Name: KEY_PARAMETER, Type: 'SecureString', Value: secret, Description: 'Scribe Supabase secret key (bypasses RLS)' },
  ];
  if (dryRun) {
    for (const parameter of parameters) say(`dry run: would write ${parameter.Name} (${parameter.Type}, ${parameter.Value.length} characters)`);
    return;
  }
  const { PutParameterCommand, SSMClient } = await import('@aws-sdk/client-ssm');
  const ssm = new SSMClient({ region: REGION });
  for (const parameter of parameters) {
    const { Version } = await ssm.send(new PutParameterCommand({ ...parameter, Overwrite: true }));
    say(`wrote ${parameter.Name} (${parameter.Type}), version ${Version}`);
  }
}

async function awsToSupabase() {
  const aws = (args) => json('aws', [...args, '--region', REGION, '--output', 'json']);
  const stacks = await aws(['cloudformation', 'describe-stacks', '--stack-name', STACK]);
  const outputs = Object.fromEntries((stacks.Stacks?.[0]?.Outputs ?? []).map((output) => [output.OutputKey, output.OutputValue]));
  const queueUrl = outputs.QueueUrl;
  const userName = outputs.EdgeSenderUserName;
  if (!queueUrl || !userName) throw new Error(`stack ${STACK} has no QueueUrl / EdgeSenderUserName outputs. Has it been deployed?`);

  const existing = (await aws(['iam', 'list-access-keys', '--user-name', userName])).AccessKeyMetadata ?? [];
  if (existing.length > 0 && !rotate) {
    throw new Error(
      `${userName} already has ${existing.length} access key(s): ${existing.map((key) => key.AccessKeyId).join(', ')}. ` +
        'Pass --rotate to create a new one, then delete the old one yourself.',
    );
  }
  if (existing.length >= 2) throw new Error(`${userName} already has two access keys, the IAM limit. Delete one first.`);

  if (dryRun) {
    say(`dry run: would create an access key for ${userName} and set four Edge Function secrets (queue ${queueUrl})`);
    return;
  }

  const created = (await aws(['iam', 'create-access-key', '--user-name', userName])).AccessKey;
  const folder = await mkdtemp(join(tmpdir(), 'scribe-secrets-'));
  const file = join(folder, 'edge.env');
  try {
    await chmod(folder, 0o700);
    await writeFile(
      file,
      [
        `SCRIBE_AWS_ACCESS_KEY_ID='${created.AccessKeyId}'`,
        `SCRIBE_AWS_SECRET_ACCESS_KEY='${created.SecretAccessKey}'`,
        `SCRIBE_AWS_REGION='${REGION}'`,
        `SCRIBE_SQS_QUEUE_URL='${queueUrl}'`,
        '',
      ].join('\n'),
      { mode: 0o600 },
    );
    try {
      // Output is discarded, not relayed: whatever the CLI prints stays off the screen.
      await run('supabase', ['secrets', 'set', `--remote=${PROJECT_REF}`, '--env-file', file, '--yes']);
    } catch (error) {
      throw new Error(
        `supabase secrets set failed (${error.code ?? 'error'}). The new access key ${created.AccessKeyId} is unused: ` +
          `delete it with "aws iam delete-access-key --user-name ${userName} --access-key-id ${created.AccessKeyId}".`,
      );
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  say(`created access key ${created.AccessKeyId} for ${userName}`);
  say('set Edge Function secrets: SCRIBE_AWS_ACCESS_KEY_ID, SCRIBE_AWS_SECRET_ACCESS_KEY, SCRIBE_AWS_REGION, SCRIBE_SQS_QUEUE_URL');
  for (const key of existing) {
    say(`old key still active: ${key.AccessKeyId} (delete with "aws iam delete-access-key --user-name ${userName} --access-key-id ${key.AccessKeyId}")`);
  }
}

/** Reads one line from the terminal without echoing it. */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('run this in a terminal: the key is typed in, not piped or passed as an argument'));
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const done = (error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value.trim());
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n' || char === '\u0004') return done();
        if (char === '\u0003') return done(new Error('cancelled'));
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function openai() {
  const key = await askHidden('Paste the OpenAI API key and press Return (nothing is shown): ');
  if (!/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error('that does not look like an OpenAI API key (it should start with sk-)');
  if (dryRun) {
    say(`dry run: would set the Edge Function secret OPENAI_API_KEY and write ${OPENAI_PARAMETER} (SecureString, ${key.length} characters)`);
    return;
  }

  const { PutParameterCommand, SSMClient } = await import('@aws-sdk/client-ssm');
  const ssm = new SSMClient({ region: REGION });
  const { Version } = await ssm.send(
    new PutParameterCommand({ Name: OPENAI_PARAMETER, Type: 'SecureString', Value: key, Overwrite: true, Description: 'Scribe OpenAI API key (ingest pipeline)' }),
  );
  say(`wrote ${OPENAI_PARAMETER} (SecureString), version ${Version}`);

  const folder = await mkdtemp(join(tmpdir(), 'scribe-secrets-'));
  const file = join(folder, 'edge.env');
  try {
    await chmod(folder, 0o700);
    await writeFile(file, `OPENAI_API_KEY='${key}'\n`, { mode: 0o600 });
    try {
      // Output is discarded, not relayed: whatever the CLI prints stays off the screen.
      await run('supabase', ['secrets', 'set', `--remote=${PROJECT_REF}`, '--env-file', file, '--yes']);
    } catch (error) {
      throw new Error(`supabase secrets set failed (${error.code ?? 'error'}). Parameter Store was updated; run this command again to set the Edge Function secret.`);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  say('set Edge Function secret: OPENAI_API_KEY');
}

// Only the workers read links, so this key lives in Parameter Store alone: no Edge Function sees it.
async function supadata() {
  const key = await askHidden('Paste the Supadata API key and press Return (nothing is shown): ');
  if (!/^[A-Za-z0-9_.-]{20,200}$/.test(key)) throw new Error('that does not look like a Supadata API key (20 or more letters, digits, dashes or underscores, no spaces)');
  if (dryRun) {
    say(`dry run: would write ${SUPADATA_PARAMETER} (SecureString, ${key.length} characters)`);
    return;
  }
  const { PutParameterCommand, SSMClient } = await import('@aws-sdk/client-ssm');
  const ssm = new SSMClient({ region: REGION });
  const { Version } = await ssm.send(
    new PutParameterCommand({ Name: SUPADATA_PARAMETER, Type: 'SecureString', Value: key, Overwrite: true, Description: 'Scribe Supadata API key (link reader in the ingest pipeline)' }),
  );
  say(`wrote ${SUPADATA_PARAMETER} (SecureString), version ${Version}`);
}

const commands = { 'supabase-to-aws': supabaseToAws, 'aws-to-supabase': awsToSupabase, openai, supadata };
if (!commands[command]) {
  console.error('usage: node workers/scripts/wire-secrets.mjs <supabase-to-aws | aws-to-supabase | openai | supadata> [--dry-run] [--rotate]');
  process.exit(2);
}
commands[command]().catch((error) => {
  console.error(`FAILED: ${error.message}`);
  process.exit(1);
});
