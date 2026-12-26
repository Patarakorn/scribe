// M3 "Done when" checks, asked the way the app asks them (PRD section 15):
//
//   * the reference questions produce the cards of PRD 6.4;
//   * a question outside the saves is answered under "Not from your saves" or "From the web";
//   * a question with context chips only searches inside them.
//
//   node scripts/acceptance-m3.mjs --local     the local stack, the demo library and the stand-in model
//   node scripts/acceptance-m3.mjs             the hosted project, the real models and web search
//
// The hosted run signs in as the test account in .acceptance-account.local (gitignored), makes its
// own saves through `capture` (a note with places, the grocery screenshot), asks, and removes
// everything it made: saves, reminders, conversations and the Area. Nothing it reads is printed.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const READY_BUDGET_MS = local ? 30_000 : 120_000;
const NOT_FROM_YOUR_SAVES = 'Not from your saves';
const FROM_THE_WEB = 'From the web';
/** A point in Yurakucho, Tokyo. It must never be found in anything the server keeps. */
const HERE = { lat: 35.673812, lng: 139.759512, accuracy: 18, place: 'Yurakucho, Tokyo' };
/** Far from every save, on hosted and locally: Reykjavik. */
const FAR = { lat: 64.146582, lng: -21.942635, accuracy: 25, place: 'Reykjavik' };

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

