// Live acceptance check against the hosted Supabase project (anonymous users, real APIs). Not part of CI.
//   RIFT_URL=https://<ref>.supabase.co RIFT_KEY=<publishable key> [RIFT_WEB=https://…/rift-relay/] node tests/live.mjs
// Writes rows to today's real boards under pilots named "ZZ-RIFT-TEST-…"; the cleanup ids are printed at the end.
// Set RIFT_REALTIME=0 to skip the WebSocket step.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { START, canStep, dailyBoard, scoreRoute, validateRoute } from '../site/engine.mjs';

const URL_ = (process.env.RIFT_URL ?? '').replace(/\/+$/, '');
const KEY = process.env.RIFT_KEY ?? '';
const WEB = process.env.RIFT_WEB ? process.env.RIFT_WEB.replace(/\/*$/, '/') : '';
if (!URL_ || !KEY) {
  console.error('Set RIFT_URL and RIFT_KEY (publishable key); RIFT_WEB is optional.');
  process.exit(2);
}

// Nothing secret may reach the output: scrub the key, URL, host and every session token.
const secrets = new Set([KEY, URL_, new URL(URL_).host]);
const scrub = text => [...secrets].reduce((out, s) => out.split(s).join('<redacted>'), String(text));
const log = (...args) => console.log(scrub(args.join(' ')));

const tag = randomBytes(2).toString('hex');
const pilotA = `ZZ-RIFT-TEST-${tag}-A`;
const pilotB = `ZZ-RIFT-TEST-${tag}-B`;
const randomRoom = () => Array.from(randomBytes(12), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
const rooms = { friend: randomRoom(), other: randomRoom(), invalid: randomRoom() };
const created = { users: [], replays: new Set() };

async function http(path, { token, json, body, headers = {}, method = json !== undefined || body ? 'POST' : 'GET', absolute } = {}) {
  const response = await fetch(absolute ?? `${URL_}${path}`, {
    method,
    headers: {
      ...(absolute ? {} : { apikey: KEY }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : body,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, ok: response.ok, headers: response.headers, text, data };
}

async function signIn() {
  const res = await http('/auth/v1/signup', { json: { data: {} } });
  assert.equal(res.status, 200, `anonymous sign-in failed (${res.status}); are anonymous sign-ins enabled?`);
  assert.equal(res.data.user.is_anonymous, true);
  secrets.add(res.data.access_token);
  created.users.push(res.data.user.id);
  return { token: res.data.access_token, id: res.data.user.id };
}

const board = (room, token) => http('/rest/v1/rpc/rift_board', { json: { p_room: room }, token });
const relay = (token, body) => http('/functions/v1/relay', { token, json: body });
const replayUrl = id => `${URL_}/storage/v1/object/public/rift-replays/${id}.json`;
const serverDay = res => new Date(res.headers.get('date')).toISOString().slice(0, 10);
const shiftDay = (day, n) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sameRuns = (runs, expected) => assert.deepEqual(runs.map(({ pilot, score, id }) => ({ pilot, score, id })), expected);

// Every legal ranked route from the landing pad, so a best and a worst scoring route come from the real rules.
function legalRoutes(day) {
  const out = [];
  const walk = route => {
    const score = validateRoute(day, route);
    if (score !== null) out.push({ route, score });
    if (route.length > 8) return;
    for (let tile = 0; tile < 25; tile++) if (canStep(route, tile)) walk([...route, tile]);
  };
  walk([START]);
  return out;
}

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push(true);
    log(`ok   ${name}`);
  } catch (error) {
    results.push(false);
    log(`FAIL ${name}\n     ${String(error.message ?? error).split('\n').join('\n     ')}`);
  }
}

// ---- Realtime over the plain Phoenix protocol (Node's built-in WebSocket; no package needed) ----
function openRealtime(token, topic) {
  const ws = new WebSocket(`${URL_.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(KEY)}&vsn=1.0.0`);
  const state = { ranks: 0, wake: null, ws };
  const send = (event, payload) => ws.send(JSON.stringify({ topic: `realtime:${topic}`, event, payload, ref: '1', join_ref: '1' }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Realtime join timed out')), 15_000);
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Realtime socket error')); });
    ws.addEventListener('open', () => send('phx_join', {
      config: { broadcast: { ack: false, self: false }, presence: { key: '', enabled: false }, postgres_changes: [], private: true },
      access_token: token,
    }));
    ws.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      if (message.event === 'phx_reply' && message.ref === '1') {
        clearTimeout(timer);
        if (message.payload.status === 'ok') resolve(state);
        else reject(new Error(`Realtime join refused: ${JSON.stringify(message.payload.response)}`));
      } else if (message.event === 'broadcast' && message.payload?.event === 'rank') {
        state.ranks++;
        state.wake?.();
      }
    });
  });
}
async function waitForRank(rt, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!rt.ranks && Date.now() < deadline) await new Promise(resolve => { rt.wake = resolve; setTimeout(resolve, 250); });
  assert.ok(rt.ranks > 0, `no rank broadcast within ${ms} ms`);
}

// ---- Run ----
const t0 = await http('/rest/v1/rpc/rift_board', { json: { p_room: 'global' } });
if (!t0.ok) {
  log(`Cannot reach rift_board (HTTP ${t0.status}). Are the migrations deployed?`);
  process.exit(1);
}
// A midnight rollover mid-run would turn legitimate checks into false failures: wait it out.
const untilMidnight = 86_400_000 - (Date.now() % 86_400_000);
if (untilMidnight < 90_000) { log('UTC midnight is close; waiting for the new day.'); await sleep(untilMidnight + 3_000); }

let day, a, b, routes, best, worst, rt;
const first = {};

await step('server assigns the date: board day equals the server clock, not the client', async () => {
  const res = await board('global');
  assert.equal(res.status, 200);
  assert.match(res.data.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(res.data.day, serverDay(res), 'rift_board day differs from the HTTP Date header');
  assert.ok(Array.isArray(res.data.runs));
  day = res.data.day;
  routes = legalRoutes(day);
  best = routes.reduce((x, y) => y.score > x.score ? y : x);
  worst = routes.reduce((x, y) => y.score < x.score ? y : x);
  assert.ok(best.score > worst.score, 'daily map has no scoring spread');
  log(`     day ${day}, ${routes.length} legal routes, score range ${worst.score}..${best.score}`);
  [a, b] = await Promise.all([signIn(), signIn()]);
});

await step('relay rejects missing/invalid sessions and wrong dates', async () => {
  const base = { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.invalid, route: worst.route };
  assert.equal((await relay(undefined, base)).status, 401);
  assert.equal((await relay('not-a-session', base)).status, 401);
  for (const wrong of [shiftDay(day, -1), shiftDay(day, 1), undefined, '2026-13-45']) {
    const res = await relay(a.token, { ...base, day: wrong });
    assert.equal(res.status, 409, `client day ${wrong} was accepted or mis-reported (${res.status})`);
  }
});

await step('relay rejects invalid ids, pilots, rooms and oversized bodies', async () => {
  const base = { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.invalid, route: worst.route };
  const bad = [
    { id: 'nope' }, { id: '00000000-0000-1000-8000-000000000000' }, { id: 42 },
    { pilot: '' }, { pilot: ' leading' }, { pilot: 'x'.repeat(21) }, { pilot: '<b>x</b>' },
    { room: 'ABCDEFGHIJKL' }, { room: 'short' }, { room: 'a'.repeat(13) }, { room: 'a'.repeat(11) + '-' },
  ];
  for (const patch of bad) assert.equal((await relay(a.token, { ...base, ...patch })).status, 400, JSON.stringify(patch).slice(0, 60));
  assert.equal((await relay(a.token, { ...base, pad: 'x'.repeat(1100) })).status, 413);
  assert.equal((await relay(a.token, null)).status, 400);
});

await step('invalid routes are blocked and leave the board untouched', async () => {
  const illegal = {
    short: [12, 13, 18, 19],
    diagonal: [12, 18, 19, 24, 23],
    repeat: [12, 13, 12, 11, 10],
    wrap: [12, 7, 2, 3, 4, 5],
    badStart: [11, 12, 13, 14, 19],
    tooLong: [12, 13, 14, 19, 24, 23, 22, 21, 20, 15],
    nonInteger: [12, '13', 18, 19, 24],
    offBoard: [12, 13, 14, 19, 24, 29],
    notArray: null,
    object: { 0: 12 },
  };
  for (const [name, route] of Object.entries(illegal)) {
    assert.equal(validateRoute(day, route), null, `local engine accepts ${name}`);
    const res = await relay(a.token, { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.invalid, route });
    assert.equal(res.status, 422, `${name} route was not blocked (${res.status})`);
  }
  assert.deepEqual((await board(rooms.invalid)).data.runs, []);
});

await step('realtime: private rift topic accepts a signed-in pilot', async () => {
  if (process.env.RIFT_REALTIME === '0') return log('     skipped (RIFT_REALTIME=0)');
  rt = await openRealtime(a.token, `rift:${day}:${rooms.friend}`);
});

await step('legal route is scored by the server, stored as a replay, and ranked', async () => {
  const res = await relay(a.token, first.payload = { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.friend, route: worst.route });
  assert.equal(res.status, 200, res.text);
  first.run = res.data;
  created.replays.add(res.data.id);
  assert.equal(res.data.score, worst.score);
  assert.equal(res.data.score, scoreRoute(dailyBoard(day), worst.route));
  assert.deepEqual({ ...res.data, id: undefined }, { id: undefined, pilot: pilotA, day, route: worst.route, score: worst.score, version: 1 });
  assert.match(res.data.id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(res.data.id, first.payload.id, 'replay id must be namespaced by the signed-in pilot, not the client id');
  sameRuns((await board(rooms.friend, a.token)).data.runs, [{ pilot: pilotA, score: worst.score, id: res.data.id }]);
});

await step('replay Storage: public JSON equals the server run; clients cannot write or overwrite', async () => {
  const stored = await http('', { absolute: replayUrl(first.run.id) });
  assert.equal(stored.status, 200);
  assert.match(stored.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(stored.data, first.run);
  for (const [bucket, name, type] of [['rift-replays', `zz-live-${tag}.json`, 'application/json'], ['rift-replays', `${first.run.id}.json`, 'application/json'], ['rift-postcards', `${rooms.friend}/zz-live-${tag}`, 'image/png']]) {
    const res = await http(`/storage/v1/object/${bucket}/${name}`, { token: a.token, body: '{}', headers: { 'content-type': type, 'x-upsert': 'true' } });
    assert.ok(!res.ok, `signed-in client wrote ${bucket}/${name}`);
  }
  assert.deepEqual((await http('', { absolute: replayUrl(first.run.id) })).data, first.run, 'replay changed');
  assert.ok(!(await http('', { absolute: replayUrl(crypto.randomUUID()) })).ok, 'unknown replay id resolved');
});

await step('realtime: a banked run is broadcast and the refreshed board shows it', async () => {
  if (!rt) return log('     skipped');
  await waitForRank(rt);
  const refreshed = await board(rooms.friend);
  assert.ok(refreshed.data.runs.some(run => run.id === first.run.id));
});

await step('idempotent retry: same payload returns the same run, no duplicate row or replay', async () => {
  const retry = await relay(a.token, first.payload);
  assert.equal(retry.status, 200);
  assert.deepEqual(retry.data, first.run);
  const runs = (await board(rooms.friend)).data.runs;
  assert.equal(runs.filter(run => run.pilot === pilotA).length, 1);
  assert.deepEqual((await http('', { absolute: replayUrl(first.run.id) })).data, first.run);
});

await step('one row per pilot, best score only', async () => {
  const better = await relay(a.token, { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.friend, route: best.route });
  assert.equal(better.status, 200, better.text);
  created.replays.add(better.data.id);
  assert.equal(better.data.score, best.score);
  sameRuns((await board(rooms.friend)).data.runs, [{ pilot: pilotA, score: best.score, id: better.data.id }]);
  const lower = await relay(a.token, { id: crypto.randomUUID(), day, pilot: pilotA, room: rooms.friend, route: worst.route });
  assert.equal(lower.status, 200);
  created.replays.add(lower.data.id);
  sameRuns((await board(rooms.friend)).data.runs, [{ pilot: pilotA, score: best.score, id: better.data.id }]);
  first.best = better.data;
});

await step('another pilot reusing a client run id gets their own replay and rank', async () => {
  const res = await relay(b.token, { ...first.payload, pilot: pilotB });
  assert.equal(res.status, 200, res.text);
  created.replays.add(res.data.id);
  assert.notEqual(res.data.id, first.run.id);
  assert.deepEqual((await http('', { absolute: replayUrl(first.run.id) })).data, first.run, 'first pilot replay was overwritten');
  sameRuns((await board(rooms.friend)).data.runs, [
    { pilot: pilotA, score: best.score, id: first.best.id },
    { pilot: pilotB, score: worst.score, id: res.data.id },
  ]);
});

await step('friend room is private: another random room is empty, rows expose no user ids, table is closed', async () => {
  for (const token of [a.token, b.token, undefined]) {
    assert.deepEqual((await board(rooms.other, token)).data.runs, []);
    for (const junk of ['%', '', '*', "' or true --"]) assert.deepEqual((await board(junk, token)).data?.runs ?? [], [], `room ${junk} leaked rows`);
  }
  for (const room of ['global', rooms.friend]) {
    for (const run of (await board(room)).data.runs) assert.deepEqual(Object.keys(run).sort(), ['id', 'pilot', 'score']);
  }
  for (const schema of ['rift', 'public']) {
    const res = await http('/rest/v1/ranks?select=*', { token: a.token, headers: { 'accept-profile': schema } });
    assert.ok(!res.ok || res.data?.length === 0, `ranks table is readable through the ${schema} schema`);
  }
  const post = await http('/rest/v1/rpc/rift_postcard', { json: { p_room: rooms.friend }, token: a.token });
  assert.ok(post.ok && post.data === null, 'rift_postcard must be empty without a yesterday winner');
});

await step('permission denied: rift_bank and rift_postcard_target are not callable by clients', async () => {
  const before = (await board(rooms.friend)).data.runs;
  const args = { p_id: crypto.randomUUID(), p_pilot_id: a.id, p_day: day, p_room: rooms.friend, p_pilot: 'ZZ-RIFT-TEST-DENY', p_score: 156 };
  for (const token of [a.token, undefined]) {
    const res = await http('/rest/v1/rpc/rift_bank', { json: args, token });
    assert.ok([401, 403, 404].includes(res.status), `rift_bank returned ${res.status}`);
    const target = await http('/rest/v1/rpc/rift_postcard_target', { json: { p_room: rooms.friend, p_user: a.id }, token });
    assert.ok([401, 403, 404].includes(target.status), `rift_postcard_target returned ${target.status}`);
  }
  assert.deepEqual((await board(rooms.friend)).data.runs, before, 'a denied call changed the board');
});

await step('postcard submission by a non-winner is refused', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const form = (room = rooms.friend) => {
    const data = new FormData();
    data.set('room', room);
    data.set('file', new Blob([png], { type: 'image/png' }), 'card.png');
    return data;
  };
  for (const token of [a.token, b.token]) {
    const res = await http('/functions/v1/relay', { token, body: form() });
    assert.equal(res.status, 403, `postcard from a non-winner returned ${res.status}`);
  }
  assert.equal((await http('/functions/v1/relay', { body: form() })).status, 401);
  assert.equal((await http('/functions/v1/relay', { token: a.token, body: form('NOT-A-ROOM') })).status, 400);
  const planted = await http(`/storage/v1/object/public/rift-postcards/${rooms.friend}/${first.best.id}`, {});
  assert.ok(!planted.ok, 'a postcard object exists for today');
});

if (WEB) {
  await step('RIFT_WEB: published site is wired to this project', async () => {
    const page = await http('', { absolute: WEB });
    assert.equal(page.status, 200);
    assert.match(page.text, /Rift\s*<em>Relay/);
    const config = await http('', { absolute: `${WEB}config.mjs` });
    assert.equal(config.status, 200);
    assert.ok(config.text.includes(URL_) && config.text.includes(KEY), 'config.mjs does not point at RIFT_URL/RIFT_KEY');
    assert.ok(!/service_role|sb_secret_/.test(config.text), 'config.mjs contains a secret key');
  });
}

rt?.ws.close();

// ---- Report ----
const passed = results.filter(Boolean).length;
log(`\n${passed}/${results.length} checks passed`);
log('Cleanup (no tokens): delete these anonymous users (rift.ranks rows cascade) and their replay objects in bucket rift-replays:');
log(JSON.stringify({
  day, run: tag, pilots: [pilotA, pilotB, 'ZZ-RIFT-TEST-DENY'], rooms: Object.values(rooms),
  users: created.users, replays: [...created.replays].map(id => `${id}.json`),
}, null, 2));
process.exit(passed === results.length ? 0 : 1);
