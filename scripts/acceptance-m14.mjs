// M14 "Mixed-source saves", checked against a server the way the app uses it:
//
//   * a capture that says which save it joins (`joins`) is that save's from the start: never in
//     an Area's list by itself, and no reminder is suggested from it;
//   * a PDF, a note and a voice note added to a photo make one save with a page for each of the
//     four, written from all of them; asking twice adds once; a page taken out again is a save
//     of its own, and a save left with one page is undone whole;
//   * something added to a recording leaves it a recording: its transcript and its type are as
//     they were, what was added is listed on it with the second it belongs at, its write-up and
//     what Ask searches say what the additions hold, and the additions are found through it;
//   * a recording that is added to before it has been read (the recorder attaches while it runs)
//     takes it in when it is read;
//   * words the person edited are kept: an edited save that is added to gives them to the new
//     save, and an edited save that already has pages keeps its text and gains the page;
//   * nobody else can add to, or take from, a save that is not theirs;
//   * a lecture recorded with its slides attached says which slide was up when: in slide order,
//     every time the start of a line that was said. The answer is kept when the recording is
//     written again for another reason, and still fits after "Transcribe again". Against the
//     stand-in, whose lecture the fixture deck was written for, the slides and times are exactly
//     the expected ones; against the real models only the shape is checked, because the stored
//     clip is not a lecture on these slides (that check is Perce's, in docs/verify/m14.md).
//
//   * nothing stays hidden or locked with no way out (after M14's first review): what is left out
//     of an add is given back and the answer says so; two adds to one save at the same moment
//     both land; a save deleted while it was being written and brought back (Undo) is not left
//     "being written"; what was attached to a recording that is removed by itself is given back;
//     and, on the local stack, the daily sweeper shows again what is hidden behind nothing, and
//     leaves a real page of a save alone. Two parts of this run on the local stack only: the one
//     that needs a save that cannot be read (only the stand-in fails on purpose), and the sweeper
//     (one pass of scripts/worker-local.mjs --sweep, after the rows are made to look an hour old
//     with the local stack's own server key; the pass sweeps everything on that stack, as
//     acceptance-m6's does).
//
//   node scripts/acceptance-m14.mjs --local     the local stack and the stand-in model
//   node scripts/acceptance-m14.mjs             the hosted project and the real models
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), uses the
// real models (several minutes) and removes everything it made. Nothing it reads is printed.
// What a model decides is checked three times: run it three times in a row. The stored clip in
// fixtures/m6 is the audio either way: what is checked about a recording here is its shape, not
// its words.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { FAKE_TABLE_SLIDES } from '../supabase/functions/_shared/shared/fake-deck.ts';
import { MAX_GUIDE_PAGES } from '../supabase/functions/_shared/shared/mixed.ts';
import { audioPath, BUCKET_AUDIO, SEGMENT_MIME } from '../supabase/functions/_shared/shared/recording.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_MS = local ? 90_000 : 8 * 60_000;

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

let url, key, email, password, other, secret;
if (local) {
  // The server key is used on the local stack only, and only to make a row look an hour old for the sweeper.
  ({ url, publishableKey: key, secretKey: secret } = localStack());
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
const quietly = { Prefer: 'return=minimal' };
/** A call the phone would send again: a dropped connection or a busy server is not the answer. */
async function capture(body, who = me, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: { ...who.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => ({})) }))
      .catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500 && answer.status !== 429) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
/** The phone asks again while the save is being written (`busy`): so does this. */
async function patiently(body, budget = READY_MS) {
  const started = Date.now();
  for (;;) {
    const answer = await capture(body);
    if (!(answer.status === 409 && answer.body.error === 'busy') || Date.now() - started > budget) return answer;
    await sleep(local ? 400 : 4000);
  }
}
async function upload(bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...me.headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
}