let url, key, email, password;
if (local) {
  ({ url, publishableKey: key } = localStack());
  assertLocal(url);
  const demo = JSON.parse(readFileSync(root + 'supabase/local/test-users.json', 'utf8')).users.find((user) => user.key === 'demo');
  ({ email, password } = demo);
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

// ------------------------------------------------------------------ session
const signIn = await fetch(`${url}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: key, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});
if (!signIn.ok) throw new Error(`sign-in failed with ${signIn.status}`);
const session = await signIn.json();
const userId = session.user.id;
const auth = { apikey: key, Authorization: `Bearer ${session.access_token}` };
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const fnHeaders = { ...auth, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) };

const rest = async (path, init = {}) => {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...init.headers } });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return response.status === 204 || init.headers?.Prefer === 'return=minimal' ? null : response.json();
};
const capture = async (body) => {
  const response = await fetch(`${url}/functions/v1/capture`, { method: 'POST', headers: fnHeaders, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => ({})) };
};
const upload = async (bucket, path, bytes) => {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: bytes });
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
};

// ------------------------------------------------------------------ asking
const conversations = [];
const newConversation = () => {
  const id = randomUUID();
  conversations.push(id);
  return id;
};

/**
 * One question, read as the app reads it. `stopAfterText` hangs up once the first words arrive,
 * as the stop button does.
 */
/** Every answer read, so the end can check that none of them carries a link in its words. */
const answers = [];

async function ask(conversation, text, { chips = [], location, locationWanted = false, stopAfterText = false } = {}) {
  const started = performance.now();
  const controller = new AbortController();
  const result = { status: 0, text: '', cards: [], steps: [], firstTextMs: null, ms: 0, finished: false, error: null, messageId: null, stopped: false };
  let response;
  try {
    response = await fetch(`${url}/functions/v1/chat`, {
      method: 'POST',
      headers: { ...fnHeaders, Accept: 'text/event-stream' },
      signal: controller.signal,
      body: JSON.stringify({
        action: 'send',
        conversation_id: conversation,
        message: { id: randomUUID(), text },
        chips,
        timezone,
        ...(location ? { location } : {}),
        ...(locationWanted ? { location_wanted: true } : {}),
      }),
    });
  } catch (error) {
    result.error = String(error);
    return result;
  }
  result.status = response.status;
  if (!response.ok) {
    result.error = await response.text().catch(() => '');
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        let chunk;
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }
        if (chunk.type === 'start') result.messageId = chunk.messageId ?? null;
        if (chunk.type === 'text-delta') {
          if (result.firstTextMs === null) result.firstTextMs = Math.round(performance.now() - started);
          result.text += chunk.delta;
          if (stopAfterText && result.text.length > 12) {
            result.stopped = true;
            controller.abort();
          }
        }
        if (chunk.type === 'data-step') result.steps.push(chunk.data);
        if (chunk.type === 'data-card') result.cards.push(chunk.data);
        if (chunk.type === 'finish') result.finished = true;
        if (chunk.type === 'error') result.error = chunk.errorText ?? 'error';
      }
    }
  } catch (error) {
    if (!result.stopped) result.error = String(error);
  }
  result.ms = Math.round(performance.now() - started);
  answers.push(result);
  return result;
}

const kinds = (answer) => answer.cards.map((card) => card.kind);
const labels = (answer) => answer.cards.filter((card) => card.kind === 'label').map((card) => card.text);
const cardItems = (answer) => answer.cards.flatMap((card) => (card.kind === 'near' ? card.rows.map((row) => row.item_id) : card.item_id ? [card.item_id] : []));
const said = (answer) => `${answer.status}${answer.error ? `, ${String(answer.error).slice(0, 80)}` : ''}, ${answer.ms} ms, cards: ${kinds(answer).join(' ') || 'none'}`;
const first = (answer) => (answer.firstTextMs === null ? 'no text' : `first words after ${answer.firstTextMs} ms`);

// ------------------------------------------------------------------ the hosted run's own saves
const work = mkdtempSync(join(tmpdir(), 'scribe-acceptance-'));
const created = [];
const madeAreas = [];

function prepare(fixture) {
  const source = `${root}fixtures/${fixture}`;
  const name = fixture.replaceAll('/', '-');
  const out = (suffix) => join(work, `${name}.${suffix}.jpg`);
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', source, '--out', out('original')], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '-Z', '256', source, '--out', out('thumb')], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '60', '-Z', '640', source, '--out', out('triage')], { stdio: 'ignore' });
  const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', out('original')], { encoding: 'utf8' });
  return {
    original: readFileSync(out('original')),
    thumb: readFileSync(out('thumb')),
    triage: readFileSync(out('triage')).toString('base64'),
    width: Number(size.match(/pixelWidth: (\d+)/)[1]),
    height: Number(size.match(/pixelHeight: (\d+)/)[1]),
  };
}

async function captureImage(fixture, type) {
  const file = prepare(fixture);
  const id = randomUUID();
  created.push(id);
  const [answer] = await Promise.all([
    capture({
      action: 'create',
      id,
      captured_at: new Date().toISOString(),
      timezone,
      type,
      original: { name: fixture.split('/').pop(), mime: 'image/jpeg', bytes: file.original.length, width: file.width, height: file.height },
      triage_image: file.triage,
    }),
    upload('originals', `${userId}/${id}/original.jpg`, file.original),
    upload('derived', `${userId}/${id}/thumb.jpg`, file.thumb),
  ]);
  const queued = await capture({ action: 'uploaded', id });
  return { id, ok: answer.status === 200 && queued.status === 200 };
}

async function captureText(type, text, areaIds) {
  const id = randomUUID();
  created.push(id);
  const answer = await capture({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type, text, ...(areaIds ? { area_ids: areaIds } : {}) });
  return { id, ok: answer.status === 200 };
}

async function settled(id) {
  const started = performance.now();
  for (;;) {
    const [row] = await rest(`items?select=id,status,title,error&id=eq.${id}`);
    if (row && (row.status === 'ready' || row.status === 'failed')) return { ...row, ms: Math.round(performance.now() - started) };
    if (performance.now() - started > READY_BUDGET_MS) return { ...(row ?? {}), timedOut: true, ms: Math.round(performance.now() - started) };
    await sleep(local ? 250 : 1500);
  }
}

const TOKYO_NOTE = [
  'Where to eat in Tokyo, from the reels I watched this fall.',
  'Sushi Nami in Yurakucho, under the train tracks: a standing sushi counter, go before 6 pm.',
  'Curry Hatch in Shimokitazawa: soup curry, cash only.',
  'Menya Kaze in Shinjuku: tsukemen with thick noodles, expect a 20 minute line.',
  'Tonkatsu Aoki in Kamata: the pork cutlet lunch set.',
].join('\n');

// A reminder made by a question is removed again, whichever run made it.
const madeReminders = [];

try {
  console.log(`Signed in. ${local ? 'Local stack, the demo library, stand-in model.' : 'Hosted project, real models.'}\n`);

  let tokyoId = null;
  let groceryId = null;
  let scopeChip = null;
  let scopeItems = [];

  if (local) {
    const items = await rest('items?select=id,title&deleted_at=is.null');
    const byTitle = (title) => items.find((item) => item.title === title)?.id ?? null;
    tokyoId = byTitle('Six counters worth the wait in Tokyo');
    groceryId = byTitle('Hot pot night: the shopping list');
    const [fun] = await rest('areas?select=id,name,emoji&name=eq.Fun');
    scopeChip = [
      { kind: 'area', id: fun.id, label: `${fun.emoji} ${fun.name}` },
      { kind: 'type', group: 'screenshots', label: 'Screenshots' },
    ];
    scopeItems = (await rest(`item_areas?select=item_id&area_id=eq.${fun.id}`)).map((row) => row.item_id);
    check(Boolean(tokyoId && groceryId), 'the demo library is seeded');
  } else {
    await capture({ action: 'warm' });
    console.log('Saves for the questions');
    const [area] = await rest('areas', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name: `Acceptance ${randomUUID().slice(0, 8)}`, emoji: '🧪', cover_style: 'sketch', created_by: 'user', sort: 999 }) });
    madeAreas.push(area.id);
    const [tokyo, grocery] = await Promise.all([captureText('note', TOKYO_NOTE, [area.id]), captureImage('m1/groceries.png', 'screenshot')]);
    check(tokyo.ok && grocery.ok, 'capture accepted a note with places and the grocery screenshot');
    const [tokyoRow, groceryRow] = await Promise.all([settled(tokyo.id), settled(grocery.id)]);
    check(tokyoRow.status === 'ready', `the note became ready (${tokyoRow.status}${tokyoRow.error ? `: ${tokyoRow.error}` : ''}, ${tokyoRow.ms} ms)`);
    check(groceryRow.status === 'ready', `the screenshot became ready (${groceryRow.status}${groceryRow.error ? `: ${groceryRow.error}` : ''}, ${groceryRow.ms} ms)`);
    tokyoId = tokyo.id;
    groceryId = grocery.id;
    scopeChip = [{ kind: 'area', id: area.id, label: `${area.emoji} ${area.name}` }];
    scopeItems = (await rest(`item_areas?select=item_id&area_id=eq.${area.id}`)).map((row) => row.item_id);
    const chunks = await rest(`item_chunks?select=id&item_id=in.(${tokyoId},${groceryId})`);
    check(chunks.length > 0, `the saves can be searched (${chunks.length} passages)`);
    console.log('');
  }

  // ---------------------------------------------------------------- places
  console.log('“where should I eat in Tokyo”');
  const eating = newConversation();
  const tokyo = await ask(eating, 'where should I eat in Tokyo');
  check(tokyo.status === 200 && tokyo.finished && !tokyo.error, `answered (${said(tokyo)})`);
  check(tokyo.text.trim().length > 0, `the answer has words (${first(tokyo)})`);
  check(cardItems(tokyo).includes(tokyoId), 'a card shows the save the places come from');
  if (local) {
    check(kinds(tokyo).includes('places'), 'the places card is shown');
    check(labels(tokyo).includes('From these reels') && kinds(tokyo).filter((kind) => kind === 'save').length === 2, 'two of the reels follow under “From these reels”');
  } else if (kinds(tokyo).includes('places')) {
    const places = tokyo.cards.find((card) => card.kind === 'places');
    check(places.rows.length >= 2, `the places card lists places (${places.rows.length} of ${places.total})`);
  } else {
    note('the real model answered with a save card, not the places card');
  }
  check(!labels(tokyo).includes(NOT_FROM_YOUR_SAVES) || cardItems(tokyo).length > 0, 'what comes from the saves is not labelled as outside them');
  check(!kinds(tokyo).includes('web'), 'the web is not searched for what the saves cover');
  check(tokyo.steps.length > 0, `the timeline has steps (${tokyo.steps.map((step) => step.label).join(' → ')})`);
  console.log('');

  // ---------------------------------------------------------------- checklist, then a reminder
  console.log('“what was on my grocery list?”');
  const shopping = newConversation();
  const grocery = await ask(shopping, 'what was on my grocery list?');
  check(grocery.status === 200 && grocery.finished && !grocery.error, `answered (${said(grocery)})`);
  const checklist = grocery.cards.find((card) => card.kind === 'checklist');
  check(Boolean(checklist) && checklist.item_id === groceryId, 'the checklist card of the grocery save is shown');
  if (checklist) {
    const rows = await rest(`actionables?select=id&item_id=eq.${groceryId}`);
    check(checklist.rows.length >= 3 && checklist.rows.every((row) => rows.some((entry) => entry.id === row.id)), `its rows are the save’s own (${checklist.rows.length})`);
  }
  console.log('');

  console.log('“remind me Saturday morning to buy these”');
  const remind = await ask(shopping, 'remind me Saturday morning to buy these');
  check(remind.status === 200 && remind.finished && !remind.error, `answered (${said(remind)})`);
  const reminderCard = remind.cards.find((card) => card.kind === 'reminder');
  check(Boolean(reminderCard), 'the reminder card is shown');
  if (reminderCard) {
    madeReminders.push(reminderCard.reminder_id);
    const [row] = await rest(`reminders?select=id,title,due_date,due_time,created_via,source_item_id,status&id=eq.${reminderCard.reminder_id}`);
    check(Boolean(row) && row.created_via === 'chat', 'the reminder exists and was made in chat');
    const weekday = row?.due_date ? new Date(`${row.due_date}T12:00:00Z`).getUTCDay() : -1;
    check(weekday === 6, `it is due on a Saturday (${row?.due_date} ${row?.due_time ?? ''})`);
    check(Boolean(row?.due_time) && Number(row.due_time.slice(0, 2)) < 12, 'in the morning');
    check(row?.source_item_id === groceryId, 'with the grocery save attached');
  }
  console.log('');

  // ---------------------------------------------------------------- outside the saves
  console.log('A question outside the saves');
  const outside = await ask(newConversation(), local ? 'is a rail pass worth it for five days in Tokyo?' : 'How many moons does Mars have, and what are they called?');
  check(outside.status === 200 && outside.finished && !outside.error, `answered (${said(outside)})`);
  check(outside.text.trim().length > 0, `the answer has words (${first(outside)})`);
  check(labels(outside).some((label) => label === NOT_FROM_YOUR_SAVES || label === FROM_THE_WEB), `it is labelled (${labels(outside).join(', ') || 'no label'})`);
  if (local) check(labels(outside).includes(NOT_FROM_YOUR_SAVES) && labels(outside).includes(FROM_THE_WEB) && kinds(outside).includes('web'), 'both labels and the web rows are shown');
  console.log('');

  if (!local) {
    console.log('A question that needs the web');
    const web = await ask(newConversation(), 'Search the web: what is the latest stable version of Node.js right now?');
    check(web.status === 200 && web.finished && !web.error, `answered (${said(web)})`);
    check(labels(web).some((label) => label === NOT_FROM_YOUR_SAVES || label === FROM_THE_WEB), `it is labelled (${labels(web).join(', ') || 'no label'})`);
    const webCard = web.cards.find((card) => card.kind === 'web');
    if (webCard) {
      const at = web.cards.indexOf(webCard);
      check(web.cards.slice(0, at).some((card) => card.kind === 'label' && card.text === FROM_THE_WEB), `the pages follow “From the web” (${webCard.rows.length} pages)`);
      check(webCard.rows.every((row) => /^https?:\/\//.test(row.url) && row.site), 'each page has its link and site');
    } else {
      note('the model answered without searching the web');
    }
    console.log('');
  }

  // ---------------------------------------------------------------- context chips
  console.log('Context chips');
  // The grocery save is outside the hosted run's Area; locally, the Tokyo reels are outside Fun + Screenshots.
  const outsideId = local ? tokyoId : groceryId;
  const outsideQuestion = local ? 'where should I eat in Tokyo' : 'what was on my grocery list?';
  if (scopeItems.includes(outsideId)) {
    note('the save was filed into the scoped Area, so this check cannot tell inside from outside');
  } else {
    const scoped = await ask(newConversation(), outsideQuestion, { chips: scopeChip });
    check(scoped.status === 200 && scoped.finished && !scoped.error, `answered (${said(scoped)})`);
    check(!cardItems(scoped).includes(outsideId), 'the save outside the chips is not shown');
    check(cardItems(scoped).every((id) => scopeItems.includes(id)), `every card is inside the chips (${cardItems(scoped).length} cards)`);
  }
  const insideId = local ? groceryId : tokyoId;
  const inside = await ask(newConversation(), local ? 'what was on my grocery list?' : 'where should I eat in Tokyo', { chips: scopeChip });
  check(inside.status === 200 && inside.finished && cardItems(inside).includes(insideId), `the same chips still find what is inside them (${said(inside)})`);
  const oneSave = await ask(newConversation(), outsideQuestion, { chips: [{ kind: 'item', id: insideId, label: 'One save' }] });
  check(oneSave.status === 200 && cardItems(oneSave).every((id) => id === insideId), `asking about one save shows only that save (${said(oneSave)})`);
  console.log('');

  // ---------------------------------------------------------------- stop
  console.log('Stopping an answer');
  const stopping = newConversation();
  const stopped = await ask(stopping, `${local ? 'slowly: ' : ''}where should I eat in Tokyo`, { stopAfterText: true });
  check(stopped.stopped, `the answer was cut off after its first words (${first(stopped)})`);
  let kept = [];
  for (let attempt = 0; attempt < 20 && kept.length < 2; attempt += 1) {
    await sleep(500);
    kept = await rest(`messages?select=id,role,parts&conversation_id=eq.${stopping}&order=created_at`);
  }
  check(kept.length === 2 && kept[1].role === 'assistant', `the question and what was written are kept (${kept.length} messages)`);
  if (kept[1]) check(kept[1].parts.some((part) => part.type === 'data-stopped'), 'the answer is marked as stopped');
  console.log('');

  // ---------------------------------------------------------------- location
  console.log('A question with the location');
  const nearby = newConversation();
  const near = await ask(nearby, 'sushi near me', { location: HERE });
  check(near.status === 200 && near.finished && !near.error, `answered (${said(near)})`);
  if (local) check(kinds(near).includes('near') && near.cards.find((card) => card.kind === 'near').rows.every((row) => typeof row.distance_m === 'number'), 'the near card is shown, with distances');
  else if (!kinds(near).includes('near')) note('no saved place has coordinates on hosted (the phone locates them), so no near card');
  const stored = JSON.stringify([
    await rest(`messages?select=parts&conversation_id=eq.${nearby}`),
    await rest(`conversations?select=title,summary,context&id=eq.${nearby}`),
  ]);
  check(!stored.includes('35.6738') && !stored.includes('139.7595'), 'the location is not in the stored conversation');
  console.log('');

  console.log('Nothing saved near where the phone is');
  const far = await ask(newConversation(), 'which of my saved places is closest to me', { location: FAR, locationWanted: true });
  check(far.status === 200 && far.finished && !far.error, `answered (${said(far)})`);
  check(!kinds(far).includes('near'), 'no near card for places thousands of kilometres away');
  check(!/look ?up|\btool\b|didn.t return|no results/i.test(far.text), `the answer does not talk about its own lookup (“${far.text.slice(0, 120)}”)`);
  if (local) {
    check(far.steps.some((step) => step.detail === 'Nothing within 50 km'), 'the timeline says nothing is within 50 km');
    check(/closest/i.test(far.text) && kinds(far).includes('save'), 'it names the closest save and shows its card');
  }
  console.log('');

  console.log('A nearby question without the location');
  const blind = await ask(newConversation(), 'which of my saved places is closest to me', { locationWanted: true });
  check(blind.status === 200 && blind.finished && !blind.error, `answered (${said(blind)})`);
  check(!/address|starting point/i.test(blind.text), `it does not ask for an address (“${blind.text.slice(0, 120)}”)`);
  check(!blind.steps.some((step) => /where you are/i.test(step.label ?? '')), 'there is no location step');
  console.log('');

  // ---------------------------------------------------------------- what is kept
  console.log('The conversation list');
  let listed = [];
  for (let attempt = 0; attempt < 30; attempt += 1) {
    listed = await rest(`conversations?select=id,title,summary&id=eq.${eating}`);
    if (listed[0]?.title) break;
    await sleep(500);
  }
  check(Boolean(listed[0]?.title), `the first conversation has a short title (“${listed[0]?.title ?? ''}”)`);
  const starters = await fetch(`${url}/functions/v1/chat`, { method: 'POST', headers: fnHeaders, body: JSON.stringify({ action: 'suggest' }) });
  const chips = (await starters.json().catch(() => ({}))).chips ?? [];
  check(starters.status === 200 && chips.length >= 1 && chips.every((chip) => chip.label && chip.question), `starter questions come from the saves (${chips.length})`);
  const linked = answers.filter((answer) => /https?:\/\/|\]\(/.test(answer.text));
  check(linked.length === 0, `no answer carries a link or citation in its words (${answers.length} answers${linked[0] ? `; “${linked[0].text.slice(0, 100)}”` : ''})`);
  console.log('');
} finally {
  // Leave the account as it was found.
  rmSync(work, { recursive: true, force: true });
  const quiet = (work) => work.catch(() => {});
  if (madeReminders.length > 0) await quiet(rest(`reminders?id=in.(${madeReminders.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  if (conversations.length > 0) {
    await quiet(rest(`messages?conversation_id=in.(${conversations.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(rest(`conversations?id=in.(${conversations.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  }
  if (created.length > 0) {
    const list = created.join(',');
    await quiet(rest(`reminders?source_item_id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(rest(`items?id=in.(${list})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
    await quiet(fetch(`${url}/storage/v1/object/originals`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.map((id) => `${userId}/${id}/original.jpg`) }) }));
    await quiet(fetch(`${url}/storage/v1/object/derived`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.map((id) => `${userId}/${id}/thumb.jpg`) }) }));
  }
  for (const areaId of madeAreas) {
    const [row] = await rest(`areas?select=cover_path,cover_alternates&id=eq.${areaId}`).catch(() => []);
    const prefixes = [row?.cover_path, ...(Array.isArray(row?.cover_alternates) ? row.cover_alternates : [])].filter(Boolean);
    if (prefixes.length > 0) await quiet(fetch(`${url}/storage/v1/object/covers`, { method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes }) }));
    await quiet(rest(`areas?id=eq.${areaId}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } }));
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M3 acceptance checks.');
