// M6 "Done when" checks that need the server, made the way the recorder makes them (PRD section 15):
//
//   * a 2-hour recording with one period of airplane mode becomes a complete chaptered transcript
//     with the typed notes in place: 120 one-minute segments, sent as the phone sends them, with
//     minutes 40 to 59 held back and then caught up in order;
//   * a recording that was cut off after three segments is saved up to 3:00, and where two
//     segments overlap nothing is said twice and nothing is lost;
//   * "Transcribe again" rewrites the text while the audio is kept; after seven days the sweeper
//     deletes the audio and the transcript stays;
//   * nobody else can read the segments, the notes or the audio, and the share card's token
//     cannot use the recording actions.
//
//   node scripts/acceptance-m6.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m6.mjs             the hosted project and the real models
//   ... --quick                                a 12-minute recording instead of the 2-hour one
//   ... --no-sweep                             skip the sweeper (hosted: it waits for the daily
//                                              function, which someone has to start by hand)
//
// The audio is made here with the Mac's own voice (`say`, `afconvert`): each minute says its
// number, so the transcript can be checked for every minute, once. A spoken minute is a few
// seconds long; its place in the recording is what the phone says it is.
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), uses the
// real transcription and writing models (about 25 minutes of audio) and removes everything it
// made. Nothing it reads is printed. What only a phone can show (the microphone, the lock
// screen, a call) is in the screen tests, the hand walkthrough and the iPhone checklist.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { audioPath, BUCKET_AUDIO, SEGMENT_MIME } from '../supabase/functions/_shared/shared/recording.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const quick = process.argv.includes('--quick');
const sweeps = !process.argv.includes('--no-sweep');
const MINUTES = quick ? 12 : 120;
/** The stretch without a connection: these minutes wait on the phone and are sent late, in order. */
const OFFLINE = quick ? [4, 6] : [40, 60];
const READY_BUDGET_MS = local ? 120_000 : 25 * 60_000;
const SWEEP_BUDGET_MS = 6 * 60_000;

function envFile(name) {
  const path = root + name;
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].replace(/^['"]|['"]$/g, '')]),
  );
}