async function until(read, done, budget = READY_MS) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 300 : 4000);
  }
}
const ITEM = 'id,type,status,error,view,view_data,title,dek,article,raw_text,context_note,rewriting,hidden_in_areas,text_edited,deleted_at';
const itemRow = async (id) => (await rest(`items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (id) => until(() => itemRow(id), (row) => row?.status === 'ready' || row?.status === 'failed');
const rewritten = (id) => until(() => itemRow(id), (row) => row?.rewriting === false && row?.status === 'ready');
const areasOf = async (id) => (await rest(`item_areas?select=area_id&item_id=eq.${id}`)).map((row) => row.area_id).sort();
const suggestedFor = (id) => rest(`reminders?select=id,title&source_item_id=eq.${id}&status=eq.suggested&deleted_at=is.null`);
/** What a save is made of: the rows that list its pages, oldest first. */
const pagesOf = (id) => rest(`item_relations?select=child_item_id,t_seconds,kind,status,in_guide,created_at&parent_item_id=eq.${id}&kind=eq.combined&in_guide=is.true&order=created_at.asc`);
const chunksOf = (id) => rest(`item_chunks?select=ord,content&item_id=eq.${id}&order=ord`);
const blocksOf = (item) => (Array.isArray(item?.article?.blocks) ? item.article.blocks : []);
const pageIds = (item) => (item?.article?.pages ?? []).map((page) => page.item_id);
const same = (a, b) => a.length === b.length && [...a].sort().every((value, index) => value === [...b].sort()[index]);

/**
 * What Ask's search finds for these words among these saves: the function the chat calls
 * (`hybrid_search`), asked by its words alone so that no model takes part in the answer.
 */
async function search(who, text, itemIds) {
  const answer = await call(who, 'rpc/hybrid_search', { method: 'POST', body: JSON.stringify({ query_text: text, query_embedding: null, item_ids: itemIds, match_count: 20 }) });
  return { status: answer.status, items: answer.ok ? answer.body.map((row) => row.item_id) : [] };
}

// ------------------------------------------------------------------ what the phone sends
const made = { items: [], recordings: [], decks: [] };
const work = mkdtempSync(`${tmpdir()}/scribe-m14-`);
const now = () => new Date().toISOString();

/** A JPEG no longer than `edge` on its long side: `sips` on a Mac, Pillow anywhere else. */
function jpeg(source, target, quality, edge) {
  if (process.platform === 'darwin') {
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality), ...(edge ? ['-Z', String(edge)] : []), source, '--out', target], { stdio: 'ignore' });
  } else {
    const script = 'import sys\nfrom PIL import Image\nimage = Image.open(sys.argv[1]).convert("RGB")\nedge = int(sys.argv[4])\nif edge: image.thumbnail((edge, edge))\nimage.save(sys.argv[2], "JPEG", quality=int(sys.argv[3]))';
    execFileSync('python3', ['-c', script, source, target, String(quality), String(edge ?? 0)], { stdio: 'ignore' });
  }
  return readFileSync(target);
}
/** The pictures. The stand-in model tells them apart by their size, read from the PNG itself. */
const picture = (path) => {
  const bytes = readFileSync(root + path);
  return { path: root + path, name: path.split('/').pop(), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};
const POSTER = picture('fixtures/m1/batch-1-trivia.png');
const LIST = picture('fixtures/m1/groceries.png');
const HANDOUT = 'fixtures/m7/class-notes-week-9.pdf';
const SLIDES = 'fixtures/m14/table-of-answers-slides.pdf';
const CLIP = readFileSync(root + 'fixtures/m6/segment.m4a');
const prepared = new Map();
function files(shot) {
  if (!prepared.has(shot.path)) {
    const out = (suffix) => `${work}/${shot.name}-${suffix}.jpg`;
    prepared.set(shot.path, { original: jpeg(shot.path, out('original'), 80), thumb: jpeg(shot.path, out('thumb'), 80, 256), triage: jpeg(shot.path, out('triage'), 60, 640).toString('base64') });
  }
  return prepared.get(shot.path);
}

/** Everything a capture answers with, and the id it was given. */
const kept = (id, answer) => ({ id, status: answer.status, ok: answer.status === 200, answer: answer.body });

/** A screenshot, as the app sends it. `joins`: the save it is added to. `text`: what was written about it. */
async function saveShot(shot, { joins, text } = {}) {
  const file = files(shot);
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: now(),
      timezone,
      type: 'screenshot',
      original: { name: shot.name.replace(/\.png$/, '.jpg'), mime: 'image/jpeg', bytes: file.original.length, width: shot.width, height: shot.height },
      triage_image: file.triage,
      ...(text ? { text } : {}),
      ...(joins ? { joins } : {}),
    }),
    upload('originals', `${me.userId}/${id}/original.jpg`, file.original, 'image/jpeg'),
    upload('derived', `${me.userId}/${id}/thumb.jpg`, file.thumb, 'image/jpeg'),
  ]);
  const told = await capture({ action: 'uploaded', id });
  return { ...kept(id, answer), ok: answer.status === 200 && told.status === 200 };
}
async function saveNote(text, { joins } = {}) {
  const id = randomUUID();
  made.items.push(id);
  return kept(id, await capture({ action: 'create', id, captured_at: now(), timezone, type: 'note', text, ...(joins ? { joins } : {}) }));
}
async function savePdf(path, { joins } = {}) {
  const bytes = readFileSync(root + path);
  const id = randomUUID();
  made.items.push(id);
  const [answer] = await Promise.all([
    capture({ action: 'create', id, captured_at: now(), timezone, type: 'document', original: { name: path.split('/').pop(), mime: 'application/pdf', bytes: bytes.length }, ...(joins ? { joins } : {}) }),
    upload('originals', `${me.userId}/${id}/original.pdf`, bytes, 'application/pdf'),
  ]);
  const told = await capture({ action: 'uploaded', id });
  return { ...kept(id, answer), ok: answer.status === 200 && told.status === 200 };
}
/** A recording, as the recorder sends it. `minutes` segments of a minute each; `stop: false` leaves it running. */
async function startRecording(title, { joins } = {}) {
  const id = randomUUID();
  made.items.push(id);
  made.recordings.push(id);
  return kept(id, await capture({ action: 'record_start', id, captured_at: now(), timezone, title, title_edited: true, ...(joins ? { joins } : {}) }));
}
async function finishRecording(id, title, minutes = 1) {
  for (let ord = 0; ord < minutes; ord++) {
    const stored = await fetch(`${url}/storage/v1/object/${BUCKET_AUDIO}/${audioPath(me.userId, id, ord)}`, { method: 'POST', headers: { ...me.headers, 'Content-Type': SEGMENT_MIME, 'x-upsert': 'true' }, body: CLIP });
    if (!stored.ok) return { status: stored.status };
    const told = await capture({ action: 'segment', id, ord, t_start: ord * 60, t_end: ord * 60 + 60, overlap: 0, gap: 0 });
    if (told.status !== 200) return told;
  }
  return capture({ action: 'record_stop', id, duration_seconds: minutes * 60, title, title_edited: true });
}
/** The request the phone keeps until it is answered: these things join that save. */
const addTo = (into, itemIds, extra = {}) => {
  const id = randomUUID();
  made.items.push(id);
  return patiently({ action: 'combine', id, item_ids: itemIds, into, ...extra }).then((answer) => ({ id, status: answer.status, body: answer.body }));
};
const takeOut = (saveId, ids) => patiently({ action: 'relation', op: 'undo', kind: 'combined', item_id: saveId, other_ids: ids });

// Words no save and no model would come up with: only the thing that was added can be what is found.
const ODD = ['okapi', 'gramophone', 'lighthouse'];
const ODD_NOTE = `The ${ODD[0]} ${ODD[1]} ${ODD[2]} sketch from the board belongs with this.`;
const QUESTION = `${ODD[0]} ${ODD[1]} ${ODD[2]}`;
const hasOdd = (text) => ODD.every((word) => String(text ?? '').toLowerCase().includes(word));

const startedAt = Date.now();
try {
  // ---------------------------------------------------------------- 1. a PDF, a note and a voice note added to a photo
  console.log(`\n1. A PDF, a note and a voice note added to a photo (${local ? 'local, stand-in model' : 'hosted, real models'})`);
  const photo = await saveShot(POSTER);
  check(photo.ok, `the photo is saved (${photo.status})`);
  const photoRow = await settled(photo.id);
  check(photoRow?.status === 'ready', `and read (${photoRow?.status}${photoRow?.error ? `: ${photoRow.error}` : ''})`);
  const photoAreas = await areasOf(photo.id);

  const NOTE_TEXT = 'Ask whether the quiz covers chapters four and five.';
  const pdf = await savePdf(HANDOUT, { joins: photo.id });
  const typed = await saveNote(NOTE_TEXT, { joins: photo.id });
  const voice = await startRecording('Acceptance: a voice note', { joins: photo.id });
  check(pdf.ok && typed.ok && voice.ok, `a PDF, a note and a voice note are sent, each saying it joins the photo (${pdf.status}, ${typed.status}, ${voice.status})`);
  const joined = [pdf.id, typed.id, voice.id];
  const early = await Promise.all(joined.map(itemRow));
  check(early.every((row) => row?.hidden_in_areas === true), 'each is hidden from the first moment: none shows as a save of its own');
  check([pdf.answer.reminder, typed.answer.reminder].every((reminder) => reminder == null), 'and no reminder is suggested from any of them');
  const stopped = await finishRecording(voice.id, 'Acceptance: a voice note');
  check(stopped.status === 200, `the voice note is stopped (${stopped.status})`);

  const added = await addTo(photo.id, joined);
  check(added.status === 200 && added.body.combined === 'combining' && added.body.guide_id === added.id, `the photo takes them: one new save is being written (${added.status} ${added.body.combined ?? added.body.error ?? ''})`);
  const guideId = added.id;
  const twice = await capture({ action: 'combine', id: guideId, item_ids: joined, into: photo.id });
  check(twice.status === 200 && twice.body.guide_id === guideId, `asked again, it is the same save (${twice.status})`);
  const guide = await settled(guideId);
  check(guide?.status === 'ready' && guide.type === 'document' && guide.view === 'article', `it is written (${guide?.status}${guide?.error ? `: ${guide.error}` : ''})`);
  check(same(pageIds(guide), [photo.id, ...joined]) && pageIds(guide)[0] === photo.id, `it has a page for each of the four, the photo first (${pageIds(guide).length})`);
  const sources = await Promise.all([photo.id, ...joined].map(itemRow));
  check(sources.every((row) => row?.status === 'ready' && row.hidden_in_areas === true && row.deleted_at === null), 'the four are kept, read, and shown only as its pages');
  check(sources[3]?.type === 'recording' && /\S/.test(sources[3]?.raw_text ?? ''), 'the voice note is still a recording, with its transcript');
  const from = (row) => (row?.raw_text ?? '').replace(/^\[[\d:]+\] /gm, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const guideWords = (guide?.raw_text ?? '').replace(/\[[\d:]+\] /g, '').replace(/\s+/g, ' ');
  check(guideWords.includes(NOTE_TEXT), 'what it was written from has the note’s words');
  check(from(sources[1]).length > 0 && guideWords.includes(from(sources[1])), 'and the PDF’s');
  check(from(sources[3]).length > 0 && guideWords.includes(from(sources[3])), 'and what the voice note says');
  check(same(await areasOf(guideId), photoAreas), 'it is filed where the photo was');
  check((await Promise.all(joined.map(suggestedFor))).every((rows) => rows.length === 0), 'and still nothing was suggested from what was added');

  console.log('\n   Undo: a page is taken out again');
  const out = await takeOut(guideId, [typed.id]);
  check(out.status === 200 && out.body.status === 'undone', `the note is taken out (${out.status} ${out.body.status ?? out.body.error ?? ''})`);
  const again = await takeOut(guideId, [typed.id]);
  check(again.status === 200, `tapped twice, it is taken out once (${again.status})`);
  const without = await rewritten(guideId);
  check(same(pageIds(without), [photo.id, pdf.id, voice.id]), `the save is written again with three pages (${pageIds(without).length})`);
  check(!(without?.raw_text ?? '').includes(NOTE_TEXT), 'and without the note’s words');
  const freed = await itemRow(typed.id);
  check(freed?.hidden_in_areas === false && freed.deleted_at === null, 'the note is a save of its own again');
  check(same(await areasOf(typed.id), photoAreas), 'filed where the save it left is');
  const wrong = await takeOut(guideId, [typed.id, randomUUID()]);
  check(wrong.status === 404, `a page the save does not have cannot be taken out (${wrong.status})`);

  console.log('\n   A save left with one page is no save of pages');
  const rest2 = await takeOut(guideId, [pdf.id, voice.id]);
  check(rest2.status === 200 && rest2.body.status === 'undone', `the last two things added are taken out (${rest2.status})`);
  const gone = await until(() => itemRow(guideId), (row) => row === null || row.deleted_at !== null, 20_000);
  check(gone === null || gone.deleted_at !== null, 'the save made by adding is gone');
  const back = await Promise.all([photo.id, pdf.id, voice.id].map(itemRow));
  check(back.every((row) => row?.hidden_in_areas === false && row.deleted_at === null), 'and the photo, the PDF and the voice note are each a save again');
  check((await pagesOf(guideId)).length === 0, 'with nothing listed as a page any more');

  // ---------------------------------------------------------------- 2. added to a recording
  console.log('\n2. A photo and a note added to a recording');
  const TITLE = 'Acceptance: lecture with attachments';
  const lecture = await startRecording(TITLE);
  const lectureStop = await finishRecording(lecture.id, TITLE, 2);
  check(lecture.ok && lectureStop.status === 200, `a two-minute recording is made (${lecture.status}, ${lectureStop.status})`);
  const heard = await settled(lecture.id);
  check(heard?.status === 'ready' && heard.type === 'recording' && heard.view === 'transcript', `and read (${heard?.status}${heard?.error ? `: ${heard.error}` : ''})`);
  const lectureAreas = await areasOf(lecture.id);

  const board = await saveShot(LIST, { joins: lecture.id, text: ODD_NOTE });
  const aside = await saveNote('Bring the handout to the next session.', { joins: lecture.id });
  check(board.ok && aside.ok, `a photo with a line about it and a note are sent, each joining the recording (${board.status}, ${aside.status})`);
  const attached = await addTo(lecture.id, [board.id, aside.id], { at_seconds: [42, null] });
  check(attached.status === 200 && attached.body.combined === 'added' && attached.body.guide_id === lecture.id, `the recording takes them, and no new save is made (${attached.status} ${attached.body.combined ?? attached.body.error ?? ''})`);
  check((await itemRow(attached.id)) === null, 'the request’s own id names no save');
  const after = await until(() => itemRow(lecture.id), (row) => row?.rewriting === false && (row?.view_data?.attached ?? []).length === 2);
  check(after?.type === 'recording' && after.view === 'transcript' && after.status === 'ready', `it is still a recording, opening as its transcript (${after?.type}, ${after?.view})`);
  check(after?.raw_text === heard?.raw_text, 'its transcript is exactly what it was');
  check((after?.article?.pages ?? []).length === 0, 'and it has not become a save of pages');
  const listed = after?.view_data?.attached ?? [];
  check(listed.length === 2 && listed[0].item_id === board.id && listed[0].t === 42 && listed[1].item_id === aside.id && listed[1].t === null, 'what was added is listed on it: the photo at 0:42, then the note added later');
  check(listed[0]?.note === ODD_NOTE && typeof listed[0]?.path === 'string', 'the photo is listed with its picture and the line written about it');
  const rows = await pagesOf(lecture.id);
  check(rows.length === 2 && Number(rows.find((row) => row.child_item_id === board.id)?.t_seconds) === 42 && rows.find((row) => row.child_item_id === aside.id)?.t_seconds === null, 'the second each belongs at is kept with it');
  const hiddenNow = await Promise.all([board.id, aside.id].map(itemRow));
  check(hiddenNow.every((row) => row?.status === 'ready' && row.hidden_in_areas === true), 'the photo and the note are kept, and shown only through the recording');
  check(same(await areasOf(lecture.id), lectureAreas), 'the recording is where it was filed');
  const chunks = await until(() => chunksOf(lecture.id), (found) => found.some((row) => hasOdd(row.content)));
  check(chunks.some((row) => /Attached at 0:42/.test(row.content) && hasOdd(row.content)), 'what Ask searches has the photo in its place, with the line written about it');
  check(chunks.some((row) => /Added later/.test(row.content)), 'and the note that was added later');
  if (local) check(blocksOf(after).some((block) => /Attached at 0:42/.test(block.text ?? '')) || /Attached at 0:42/.test(JSON.stringify(after?.article ?? {})), 'the write-up was made with what was added in hand');
  const found = await search(me, QUESTION, [lecture.id, board.id, aside.id]);
  check(found.status === 200 && found.items.includes(lecture.id), `a search for words only the photo's line has finds the recording (${found.status}, ${found.items.length} found)`);
  check(!found.items.includes(board.id) && !found.items.includes(aside.id), 'and never the photo or the note by itself');
  if (stranger) check((await search(stranger, QUESTION, [lecture.id])).items.length === 0, 'another account searching the same finds nothing');

  console.log('\n   Undo, and what an Undo may never do');
  const whole = await capture({ action: 'relation', op: 'undo', kind: 'combined', item_id: lecture.id });
  check(whole.status === 409, `an Undo that names no page does not remove the recording (${whole.status} ${whole.body.error ?? ''})`);
  const unpinned = await takeOut(lecture.id, [aside.id]);
  check(unpinned.status === 200, `the note is taken out (${unpinned.status})`);
  const lighter = await until(() => itemRow(lecture.id), (row) => row?.rewriting === false && (row?.view_data?.attached ?? []).length === 1);
  check((lighter?.view_data?.attached ?? []).length === 1 && lighter?.view_data?.attached?.[0]?.item_id === board.id && lighter?.type === 'recording', 'the recording is written again with the photo only');
  check((await itemRow(aside.id))?.hidden_in_areas === false, 'and the note is a save of its own');
  if (stranger) {
    const theirs = await capture({ action: 'combine', id: randomUUID(), item_ids: [randomUUID()], into: lecture.id }, stranger);
    const theirUndo = await capture({ action: 'relation', op: 'undo', kind: 'combined', item_id: lecture.id, other_ids: [board.id] }, stranger);
    check(theirs.status === 404 && theirUndo.status === 404, `another account can neither add to it nor take from it (${theirs.status}, ${theirUndo.status})`);
    const peek = await call(stranger, `item_relations?select=id&parent_item_id=eq.${lecture.id}`);
    check(peek.ok && peek.body.length === 0, 'nor see what it is made of');
  } else {
    note('the hosted project has one test account: what a second person can reach is checked locally and in the database tests');
  }
  const forged = await call(me, `item_relations?parent_item_id=eq.${lecture.id}&child_item_id=eq.${board.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ t_seconds: 5 }) });
  check(!forged.ok || (forged.body ?? []).length === 0, `the phone cannot move an attachment’s second by writing to the table (${forged.status})`);

  // ---------------------------------------------------------------- 3. attached while the recording runs
  console.log('\n3. A photo attached while the recording is still running');
  const LIVE = 'Acceptance: attached while recording';
  const live = await startRecording(LIVE);
  const snap = await saveShot(LIST, { joins: live.id });
  check(live.ok && snap.ok, `the recording has begun, and a photo that joins it is sent (${live.status}, ${snap.status})`);
  const during = await addTo(live.id, [snap.id], { at_seconds: [12] });
  check(during.status === 200 && during.body.combined === 'added', `the recording takes it before it has been read (${during.status} ${during.body.combined ?? during.body.error ?? ''})`);
  const running = await itemRow(live.id);
  check(running?.status === 'recording' && running.rewriting === false, 'it is still recording: nothing is written yet');
  check((await pagesOf(live.id)).length === 1, 'the photo is listed on it, with its second');
  await settled(snap.id);
  const liveStop = await finishRecording(live.id, LIVE, 1);
  check(liveStop.status === 200, `Stop is taken as always (${liveStop.status})`);
  const read = await until(() => itemRow(live.id), (row) => (row?.status === 'ready' && row.rewriting === false && (row.view_data?.attached ?? []).length === 1) || row?.status === 'failed');
  check(read?.status === 'ready' && read.type === 'recording', `the recording is read (${read?.status}${read?.error ? `: ${read.error}` : ''})`);
  check(read?.view_data?.attached?.[0]?.item_id === snap.id && read.view_data.attached[0].t === 12, 'and its first read took the photo in, at 0:12');
  check((await itemRow(snap.id))?.hidden_in_areas === true, 'the photo is shown only through the recording');
  const liveChunks = await until(() => chunksOf(live.id), (found) => found.some((row) => /Attached at 0:12/.test(row.content)));
  check(liveChunks.some((row) => /Attached at 0:12/.test(row.content)), 'and what Ask searches has it in its place');

  // ---------------------------------------------------------------- 4. words the person edited
  console.log('\n4. Words the person edited are kept');
  const EDITED = `The ${ODD[2]} ${ODD[0]} line is mine and stays as I wrote it.`;
  const base = await saveShot(POSTER);
  const baseRow = await settled(base.id);
  const at = blocksOf(baseRow).findIndex((block) => block?.type === 'p' && typeof block.text === 'string');
  const edits = at >= 0 ? { blocks: [{ index: at, text: EDITED, was: blocksOf(baseRow)[at].text }] } : { dek: { text: EDITED, was: baseRow?.dek ?? '' } };
  const edit = await capture({ action: 'edit', id: base.id, edits });
  check(edit.status === 200 && (await itemRow(base.id))?.text_edited === true, `a save’s words are edited (${edit.status})`);
  const extra = await saveNote('Doors open at seven.', { joins: base.id });
  const grown = await addTo(base.id, [extra.id]);
  check(grown.status === 200 && grown.body.combined === 'combining', `a note is added to it (${grown.status} ${grown.body.combined ?? grown.body.error ?? ''})`);
  const grownRow = await settled(grown.id);
  check(grownRow?.status === 'ready' && same(pageIds(grownRow), [base.id, extra.id]), `one save is written from both (${grownRow?.status})`);
  check((grownRow?.raw_text ?? '').includes(EDITED), 'and the edited words are part of what it was written from');

  const MINE = `My own ${ODD[1]} summary of both pages.`;
  const grownAt = blocksOf(grownRow).findIndex((block) => block?.type === 'p' && typeof block.text === 'string');
  const grownEdits = grownAt >= 0 ? { blocks: [{ index: grownAt, text: MINE, was: blocksOf(grownRow)[grownAt].text }] } : { dek: { text: MINE, was: grownRow?.dek ?? '' } };
  const editGuide = await capture({ action: 'edit', id: grown.id, edits: grownEdits });
  check(editGuide.status === 200, `the new save’s words are edited too (${editGuide.status})`);
  const third = await saveNote('Parking is behind the hall.', { joins: grown.id });
  const more = await addTo(grown.id, [third.id]);
  check(more.status === 200 && more.body.combined === 'added' && more.body.guide_id === grown.id, `another note is added to it, in place (${more.status} ${more.body.combined ?? more.body.error ?? ''})`);
  const kept2 = await until(() => itemRow(grown.id), (row) => row?.rewriting === false && pageIds(row).length === 3);
  check(same(pageIds(kept2), [base.id, extra.id, third.id]), `it gains the page (${pageIds(kept2).length})`);
  check(grownAt >= 0 ? blocksOf(kept2)[grownAt]?.text === MINE : kept2?.dek === MINE, 'and its text is still the person’s');
  check(kept2?.text_edited === true && (kept2?.raw_text ?? '').includes('Parking is behind the hall.'), 'while what Ask searches has the new page’s words');

  // ---------------------------------------------------------------- 5. the limits
  console.log('\n5. What cannot be added');
  const fourth = await saveNote('The hall is on the second floor.', { joins: extra.id });
  const inside = await addTo(extra.id, [fourth.id]);
  check(inside.status === 200 && inside.body.combined === 'added' && inside.body.guide_id === grown.id, `something added to a page of a save joins that save, and makes no save inside a save (${inside.status} ${inside.body.combined ?? inside.body.error ?? ''})`);
  const four = await until(() => itemRow(grown.id), (row) => row?.rewriting === false && pageIds(row).length === 4);
  check(pageIds(four).length === 4 && (await pagesOf(extra.id)).length === 0, 'the save has four pages, and its page has none of its own');
  const asSource = await capture({ action: 'combine', id: randomUUID(), item_ids: [grown.id], into: photo.id });
  check(asSource.status === 409 && asSource.body.error === 'guide_as_source', `a save that has pages cannot itself be added to another (${asSource.status} ${asSource.body.error ?? ''})`);
  const recordingAsSource = await capture({ action: 'combine', id: randomUUID(), item_ids: [lecture.id], into: photo.id });
  check(recordingAsSource.status === 409 && recordingAsSource.body.error === 'guide_as_source', `nor can a recording that has things added to it (${recordingAsSource.status} ${recordingAsSource.body.error ?? ''})`);
  const nothing = await capture({ action: 'combine', id: randomUUID(), item_ids: [randomUUID()], into: grown.id });
  check(nothing.status === 409 && nothing.body.error === 'nothing_to_combine', `a request for things that never arrived adds nothing (${nothing.status} ${nothing.body.error ?? ''})`);
  const tooMany = await capture({ action: 'combine', id: randomUUID(), item_ids: Array.from({ length: MAX_GUIDE_PAGES + 1 }, () => randomUUID()), into: grown.id });
  check(tooMany.status === 400, `more than ${MAX_GUIDE_PAGES} things in one request are refused outright (${tooMany.status})`);
  const stamped = await capture({ action: 'combine', id: randomUUID(), item_ids: [randomUUID()], at_seconds: [3] });
  check(stamped.status === 400, `a second without a save to add to is refused (${stamped.status})`);

  // ---------------------------------------------------------------- 6. a lecture with its slides
  console.log('\n6. A lecture recorded with its slides attached');
  const TALK = 'Acceptance: lecture with slides';
  const talk = await startRecording(TALK);
  const deck = await savePdf(SLIDES, { joins: talk.id });
  made.decks.push(deck.id);
  check(talk.ok && deck.ok, `the recording has begun, and the slides that join it are sent (${talk.status}, ${deck.status})`);
  const deckRow = await settled(deck.id);
  const deckPages = deckRow?.view_data?.pages ?? [];
  check(deckRow?.status === 'ready' && deckRow.view === 'deck' && deckPages.length === FAKE_TABLE_SLIDES.length, `the slides are read as a deck of ${FAKE_TABLE_SLIDES.length} (${deckRow?.status} ${deckRow?.view} ${deckPages.length})`);
  check(deckRow?.hidden_in_areas === true, 'and are not listed in an Area by themselves');
  const pinnedDeck = await addTo(talk.id, [deck.id], { at_seconds: [5] });
  check(pinnedDeck.status === 200 && pinnedDeck.body.combined === 'added', `the recording takes them while it runs (${pinnedDeck.status} ${pinnedDeck.body.combined ?? pinnedDeck.body.error ?? ''})`);
  const talkStop = await finishRecording(talk.id, TALK, 3);
  check(talkStop.status === 200, `Stop is taken as always (${talkStop.status})`);
  const slidesOf = (row) => row?.view_data?.slides ?? null;
  const talked = await until(() => itemRow(talk.id), (row) => (row?.status === 'ready' && row.rewriting === false && slidesOf(row) !== null) || row?.status === 'failed');
  check(talked?.status === 'ready' && talked.type === 'recording' && talked.view === 'transcript', `the recording is read, and is a recording (${talked?.status}${talked?.error ? `: ${talked.error}` : ''})`);
  check(talked?.view_data?.attached?.[0]?.item_id === deck.id && talked.view_data.attached[0].t === 5, 'the slides are listed on it where they were attached, at 0:05');

  /** The lines of a transcript as it is stored: "[m:ss] words". */
  const linesOf = (row) =>
    String(row?.raw_text ?? '')
      .split('\n')
      .map((line) => line.match(/^\[(?:(\d+):)?(\d+):(\d\d)\] (.*)$/))
      .filter(Boolean)
      .map((match) => ({ t: Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]), text: match[4] }));
  /** What must hold of any answer, whoever gave it. */
  const wellFormed = (row) => {
    const slides = slidesOf(row);
    const starts = new Set(linesOf(row).map((line) => line.t));
    const spans = slides?.spans ?? [];
    return (
      slides?.item_id === deck.id &&
      spans.length <= 120 &&
      spans.every((span, index) => Number.isInteger(span.n) && span.n >= 1 && span.n <= deckPages.length && starts.has(span.t) && (index === 0 || (span.n > spans[index - 1].n && span.t >= spans[index - 1].t)))
    );
  };
  const clockOf = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  const spansShown = (row) => (slidesOf(row)?.spans ?? []).map((span) => `${span.n} at ${clockOf(span.t)}`).join(', ') || 'none';
  check(wellFormed(talked), `it says which slide was up when: in slide order, each at the start of a line (${spansShown(talked)})`);
  if (local) {
    // The stand-in hears the lecture these slides were written for, so the answer is known: each
    // slide at the first line, from the one before on, that says its title. "Office hours" is never said.
    const wanted = [];
    let fromLine = 0;
    const spoken = linesOf(talked);
    FAKE_TABLE_SLIDES.forEach(([title], index) => {
      const at = spoken.findIndex((line, place) => place >= fromLine && line.text.toLowerCase().includes(title.toLowerCase()));
      if (at < 0) return;
      wanted.push({ n: index + 1, t: spoken[at].t });
      fromLine = at;
    });
    check(wanted.length === 4 && JSON.stringify(slidesOf(talked)?.spans) === JSON.stringify(wanted), `the slides and their times are the expected ones (${wanted.map((span) => `${span.n} at ${clockOf(span.t)}`).join(', ')})`);
    check(!(slidesOf(talked)?.spans ?? []).some((span) => span.n === 3), 'and the slide nobody talked about has no time');
  }
  const askedSlides = async () => (await rest(`job_log?select=id&item_id=eq.${talk.id}&stage=eq.slides`)).length;
  const askedOnce = await askedSlides();
  check(askedOnce === 1, `the model was asked once (${askedOnce})`);

  console.log('\n   Written again for another reason');
  const asideNote = await saveNote('Bring the worked example to the next class.', { joins: talk.id });
  const afterwards = await addTo(talk.id, [asideNote.id]);
  check(afterwards.status === 200 && afterwards.body.combined === 'added', `a note is added to the lecture afterwards (${afterwards.status} ${afterwards.body.combined ?? afterwards.body.error ?? ''})`);
  const rewrote = await until(() => itemRow(talk.id), (row) => row?.rewriting === false && (row?.view_data?.attached ?? []).length === 2);
  check((rewrote?.view_data?.attached ?? []).length === 2 && JSON.stringify(slidesOf(rewrote)) === JSON.stringify(slidesOf(talked)), 'the slides and their times are as they were');
  check((await askedSlides()) === askedOnce, 'and the model was not asked again');

  console.log('\n   "Transcribe again"');
  const redoAnswer = await patiently({ action: 'retranscribe', id: talk.id });
  check(redoAnswer.status === 200, `the recording is transcribed again (${redoAnswer.status} ${redoAnswer.body.error ?? ''})`);
  await sleep(local ? 600 : 5000);
  const redoneRow = await until(() => itemRow(talk.id), (row) => row?.rewriting === false && row?.status === 'ready');
  check(redoneRow?.type === 'recording' && (redoneRow?.view_data?.attached ?? []).length === 2, 'it still lists what was added to it');
  check(wellFormed(redoneRow), `and its slides fit the transcript it has now (${spansShown(redoneRow)})`);
  check((await itemRow(deck.id))?.hidden_in_areas === true, 'the slides are still shown only through the lecture');

  // ---------------------------------------------------------------- 8. nothing stays hidden or locked
  console.log('\n8. Nothing stays hidden or locked with no way out (after the first review)');
  const shownAgain = async (id) => {
    const row = await itemRow(id);
    const listedOn = await rest(`item_relations?select=parent_item_id&child_item_id=eq.${id}&kind=eq.combined&in_guide=is.true`);
    return { row, listed: listedOn.length, areas: (await areasOf(id)).length };
  };
  const own = (state) => state.row?.hidden_in_areas === false && state.row.deleted_at === null && state.listed === 0;
  const jobsOf = (id, stage) => rest(`job_log?select=status,error,created_at&item_id=eq.${id}&stage=eq.${stage}&order=created_at.desc`);

  console.log('\n   Something that could not be read among the things added');
  if (!local) {
    note('skipped on the hosted project: only the stand-in model can be made to fail on purpose');
  } else {
    const host = await startRecording('Acceptance: a recording for the review');
    const hostStop = await finishRecording(host.id, 'Acceptance: a recording for the review');
    const hostRow = await settled(host.id);
    check(hostStop.status === 200 && hostRow?.status === 'ready', `a recording is made and read (${hostRow?.status})`);
    // The stand-in fails any note that says "unreadable".
    const [fine, bad] = await Promise.all([saveNote('A fine note about the quiz on Friday.', { joins: host.id }), saveNote('An unreadable scribble.', { joins: host.id })]);
    const [fineRow, badRow] = await Promise.all([settled(fine.id), settled(bad.id)]);
    check(fineRow?.status === 'ready' && badRow?.status === 'failed', `two notes are sent to join it; one is read and one could not be (${fineRow?.status}, ${badRow?.status})`);
    check((await itemRow(bad.id))?.hidden_in_areas === false, 'the one that could not be read is not hidden any more: it is where "Try again" is');
    const both = await addTo(host.id, [fine.id, bad.id]);
    check(both.status === 200 && both.body.combined === 'added', `the recording is asked to take both (${both.status} ${both.body.combined ?? both.body.error ?? ''})`);
    check(same(both.body.added_ids ?? [], [fine.id]), `the answer names the one it added, and only that one: the phone says "Added 1 of 2" (added ${(both.body.added_ids ?? []).length})`);
    const hostAfter = await until(() => itemRow(host.id), (row) => row?.rewriting === false && (row?.view_data?.attached ?? []).length === 1);
    check(same((hostAfter?.view_data?.attached ?? []).map((entry) => entry.item_id), [fine.id]), 'the recording shows the one it took');
    check(own(await shownAgain(bad.id)), 'the one left out is a save of its own, listed on nothing');
    const lone = await saveShot(LIST);
    await settled(lone.id);
    const badAlone = await saveNote('Another unreadable scribble.', { joins: lone.id });
    await settled(badAlone.id);
    const none = await addTo(lone.id, [badAlone.id]);
    check(none.status === 200 && none.body.combined === 'single' && Array.isArray(none.body.added_ids) && none.body.added_ids.length === 0, `added to a photo by itself, nothing is added and the answer says so (${none.status} ${none.body.combined ?? none.body.error ?? ''}, added ${(none.body.added_ids ?? []).length})`);
    check(own(await shownAgain(badAlone.id)) && (await pagesOf(lone.id)).length === 0, 'the photo is as it was, and the note is a save of its own');
  }

  console.log('\n   Two things added to one save at the same moment');
  const target = await saveShot(LIST);
  const targetRow = await settled(target.id);
  check(targetRow?.status === 'ready', `a photo is saved and read (${targetRow?.status})`);
  const [firstNote, secondNote] = await Promise.all([saveNote('The first thing added at once.', { joins: target.id }), saveNote('The second thing added at once.', { joins: target.id })]);
  await Promise.all([settled(firstNote.id), settled(secondNote.id)]);
  const pair = await Promise.all([addTo(target.id, [firstNote.id]), addTo(target.id, [secondNote.id])]);
  check(pair.every((answer) => answer.status === 200), `both requests are answered in the end, the second after being told to ask again (${pair.map((answer) => `${answer.status} ${answer.body.combined ?? answer.body.error ?? ''}`).join('; ')})`);
  const pairGuide = pair.find((answer) => answer.body.combined === 'combining')?.body.guide_id ?? pair[0].body.guide_id;
  const pairRow = await until(() => itemRow(pairGuide), (row) => row?.status === 'ready' && row.rewriting === false && pageIds(row).length === 3);
  check(pair.every((answer) => answer.body.guide_id === pairGuide) && same(pageIds(pairRow), [target.id, firstNote.id, secondNote.id]), `and both are pages of the one new save (${pageIds(pairRow).length} pages)`);
  const pairPages = await Promise.all([firstNote.id, secondNote.id].map(itemRow));
  check(pairPages.every((row) => row?.hidden_in_areas === true), 'neither is left as a save of its own');

  console.log('\n   A save deleted while it was being written, then brought back');
  const lateNote = await saveNote('Added a moment before the save was deleted.', { joins: pairGuide });
  await settled(lateNote.id);
  const lateAdd = await addTo(pairGuide, [lateNote.id]);
  check(lateAdd.status === 200 && lateAdd.body.combined === 'added', `a note is added to the save (${lateAdd.status} ${lateAdd.body.combined ?? lateAdd.body.error ?? ''})`);
  // What Delete in the save's menu does: the save and every page it lists, in one statement.
  const withIt = [pairGuide, ...(await pagesOf(pairGuide)).map((row) => row.child_item_id)];
  await rest(`items?id=in.(${withIt.join(',')})`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: now() }) });
  // The job that was to write it finds it deleted, or had finished already: either way it ends.
  const ended = await until(() => jobsOf(pairGuide, 'combine'), (rows) => rows[0]?.status === 'done' || rows[0]?.status === 'failed');
  check(['done', 'failed'].includes(ended[0]?.status), `the job that was writing it ends (${ended[0]?.status}${ended[0]?.error ? `: ${ended[0].error}` : ''})`);
  // Undo.
  await rest(`items?id=in.(${withIt.join(',')})`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: null }) });
  const cameBack = await until(() => itemRow(pairGuide), (row) => row?.rewriting === false);
  check(cameBack?.deleted_at === null && cameBack.status === 'ready' && cameBack.rewriting === false, `brought back, the save is not left "being written" (${cameBack?.status}, rewriting ${cameBack?.rewriting})`);
  const lateState = await shownAgain(lateNote.id);
  const asPage = lateState.row?.hidden_in_areas === true && lateState.listed === 1 && pageIds(cameBack).includes(lateNote.id);
  check(asPage || (own(lateState) && !pageIds(cameBack).includes(lateNote.id)), `and the note is either a page of it or a save of its own, never hidden behind nothing (${asPage ? 'a page' : `its own save, in ${lateState.areas} Area${lateState.areas === 1 ? '' : 's'}`})`);
  if (!asPage) check(lateState.areas > 0, 'given back, it is filed where the save is');
  const addAgain = await addTo(pairGuide, [(await saveNote('Added after the save came back.', { joins: pairGuide })).id]);
  check(addAgain.status === 200 && addAgain.body.combined === 'added', `and the save can be added to again (${addAgain.status} ${addAgain.body.combined ?? addAgain.body.error ?? ''})`);
  await rewritten(pairGuide);

  console.log('\n   A save being rewritten, deleted, then brought back');
  const plain = await saveNote('A note whose words will be written again: the trip to the coast is on Saturday.');
  await settled(plain.id);
  const asked = await capture({ action: 'rewrite', id: plain.id, note: 'It is the trip with the geography class.' });
  await rest(`items?id=eq.${plain.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: now() }) });
  const unlocked = await until(() => itemRow(plain.id), (row) => row?.rewriting === false);
  await rest(`items?id=eq.${plain.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: null }) });
  const rewriteJob = (await jobsOf(plain.id, 'rewrite'))[0];
  const plainBack = await itemRow(plain.id);
  // The job found it deleted and let go of it, or had written it already: either way it is not locked.
  check(asked.status === 200 && unlocked?.rewriting === false && plainBack?.deleted_at === null && plainBack.rewriting === false, `the rewrite is asked for (${asked.status}); deleted meanwhile and brought back, the save is not left "being written" (the job ended ${rewriteJob?.status}${rewriteJob?.error ? `: ${rewriteJob.error}` : ''})`);

  console.log('\n   A recording removed by itself, with something attached to it');
  const undone = await startRecording('Acceptance: a recording that is undone');
  const kept1 = await saveShot(POSTER, { joins: undone.id });
  await settled(kept1.id);
  const pinned1 = await addTo(undone.id, [kept1.id], { at_seconds: [2] });
  const goneStop = await finishRecording(undone.id, 'Acceptance: a recording that is undone');
  await until(() => itemRow(undone.id), (row) => (row?.status === 'ready' && row.rewriting === false && (row.view_data?.attached ?? []).length === 1) || row?.status === 'failed');
  check(pinned1.status === 200 && goneStop.status === 200 && (await itemRow(kept1.id))?.hidden_in_areas === true, 'a photo is attached to a recording while it runs, and is out of its Area');
  // Undo on the recording's card: the recording goes, and only the recording.
  await rest(`items?id=eq.${undone.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: now() }) });
  const givenBack = await capture({ action: 'apart', item_ids: [kept1.id] });
  check(givenBack.status === 200 && same(givenBack.body.released ?? [], [kept1.id]), `asked to give the photo back, the server does: a page of a removed save is a page of nothing (${givenBack.status}, ${(givenBack.body.released ?? []).length} given back)`);
  const freedState = await shownAgain(kept1.id);
  check(own(freedState) && freedState.areas > 0, `the photo is a save of its own again, in an Area (${freedState.areas})`);

  console.log('\n   "Transcribe again" asked while the recording is being written for another reason');
  const busyRec = await startRecording('Acceptance: a busy recording');
  await finishRecording(busyRec.id, 'Acceptance: a busy recording');
  await settled(busyRec.id);
  const busyNote = await saveNote('A note added just before Transcribe again.', { joins: busyRec.id });
  await settled(busyNote.id);
  const busyAdd = await addTo(busyRec.id, [busyNote.id]);
  const whileBusy = await capture({ action: 'retranscribe', id: busyRec.id });
  const redoJobs = await jobsOf(busyRec.id, 'retranscribe');
  // Asked while the recording is being written, it says so. If the writing had already ended, it starts, and then there is a job.
  check(busyAdd.status === 200 && ((whileBusy.status === 409 && whileBusy.body.error === 'busy' && redoJobs.length === 0) || (whileBusy.status === 200 && redoJobs.length === 1)), `it answers "busy" and starts nothing, or starts a job: never "transcribing" with no job behind it (${whileBusy.status} ${whileBusy.body.error ?? whileBusy.body.status ?? ''}, ${redoJobs.length} job${redoJobs.length === 1 ? '' : 's'})`);
  await until(() => itemRow(busyRec.id), (row) => row?.rewriting === false && row?.status === 'ready' && (row?.view_data?.attached ?? []).length === 1);

  console.log('\n   The daily sweeper, for what nothing on the phone remembers');
  if (!local) {
    note('skipped on the hosted project: the sweeper runs once a day there, and a save has to be an hour old (docs/verify/m14.md says how to see it)');
  } else {
    const service = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
    const hourAgo = new Date(Date.now() - 61 * 60_000).toISOString();
    const age = async (ids, patch) => {
      const response = await fetch(`${url}/rest/v1/items?id=in.(${ids.join(',')})&user_id=eq.${me.userId}`, { method: 'PATCH', headers: service, body: JSON.stringify(patch) });
      if (!response.ok) throw new Error(`could not age the rows (${response.status})`);
    };
    // 1. Saved to be added to a save, and the request that adds it never came.
    const never = await saveNote('Saved to be added, and then the app was removed.', { joins: target.id });
    await settled(never.id);
    // 2. Attached to a recording that was then removed by itself, and nobody asked for it back.
    const left = await startRecording('Acceptance: a recording removed an hour ago');
    const leftShot = await saveShot(LIST, { joins: left.id });
    await settled(leftShot.id);
    await addTo(left.id, [leftShot.id], { at_seconds: [1] });
    await finishRecording(left.id, 'Acceptance: a recording removed an hour ago');
    await until(() => itemRow(left.id), (row) => (row?.status === 'ready' && row.rewriting === false) || row?.status === 'failed');
    // 3. The same, removed a moment ago: Undo could still bring both back.
    const fresh = await startRecording('Acceptance: a recording removed just now');
    const freshNote = await saveNote('Attached to a recording that was removed just now.', { joins: fresh.id });
    await settled(freshNote.id);
    await addTo(fresh.id, [freshNote.id], { at_seconds: [1] });
    await finishRecording(fresh.id, 'Acceptance: a recording removed just now');
    await until(() => itemRow(fresh.id), (row) => (row?.status === 'ready' && row.rewriting === false) || row?.status === 'failed');
    // 4. A real page of a save that is there: the note the lecture took.
    const realPage = asideNote.id;
    check([never.id, leftShot.id, freshNote.id, realPage].every(Boolean) && (await Promise.all([never.id, leftShot.id, freshNote.id, realPage].map(itemRow))).every((row) => row?.hidden_in_areas === true), 'four saves are out of their Areas: one never added, one on a recording removed an hour ago, one on a recording removed just now, and one real page');
    await age([never.id, leftShot.id, freshNote.id, realPage], { created_at: hourAgo });
    await age([left.id], { deleted_at: hourAgo });
    await rest(`items?id=eq.${fresh.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: now() }) });
    const ran = spawnSync(process.execPath, [root + 'scripts/worker-local.mjs', '--sweep'], { encoding: 'utf8' });
    note((ran.stdout.trim().split('\n').pop() ?? '').slice(0, 160) || 'the local sweeper printed nothing');
    check(ran.status === 0, `one pass of the sweeper runs (${ran.status})`);
    const neverState = await shownAgain(never.id);
    check(own(neverState) && neverState.areas > 0, `the save that was never added is shown again, in an Area (${neverState.areas})`);
    const leftState = await shownAgain(leftShot.id);
    check(own(leftState) && leftState.areas > 0, `the photo of the recording removed an hour ago is shown again, in an Area (${leftState.areas})`);
    check((await itemRow(left.id)) === null, 'and that recording is then gone for good, as anything deleted an hour ago is');
    const freshState = await shownAgain(freshNote.id);
    check(freshState.row?.hidden_in_areas === true && freshState.listed === 1, 'the note of the recording removed just now is left as it is: Undo can still bring both back');
    const realState = await shownAgain(realPage);
    check(realState.row?.hidden_in_areas === true && realState.listed === 1 && ((await itemRow(talk.id))?.view_data?.attached ?? []).some((entry) => entry.item_id === realPage), 'and the real page of the lecture is untouched: still its page, still out of its Area');
    // Other people's saves on a shared stack are swept too, so the count it prints is not ours to check: ours must not change.
    const second = spawnSync(process.execPath, [root + 'scripts/worker-local.mjs', '--sweep'], { encoding: 'utf8' });
    const after = await Promise.all([never.id, leftShot.id, freshNote.id, realPage].map(shownAgain));
    check(second.status === 0 && own(after[0]) && after[0].areas === neverState.areas && own(after[1]) && after[1].areas === leftState.areas && after[2].row?.hidden_in_areas === true && after[3].row?.hidden_in_areas === true, 'a second pass changes none of the four');
  }

  console.log(`\n  took ${Math.round((Date.now() - startedAt) / 1000)} s`);
} finally {
  // Leave the account as it was found.
  const quiet = (work_) => work_.catch(() => {});
  await sleep(local ? 500 : 3000);
  for (const id of made.recordings) {
    await quiet(fetch(`${url}/storage/v1/object/${BUCKET_AUDIO}`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [0, 1, 2].map((ord) => audioPath(me.userId, id, ord)) }) }));
  }
  if (made.items.length > 0) {
    const list = made.items.join(',');
    await quiet(fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: made.items.flatMap((id) => [`${me.userId}/${id}/original.jpg`, `${me.userId}/${id}/original.pdf`]) }) }));
    await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...me.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [...made.items.map((id) => `${me.userId}/${id}/thumb.jpg`), ...made.decks.flatMap((id) => FAKE_TABLE_SLIDES.flatMap((_, index) => [`${me.userId}/${id}/page-${index + 1}.jpg`, `${me.userId}/${id}/page-${index + 1}-s.jpg`]))] }) }));
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: quietly }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: quietly }));
  }
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M14 acceptance checks.');