let url, key, email, password, other;
if (local) {
  ({ url, publishableKey: key } = localStack());
  assertLocal(url);
  const { users } = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8'));
  ({ email, password } = users.find((user) => user.key === 'owner'));
  other = users.find((user) => user.key === 'friend');
} else {
  const app = envFile('.env.local');
  const account = envFile('.acceptance-account.local');
  url = app.EXPO_PUBLIC_SUPABASE_URL;
  key = app.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  email = account.SCRIBE_TEST_EMAIL;
  password = account.SCRIBE_TEST_PASSWORD;
  if (!url || !key) throw new Error('.env.local needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (!email || !password) throw new Error('.acceptance-account.local needs SCRIBE_TEST_EMAIL and SCRIBE_TEST_PASSWORD');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);

// ------------------------------------------------------------------ the audio
const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** 107 as "one hundred seven": how a transcript may write a number that was said. */
function words(n) {
  if (n < 20) return SMALL[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${SMALL[n % 10]}` : ''}`;
  return `${SMALL[Math.floor(n / 100)]} hundred${n % 100 ? ` ${words(n % 100)}` : ''}`;
}
const TOPICS = [
  'the two curves and where they cross',
  'why a nature reserve behaves like an island',
  'one large reserve against several small ones',
  'edges, and why the shape of a reserve matters',
  'corridors between patches of forest',
  'what will be on the final exam',
];
const topicOf = (minute) => TOPICS[Math.min(TOPICS.length - 1, Math.floor(((minute - 1) / MINUTES) * TOPICS.length))];

const work = mkdtempSync(`${tmpdir()}/scribe-m6-`);
const speaks = spawnSync('which', ['say']).status === 0 && spawnSync('which', ['afconvert']).status === 0;
if (!speaks && !local) throw new Error('The hosted run makes its audio with `say` and `afconvert`, which this machine does not have.');
const FIXTURE = readFileSync(root + 'fixtures/m6/segment.m4a');

/** Spoken words as a small AAC file. Locally the stand-in model reads no audio, so one stored clip does. */
function speak(name, text) {
  if (local || !speaks) return FIXTURE;
  execFileSync('say', ['-v', 'Samantha', '-r', '185', '-o', `${work}/${name}.aiff`, text]);
  execFileSync('afconvert', [`${work}/${name}.aiff`, `${work}/${name}.m4a`, '-f', 'm4af', '-d', 'aac', '-c', '1', '-b', '24000']);
  return readFileSync(`${work}/${name}.m4a`);
}
const minuteAudio = (minute) => speak(`minute-${minute}`, `Marker ${minute}. This is minute ${minute} of the lecture. We are talking about ${topicOf(minute)}.`);

/**
 * A count from 1 to 45 cut into three files that overlap, as the recorder cuts them: the second
 * starts before the first ends. Returned with the seconds each one covers.
 */
function countClips() {
  if (local || !speaks) return [0, 1, 2].map((ord) => ({ bytes: FIXTURE, t_start: ord * 60, t_end: ord * 60 + 60, overlap: 0 }));
  const text = Array.from({ length: 45 }, (_, index) => `${index + 1}.`).join(' [[slnc 350]] ');
  execFileSync('say', ['-v', 'Samantha', '-r', '160', '-o', `${work}/count.aiff`, text]);
  execFileSync('afconvert', [`${work}/count.aiff`, `${work}/count.wav`, '-f', 'WAVE', '-d', 'LEI16@22050', '-c', '1']);
  const wav = readFileSync(`${work}/count.wav`);
  const dataAt = wav.indexOf(Buffer.from('data')) + 8;
  const rate = wav.readUInt32LE(24);
  const total = (wav.length - dataAt) / 2 / rate;
  const third = total / 3;
  const OVERLAP = 1.5;
  return [0, 1, 2].map((ord) => {
    const from = Math.max(0, ord * third - (ord ? OVERLAP : 0));
    const to = Math.min(total, (ord + 1) * third);
    const samples = wav.subarray(dataAt + Math.floor(from * rate) * 2, dataAt + Math.floor(to * rate) * 2);
    const header = Buffer.from(wav.subarray(0, dataAt));
    header.writeUInt32LE(36 + samples.length, 4);
    header.writeUInt32LE(samples.length, dataAt - 4);
    writeFileSync(`${work}/count-${ord}.wav`, Buffer.concat([header, samples]));
    execFileSync('afconvert', [`${work}/count-${ord}.wav`, `${work}/count-${ord}.m4a`, '-f', 'm4af', '-d', 'aac', '-c', '1', '-b', '32000']);
    return { bytes: readFileSync(`${work}/count-${ord}.m4a`), t_start: Number(from.toFixed(3)), t_end: Number(to.toFixed(3)), overlap: ord ? OVERLAP : 0 };
  });
}

// ------------------------------------------------------------------ sessions
async function signIn(who) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: who.email, password: who.password }),
  });
  if (!response.ok) throw new Error(`sign-in failed with ${response.status}`);
  const session = await response.json();
  return { userId: session.user.id, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
const me = await signIn({ email, password });
const stranger = other ? await signIn(other) : null;
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const regionHeader = region ? { 'x-region': region } : {};

async function call(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
const rest = async (path, init = {}) => {
  const answer = await call(me, path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
};
async function capture(headers, body) {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...regionHeader, ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
/** A call the phone would send again: a dropped connection or a busy server is not the answer. */
async function sent(body, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await capture(me.headers, body).catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500 && answer.status !== 429) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
async function upload(who, path, bytes) {
  const response = await fetch(`${url}/storage/v1/object/${BUCKET_AUDIO}/${path}`, { method: 'POST', headers: { ...who.headers, 'Content-Type': SEGMENT_MIME, 'x-upsert': 'true' }, body: bytes });
  return response.status;
}
const download = async (who, path) => (await fetch(`${url}/storage/v1/object/${BUCKET_AUDIO}/${path}`, { headers: who.headers })).status;

const ITEM = 'id,type,status,error,view,view_data,title,dek,raw_text,duration_seconds,recovered_seconds,rewriting,audio_delete_after,audio_deleted_at,item_areas(area_id)';
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
async function settled(id, budget = READY_BUDGET_MS) {
  const started = Date.now();
  for (;;) {
    const row = await itemRow(id);
    if (row && (row.status === 'ready' || row.status === 'failed')) return row;
    if (Date.now() - started > budget) return row;
    await sleep(local ? 500 : 5000);
  }
}
const segmentsOf = (id) => rest(`recording_segments?select=ord,status,text,audio_path,t_start_seconds,t_end_seconds,overlap_seconds&item_id=eq.${id}&order=ord`);

/** One segment, as the phone sends it: the file first, then the word that it is there. */
async function sendSegment(id, ord, bytes, times) {
  const stored = await upload(me, audioPath(me.userId, id, ord), bytes);
  if (stored >= 300) return { status: stored, body: {} };
  return sent({ action: 'segment', id, ord, gap: 0, ...times });
}

/** `[m:ss] words` lines of a kept transcript, with their seconds. */
function linesOf(rawText) {
  return [...(rawText ?? '').matchAll(/^\[(?:(\d+):)?(\d+):(\d{2})\] (.*)$/gm)].map((match) => ({ t: Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]), text: match[4] }));
}
/** How often a number is in the text, as digits or as the words for it. */
const timesSaid = (text, pattern) => [...text.matchAll(pattern)].length;
const numberPattern = (n) => `(?:${n}|${words(n).replace(/ /g, '[ -]')}|${words(n).replace(' hundred ', ' hundred and ').replace(/ /g, '[ -]')})`;

const made = { items: [], devices: [] };
const startedAt = Date.now();

try {
  // ---------------------------------------------------------------- 1. cut off after three segments
  console.log(`\n1. A recording that stopped after three segments (${local ? 'local, stand-in model' : 'hosted, real models'})`);
  const short = randomUUID();
  made.items.push(short);
  const clips = countClips();
  const begun = await sent({ action: 'record_start', id: short, captured_at: new Date().toISOString(), timezone, title: 'Acceptance: a count', title_edited: true });
  check(begun.status === 200 && begun.body.status === 'recording', `record_start makes the recording (${begun.status})`);
  const again = await sent({ action: 'record_start', id: short, captured_at: new Date().toISOString(), timezone, title: 'Acceptance: a count', title_edited: true });
  check(again.status === 200, `sent twice, it is still one recording (${again.status})`);

  const missing = await sent({ action: 'segment', id: short, ord: 0, t_start: 0, t_end: 60, overlap: 0, gap: 0 }, 1);
  check(missing.status === 409 && missing.body.error === 'audio_missing', `a segment whose file is not there is refused (${missing.status} ${missing.body.error ?? ''})`);

  for (const [ord, clip] of clips.entries()) {
    const answer = await sendSegment(short, ord, clip.bytes, { t_start: clip.t_start, t_end: clip.t_end, overlap: clip.overlap });
    check(answer.status === 200, `segment ${ord + 1} is taken (${answer.status})`);
  }
  const noteAt = Math.round(clips[1].t_start + 2);
  const typed = await call(me, 'recording_notes', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: randomUUID(), item_id: short, t_seconds: noteAt, text: 'Acceptance: typed in the second minute' }) });
  check(typed.ok, `a typed note is kept with its time (${typed.status})`);

  // The app was killed here. At its next launch it says how far the audio got.
  const length = Math.round(clips[2].t_end);
  const stopped = await sent({ action: 'record_stop', id: short, duration_seconds: length, title: 'Acceptance: a count', title_edited: true, recovered: true });
  check(stopped.status === 200, `record_stop after the kill is taken (${stopped.status})`);
  const late = await sendSegment(short, 3, clips[0].bytes, { t_start: length, t_end: length + 10, overlap: 0 });
  check(late.status === 409 && late.body.error === 'closed', `a segment after Stop is refused (${late.status} ${late.body.error ?? ''})`);

  const count = await settled(short);
  check(count?.status === 'ready', `the recording is read (${count?.status ?? 'missing'}${count?.error ? `: ${count.error}` : ''})`);
  check(count?.recovered_seconds === length, `it says how far it was recovered: ${count?.recovered_seconds} of ${length} seconds`);
  check(count?.view === 'transcript' && Array.isArray(count?.view_data?.chapters), `it opens as a transcript (${count?.view})`);
  check(Boolean(count?.audio_delete_after) && Math.abs(Date.parse(count.audio_delete_after) - Date.now() - 7 * 86_400_000) < 3_600_000, 'its audio is kept for seven days');
  const countLines = linesOf(count?.raw_text);
  check(countLines.length >= 3, `the transcript has timed lines (${countLines.length})`);
  if (local) {
    const text = count?.raw_text ?? '';
    check([1, 2, 3].every((part) => timesSaid(text, new RegExp(`Part ${part}\\.`, 'g')) === 1), 'each of the three segments is in the transcript once');
  } else {
    // Every number of the count, once: nothing lost at a cut and nothing said twice.
    const said = (count?.raw_text ?? '').replace(/^\[[\d:]+\] /gm, ' ');
    const found = [...said.matchAll(/\b(\d{1,2})\b/g)].map((match) => Number(match[1]));
    const lost = Array.from({ length: 45 }, (_, index) => index + 1).filter((n) => !found.includes(n) && timesSaid(said.toLowerCase(), new RegExp(`\\b${words(n).replace(/ /g, '[ -]')}\\b`, 'g')) === 0);
    const twice = [...new Set(found.filter((n, index) => found.indexOf(n) !== index))];
    check(lost.length === 0, `no number of the count is lost at a cut (${lost.length === 0 ? 'all 45 are there' : `missing ${lost.join(', ')}`})`);
    check(twice.length === 0, `no number is said twice where the segments overlap (${twice.length === 0 ? 'none' : `twice: ${twice.join(', ')}`})`);
  }
  const [kept] = await rest(`recording_notes?select=t_seconds,text&item_id=eq.${short}`);
  check(Number(kept?.t_seconds) === noteAt, `the note is still at ${noteAt} seconds`);

  // ---------------------------------------------------------------- 2. who can read it
  console.log('\n2. Who can read a recording');
  if (stranger) {
    const theirView = await call(stranger, `recording_segments?select=ord&item_id=eq.${short}`);
    check(theirView.ok && theirView.body.length === 0, `another person sees none of the segments (${theirView.body?.length})`);
    const theirNotes = await call(stranger, `recording_notes?select=id&item_id=eq.${short}`);
    check(theirNotes.ok && theirNotes.body.length === 0, `nor the notes (${theirNotes.body?.length})`);
    const theirAudio = await download(stranger, audioPath(me.userId, short, 0));
    check(theirAudio >= 400, `nor the audio (${theirAudio})`);
    const planted = await upload(stranger, audioPath(me.userId, short, 9), FIXTURE);
    check(planted >= 400, `and cannot put a file in this person’s folder (${planted})`);
    const theirStop = await capture(stranger.headers, { action: 'retranscribe', id: short });
    check(theirStop.status === 404, `"Transcribe again" on someone else’s recording finds nothing (${theirStop.status})`);
  } else {
    note('the hosted project has one test account: what a second person can reach is checked locally and in the database tests');
  }
  const mine = await download(me, audioPath(me.userId, short, 0));
  check(mine === 200, `the owner can play the audio (${mine})`);
  const forged = await call(me, 'recording_segments', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ item_id: short, ord: 50, status: 'done', text: 'Not said' }) });
  check(!forged.ok, `the owner cannot write a segment by hand (${forged.status})`);

  // The share card's token saves links and nothing else.
  const token = randomBytes(32).toString('base64url');
  const device = await call(me, 'devices', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(token).digest('hex') }) });
  if (device.body?.[0]?.id) made.devices.push(device.body[0].id);
  const card = { apikey: key, Authorization: `Bearer ${key}`, 'x-capture-token': token };
  for (const body of [
    { action: 'record_start', id: randomUUID(), captured_at: new Date().toISOString(), timezone, title: 'From the card' },
    { action: 'segment', id: short, ord: 7, t_start: 0, t_end: 60, overlap: 0, gap: 0 },
    { action: 'record_stop', id: short, duration_seconds: 10, title: 'From the card', title_edited: false },
    { action: 'retranscribe', id: short },
  ]) {
    const answer = await capture(card, body);
    check(answer.status === 401 || answer.status === 403, `the share card’s token cannot ${body.action} (${answer.status})`);
  }

  // ---------------------------------------------------------------- 3. the long recording
  const hours = MINUTES >= 60 ? `${MINUTES / 60}-hour` : `${MINUTES}-minute`;
  console.log(`\n3. A ${hours} recording with minutes ${OFFLINE[0] + 1} to ${OFFLINE[1]} sent late`);
  if (!local) note(`making ${MINUTES} spoken minutes with this Mac’s voice`);
  const audio = Array.from({ length: MINUTES }, (_, index) => minuteAudio(index + 1));
  const long = randomUUID();
  made.items.push(long);
  const title = `Acceptance: ${hours} lecture`;
  const opened = await sent({ action: 'record_start', id: long, captured_at: new Date().toISOString(), timezone, title, title_edited: true });
  check(opened.status === 200, `record_start (${opened.status})`);

  const NOTES = [0.09, 0.34, 0.45, 0.79, 0.98].map((share, index) => ({ id: randomUUID(), item_id: long, t_seconds: Math.round(share * MINUTES * 60), text: `Acceptance note ${index + 1}` }));
  const times = (ord) => ({ t_start: ord * 60, t_end: ord * 60 + 60, overlap: 0 });
  let refused = 0;
  const send = async (ord) => {
    const answer = await sendSegment(long, ord, audio[ord], times(ord));
    if (answer.status !== 200) refused += 1;
  };
  const sendNotes = async (from, to) => {
    const due = NOTES.filter((entry) => entry.t_seconds >= from * 60 && entry.t_seconds < to * 60);
    if (due.length > 0) await rest('recording_notes', { method: 'POST', headers: { Prefer: 'return=minimal,resolution=merge-duplicates' }, body: JSON.stringify(due) });
  };
  // With a connection: each minute goes as it ends.
  for (let ord = 0; ord < OFFLINE[0]; ord++) await send(ord);
  await sendNotes(0, OFFLINE[0]);
  const firstMinute = await rest(`recording_segments?select=status&item_id=eq.${long}&ord=eq.0`);
  check(firstMinute.length === 1, 'the first minutes are with the server while the recording runs');
  // Airplane mode: nothing is sent, the recording goes on. Then everything waiting goes, in order.
  await sleep(local ? 500 : 20_000);
  for (let ord = OFFLINE[0]; ord < MINUTES; ord++) await send(ord);
  await sendNotes(OFFLINE[0], MINUTES + 1);
  check(refused === 0, `all ${MINUTES} segments are taken (${refused} refused)`);

  const picked = await rest(`item_areas?select=area_id&item_id=eq.${long}`);
  note(`an Area picked while it was still recording: ${picked.length > 0 ? 'yes' : 'no (the first minute was not enough to say)'}`);

  const ended = await sent({ action: 'record_stop', id: long, duration_seconds: MINUTES * 60, title, title_edited: true });
  check(ended.status === 200 && ended.body.status === 'queued', `record_stop queues the read (${ended.status} ${ended.body.status ?? ''})`);
  const twiceStopped = await sent({ action: 'record_stop', id: long, duration_seconds: MINUTES * 60, title, title_edited: true });
  check(twiceStopped.status === 200, `Stop sent twice changes nothing (${twiceStopped.status})`);

  const lecture = await settled(long);
  const took = Math.round((Date.now() - startedAt) / 1000);
  check(lecture?.status === 'ready', `the recording is read (${lecture?.status ?? 'missing'}${lecture?.error ? `: ${lecture.error}` : ''})`);
  note(`from the first call to a finished transcript: ${Math.floor(took / 60)} min ${took % 60} s`);
  check(lecture?.duration_seconds === MINUTES * 60, `it is ${MINUTES} minutes long (${lecture?.duration_seconds} s)`);
  check(lecture?.view === 'transcript', `it opens as a transcript (${lecture?.view})`);
  const data = lecture?.view_data ?? {};
  check(Array.isArray(data.summary) && data.summary.length > 0, `with a summary (${data.summary?.length ?? 0} paragraphs)`);
  const chapters = Array.isArray(data.chapters) ? data.chapters : [];
  check(chapters.length >= (quick || local ? 1 : 4), `and chapters (${chapters.length})`);
  check(chapters.every((chapter, index) => index === 0 || chapter.t_start > chapters[index - 1].t_start), 'the chapters are in order');
  if (!local && !quick) check(chapters.some((chapter) => chapter.t_start >= MINUTES * 30), `the chapters reach the second half (last at ${chapters.at(-1)?.t_start} s)`);
  check((lecture?.title ?? '') === title, 'the title the person typed is kept');

  const done = await segmentsOf(long);
  check(done.length === MINUTES && done.every((segment) => segment.status === 'done'), `every segment was transcribed (${done.filter((segment) => segment.status === 'done').length} of ${MINUTES})`);
  const text = lecture?.raw_text ?? '';
  const spoken = linesOf(text);
  check(spoken.length >= MINUTES, `the transcript has a line for every minute at least (${spoken.length})`);
  check(spoken.every((line, index) => index === 0 || line.t >= spoken[index - 1].t), 'its times only go forward');
  check((spoken.at(-1)?.t ?? 0) >= (MINUTES - 1) * 60, `and reach the last minute (${spoken.at(-1)?.t} s)`);
  const body = spoken.map((line) => line.text).join(' ');
  const off = [];
  for (let minute = 1; minute <= MINUTES; minute++) {
    const pattern = local ? new RegExp(`\\bPart ${minute}\\.`, 'g') : new RegExp(`\\bmarker,? ${numberPattern(minute)}\\b(?![ -]?\\d)`, 'gi');
    const said = timesSaid(body, pattern);
    if (said !== 1) off.push(`${minute}×${said}`);
  }
  check(off.length === 0, `every minute is in the transcript once, the late ones too (${off.length === 0 ? `${MINUTES} of ${MINUTES}` : `off: ${off.slice(0, 12).join(', ')}`})`);
  const inPlace = spoken.filter((line) => /marker/i.test(line.text) || /^Part \d+\./.test(line.text));
  const order = inPlace.map((line) => Number((line.text.match(local ? /Part (\d+)\./ : /marker,? (\d+)/i) ?? [])[1])).filter(Number.isFinite);
  check(order.every((minute, index) => index === 0 || minute > order[index - 1]), 'and in the order it was said, whatever order it arrived in');
  const keptNotes = await rest(`recording_notes?select=t_seconds,text&item_id=eq.${long}&order=t_seconds`);
  check(keptNotes.length === NOTES.length && keptNotes.every((entry, index) => Number(entry.t_seconds) === NOTES[index].t_seconds), `the ${NOTES.length} typed notes are in place (${keptNotes.length})`);
  const chunks = await rest(`item_chunks?select=id&item_id=eq.${long}&limit=1`);
  check(chunks.length === 1, 'and it can be found from Ask');

  // ---------------------------------------------------------------- 4. transcribe again
  console.log('\n4. Transcribe again');
  const before = (await itemRow(short))?.raw_text ?? '';
  const retry = await sent({ action: 'retranscribe', id: short });
  check(retry.status === 200 && retry.body.status === 'transcribing', `"Transcribe again" starts (${retry.status})`);
  const second = await sent({ action: 'retranscribe', id: short });
  check(second.status === 200, `a second tap starts nothing new (${second.status})`);
  const started = Date.now();
  let after = await itemRow(short);
  while (after?.rewriting && Date.now() - started < (local ? 60_000 : 8 * 60_000)) {
    await sleep(local ? 500 : 4000);
    after = await itemRow(short);
  }
  check(after?.rewriting === false && after?.status === 'ready', `it finishes and the save stays readable (${after?.status}, rewriting ${after?.rewriting})`);
  check(linesOf(after?.raw_text).length >= 3 && (after?.raw_text ?? '').length > before.length * 0.5, 'the transcript is whole again');

  // ---------------------------------------------------------------- 5. seven days later
  console.log('\n5. Seven days later');
  if (!sweeps) {
    note('skipped (--no-sweep)');
  } else {
    // The owner may shorten how long their own audio is kept; nobody else is affected.
    const past = new Date(Date.now() - 60_000).toISOString();
    await rest(`items?id=eq.${short}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ audio_delete_after: past }) });
    if (local) {
      const ran = spawnSync(process.execPath, [root + 'scripts/worker-local.mjs', '--sweep'], { encoding: 'utf8' });
      note((ran.stdout.trim().split('\n').pop() ?? '').slice(0, 120) || 'the local sweeper printed nothing');
    } else {
      note('waiting for the sweeper function (start scribe-sweeper now; it also runs by itself once a day)');
    }
    const from = Date.now();
    let swept = await itemRow(short);
    while (!swept?.audio_deleted_at && Date.now() - from < (local ? 5000 : SWEEP_BUDGET_MS)) {
      await sleep(local ? 300 : 5000);
      swept = await itemRow(short);
    }
    check(Boolean(swept?.audio_deleted_at), 'the sweeper marks the audio as deleted');
    const gone = await download(me, audioPath(me.userId, short, 0));
    check(gone >= 400, `the files are gone (${gone})`);
    const left = await segmentsOf(short);
    check(left.length === 3 && left.every((segment) => segment.audio_path === null && (local || (segment.text ?? '').length > 0)), 'the segments keep their words and name no file');
    check(swept?.status === 'ready' && linesOf(swept?.raw_text).length >= 3, 'the transcript stays');
    const tooLate = await sent({ action: 'retranscribe', id: short }, 1);
    check(tooLate.status === 409 && tooLate.body.error === 'audio_gone', `"Transcribe again" is refused once the audio is gone (${tooLate.status} ${tooLate.body.error ?? ''})`);
    const other = await itemRow(long);
    check(!other?.audio_deleted_at && (await download(me, audioPath(me.userId, long, 0))) === 200, 'a recording inside its seven days keeps its audio');
  }
  console.log('');
} finally {
  // Leave the account as it was found.
  const quiet = (work_) => work_.catch(() => {});
  for (const id of made.items) {
    await quiet(settled(id, local ? 5000 : 60_000));
    const segments = await segmentsOf(id).catch(() => []);
    const paths = [...new Set([...segments.map((segment) => segment.audio_path).filter(Boolean), ...Array.from({ length: MINUTES + 10 }, (_, ord) => audioPath(me.userId, id, ord))])];
    for (let at = 0; at < paths.length; at += 100) {
      await quiet(fetch(`${url}/storage/v1/object/${BUCKET_AUDIO}`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths.slice(at, at + 100) }) }));
    }
  }
  if (made.items.length > 0) {
    const list = made.items.join(',');
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  }
  if (made.devices.length > 0) await quiet(rest(`devices?id=in.(${made.devices.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M6 acceptance checks.');
