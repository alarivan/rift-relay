import { CELLS, START, MIN_MOVES, MAX_MOVES, VERSION, canStep, dailyBoard, scoreRoute, validateRoute } from './engine.mjs';
import { setup } from './config.mjs';
import { playCue } from './audio.mjs';
import { createPostcards } from './postcard.mjs';
import { shareScore } from './share.mjs';
import { scoutMap, scoutRun, scoutSeedPattern } from './scout.mjs';

const $ = id => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const icons = {
  start: '<path d="M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5m-9 5v10M8 9V5m8 4V5"/>',
  dust: '<path d="M12 4v16M4 12h16M7 7l10 10m0-10L7 17"/>',
  shard: '<path d="M12 2 5 10l3 10 4 2 4-2 3-10ZM5 10l7 5 7-5m-7 5v7m0-20v13"/>',
  relic: '<circle cx="12" cy="12" r="6"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2m0-16-2 2M6 18l-2 2"/>',
  rift: '<path d="m12 2 10 5-2 12-8 3-8-3L2 7l10-5Z"/><path d="m8 8 8 8m0-8-8 8"/>',
};
function icon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = icons[kind];
  return svg;
}
const sign = value => value > 0 ? `+${value}` : String(value);
const isoDay = () => new Date().toISOString().slice(0, 10);
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const validId = id => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
const params = new URLSearchParams(location.search);
const friendRoom = /^[a-z0-9]{12}$/.test(params.get('room')) ? params.get('room') : null;
const dateFormat = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const readLocal = key => { try { return JSON.parse(localStorage.getItem(`rift:${key}`)); } catch { return null; } };
const writeLocal = (key, value) => { try { localStorage.setItem(`rift:${key}`, JSON.stringify(value)); } catch { /* Practice remains playable for this visit. */ } };
let practice = readLocal('practice');
let day = isoDay();
let room = friendRoom ?? 'global';
const savedRoom = readLocal('room');
let newRoom = friendRoom ?? (/^[a-z0-9]{12}$/.test(savedRoom) ? savedRoom : null);
let route = [START];
let replay = null;
let replayIndex = 0;
let replayTimer;
let bankId;
let client;
let postcards;
let soundEnabled = readLocal('sound') === true;
let rival;
let exhibition;
let lastScout;
let channel;
let sessionPromise;
let boardRequest = 0;
let busy = false;
let visibleMap;
let board;
let tileButtons = [];

function render() {
  const displayedDay = replay?.day ?? day;
  const trail = replay ? replay.route.slice(0, replayIndex + 1) : route;
  const seed = replay ? replay.seed : exhibition?.run.seed;
  const map = seed ? scoutMap(seed) : displayedDay;
  if (map !== visibleMap) {
    visibleMap = map;
    board = dailyBoard(map);
    tileButtons = board.map((kind, i) => {
      const button = node('button', undefined, 'tile');
      button.type = 'button';
      button.dataset.kind = kind;
      button.append(icon(kind), node('span', '', 'step'));
      button.addEventListener('click', () => move(i));
      return button;
    });
    $('grid').replaceChildren(...tileButtons);
    $('board-heading').textContent = seed ? 'Scout exhibition' : 'Salvage map';
  }
  $('date').dateTime = displayedDay;
  $('date').textContent = dateFormat.format(new Date(displayedDay));
  const current = trail.at(-1);
  for (const [i, tile] of tileButtons.entries()) {
    const step = trail.indexOf(i);
    const ready = !replay && canStep(route, i);
    tile.dataset.ready = String(ready);
    tile.dataset.current = String(i === current);
    if (step >= 0) tile.dataset.step = step;
    else delete tile.dataset.step;
    tile.lastElementChild.textContent = step > 0 ? String(step) : '';
    tile.tabIndex = i === current ? 0 : -1;
    tile.setAttribute('aria-disabled', String(!ready));
    tile.setAttribute('aria-label', `${CELLS[board[i]].name}, row ${Math.floor(i / 5) + 1}, column ${i % 5 + 1}${step >= 0 ? `, step ${step}` : `, ${sign(CELLS[board[i]].points)} points`}${i === current ? ', current tile' : ''}`);
  }
  // Tile centers account for the grid's five equal columns and four fixed gaps.
  const grid = $('grid');
  const w = grid.clientWidth, h = grid.clientHeight;
  $('trace').setAttribute('points', trail.map(i => {
    const x = ((i % 5 + .5) * (w - 20) / 5 + i % 5 * 5) / w * 500;
    const y = ((Math.floor(i / 5) + .5) * (h - 20) / 5 + Math.floor(i / 5) * 5) / h * 500;
    return `${x},${y}`;
  }).join(' '));
  $('moves').textContent = MAX_MOVES + 1 - trail.length;
  const points = scoreRoute(board, trail);
  $('score').textContent = points;
  $('route-controls').hidden = !!replay;
  $('replay-controls').hidden = !replay;
  $('replay-exit').textContent = replay?.seed ? 'Play this map' : 'Back to map';
  $('exit-exhibition').hidden = !exhibition || !!replay;
  $('bank').textContent = exhibition ? 'Finish run' : 'Bank route';
  $('bank').disabled = trail.length <= MIN_MOVES || busy;
  $('reset').disabled = $('undo').disabled = route.length === 1 || busy;
  $('replay-back').disabled = replayIndex === 0;
  $('replay-next').disabled = replayIndex === (replay?.route.length ?? 1) - 1;
  $('field-note').textContent = replay ? `Replay: ${replay.pilot} · step ${replayIndex} of ${replay.route.length - 1}`
    : route.length === MAX_MOVES + 1 ? 'Full route bonus secured. Bank it or plot a better haul.'
    : !tileButtons.some(tile => tile.dataset.ready === 'true') ? 'Dead end. Bank this route or undo a move.'
    : route.length === 1 ? 'Start at the landing pad. Pick a highlighted neighbor.'
    : `${CELLS[board[current]].name} ${sign(points - scoreRoute(board, route.slice(0, -1)))} · keep following lit tiles.`;
}
function move(i) {
  if (busy || replay || !canStep(route, i)) return;
  route.push(i);
  if (soundEnabled) playCue(CELLS[board[i]].points, route.length === MAX_MOVES + 1);
  bankId = undefined;
  render();
  tileButtons[i].focus({ preventScroll: true });
}
function undo() {
  if (busy || replay || route.length === 1) return;
  route.pop();
  bankId = undefined;
  render();
  tileButtons[route.at(-1)].focus({ preventScroll: true });
}
function startReplay(run) {
  const map = run.seed ? scoutMap(run.seed) : run.day;
  if (!validDay(run.day) || run.version !== VERSION || validateRoute(map, run.route) !== run.score || typeof run.pilot !== 'string') {
    throw Error('This replay is not compatible with the current map.');
  }
  clearInterval(replayTimer);
  replay = run;
  replayIndex = 0;
  $('status').textContent = '';
  render();
  $('salvage').scrollIntoView({ block: 'start' });
  $('replay-exit').focus({ preventScroll: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    replayTimer = setInterval(() => {
      replayIndex++;
      render();
      if (replayIndex === replay.route.length - 1) clearInterval(replayTimer);
    }, 420);
  }
}
async function fetchReplay(id) {
  if (!client || !validId(id)) throw Error('This replay link is unavailable.');
  const { data } = client.storage.from('rift-replays').getPublicUrl(`${id}.json`);
  const response = await fetch(data.publicUrl);
  if (!response.ok) throw Error('Replay unavailable. Ask the pilot to share it again.');
  const run = await response.json();
  startReplay(run);
  if (run.day === day) rival = run;
}
async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const label = button.textContent;
    if (label === 'Copied!') return;
    button.textContent = 'Copied!';
    setTimeout(() => { button.textContent = label; }, 1600);
  } catch {
    if ($('invite-dialog').open) $('friend-link').select();
    else $('status').textContent = `Copy this replay URL: ${text}`;
  }
}
function linkFor(nextRoom, id) {
  const url = new URL(location.pathname, location.origin);
  if (nextRoom && nextRoom !== 'global') url.searchParams.set('room', nextRoom);
  if (id) url.searchParams.set('replay', id);
  return url.href;
}
function showRanks(runs) {
  $('ranks').replaceChildren(...runs.map((run, i) => {
    const li = node('li');
    const watch = node('button', 'Replay', 'line');
    watch.type = 'button';
    watch.setAttribute('aria-label', `Replay ${run.pilot}'s route`);
    watch.addEventListener('click', async () => {
      try { run.route ? startReplay(run) : await fetchReplay(run.id); }
      catch (err) { $('rank-state').textContent = err.message; $('rank-state').hidden = false; }
    });
    li.append(node('span', String(i + 1).padStart(2, '0')), node('span', run.pilot), node('strong', String(run.score)), watch);
    return li;
  }));
  $('rank-state').hidden = runs.length > 0;
  $('rank-state').textContent = 'No routes banked yet. Set the first score.';
}
function showLocal() {
  showRanks(practice?.day === day ? [practice] : []);
  $('room-label').textContent = 'Practice board · saved on this device';
  if (!practice || practice.day !== day) $('rank-state').textContent = 'Live competition is unavailable. You can still bank and replay a practice run.';
}
async function loadRanks() {
  if (!client) return showLocal();
  const request = ++boardRequest;
  const { data, error } = await client.rpc('rift_board', { p_room: room });
  if (request !== boardRequest) return;
  if (error || !data) {
    $('rank-state').textContent = 'Could not load the ranks. Your route is still here; try again shortly.';
    $('rank-state').hidden = false;
    return;
  }
  if (data.day !== day && !busy) {
    day = data.day;
    route = [START];
    bankId = undefined;
    render();
    $('status').textContent = 'A new daily map is ready.';
    void subscribe();
  }
  showRanks(data.runs);
}
async function getSession() {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data.session) return data.session;
      const signedIn = await client.auth.signInAnonymously();
      if (signedIn.error) throw signedIn.error;
      return signedIn.data.session;
    })().catch(error => { sessionPromise = undefined; throw error; });
  }
  return sessionPromise;
}
async function subscribe() {
  const topic = `rift:${day}:${room}`;
  try {
    await getSession();
    if (topic !== `rift:${day}:${room}` || channel?.topic === `realtime:${topic}`) return;
    if (channel) void client.removeChannel(channel);
    channel = client.channel(topic, { config: { private: true } });
    channel.on('broadcast', { event: 'rank' }, () => void loadRanks()).subscribe(status => {
      if (topic !== `rift:${day}:${room}`) return;
      $('connection').dataset.live = String(status === 'SUBSCRIBED');
      $('connection').textContent = status === 'SUBSCRIBED' ? 'Live ranks' : 'Ranked';
      if (status === 'SUBSCRIBED') void loadRanks();
    });
  } catch {
    $('connection').textContent = 'Ranked';
  }
}
function activateRoom(nextRoom) {
  room = nextRoom;
  const url = new URL(location.href);
  if (room === 'global') url.searchParams.delete('room');
  else url.searchParams.set('room', room);
  history.replaceState(null, '', url);
  $('room-label').textContent = room === 'global' ? 'Global board · best run per pilot' : 'Friend board · best run per pilot';
  $('switch-room').hidden = !friendRoom && !newRoom;
  $('switch-room').textContent = room === 'global' ? 'Friend board' : 'Global board';
  $('ranks').replaceChildren();
  $('rank-state').hidden = false;
  $('rank-state').textContent = 'Loading daily ranks…';
  void loadRanks();
  if (client) void subscribe();
  void postcards?.show(room);
}

$('legend').replaceChildren(...Object.entries(CELLS).filter(([kind]) => kind !== 'start').map(([kind, { name, points }]) => {
  const li = node('li');
  li.dataset.kind = kind;
  li.append(icon(kind), node('span', name), node('b', sign(points)));
  return li;
}));
$('undo').addEventListener('click', undo);
$('reset').addEventListener('click', () => {
  route = [START];
  bankId = undefined;
  $('status').textContent = '';
  render();
  tileButtons[START].focus({ preventScroll: true });
});
$('grid').addEventListener('keydown', event => {
  if (replay || event.altKey || event.ctrlKey || event.metaKey) return;
  const directions = { arrowup: -5, w: -5, arrowdown: 5, s: 5, arrowleft: -1, a: -1, arrowright: 1, d: 1 };
  if (event.key === 'Backspace') { event.preventDefault(); undo(); }
  const delta = directions[event.key.toLowerCase()];
  if (delta) { event.preventDefault(); move(route.at(-1) + delta); }
});
$('replay-back').addEventListener('click', () => { clearInterval(replayTimer); replayIndex--; render(); });
$('replay-next').addEventListener('click', () => { clearInterval(replayTimer); replayIndex++; render(); });
$('replay-exit').addEventListener('click', () => {
  clearInterval(replayTimer);
  if (replay?.seed) {
    if (!exhibition) exhibition = { savedRoute: route, savedBankId: bankId, day, run: replay };
    exhibition.run = replay;
    route = [START];
    $('status').textContent = `Exhibition · beat the scout’s ${replay.score} points. No ranking changes.`;
  }
  replay = null;
  render();
  tileButtons[route.at(-1)].focus({ preventScroll: true });
  if (!exhibition && rival?.day === day) $('status').textContent = `Can you beat ${rival.pilot}’s ${rival.score} points?`;
});
$('exit-exhibition').addEventListener('click', () => {
  route = exhibition.day === day ? exhibition.savedRoute : [START];
  bankId = exhibition.day === day ? exhibition.savedBankId : undefined;
  exhibition = null;
  $('status').textContent = '';
  render();
  tileButtons[route.at(-1)].focus({ preventScroll: true });
});
function launchScout(seed) {
  lastScout = scoutRun(seed, day);
  $('copy-scout').hidden = false;
  startReplay(lastScout);
}
$('scout').addEventListener('click', () => {
  launchScout(Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join(''));
});
$('copy-scout').addEventListener('click', async () => {
  const url = new URL(linkFor(room));
  url.searchParams.set('scout', lastScout.seed);
  try {
    await navigator.clipboard.writeText(url.href);
    $('scout-status').textContent = 'Scout link copied.';
  } catch {
    $('scout-status').textContent = url.href;
  }
});
const sound = node('button', soundEnabled ? 'Sound on' : 'Sound off', 'line');
sound.type = 'button';
sound.setAttribute('aria-pressed', String(soundEnabled));
sound.addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  sound.textContent = soundEnabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(soundEnabled));
  writeLocal('sound', soundEnabled);
  if (soundEnabled) playCue(7);
});
$('undo').before(sound);
$('invite').addEventListener('click', () => {
  newRoom ??= Array.from(crypto.getRandomValues(new Uint8Array(6)), n => n.toString(16).padStart(2, '0')).join('');
  writeLocal('room', newRoom);
  if (client && room !== newRoom) activateRoom(newRoom);
  const link = linkFor(newRoom);
  $('friend-link').value = link;
  $('invite-dialog').querySelector('p').textContent = client ? 'Keep this link for a new challenge every day. Yesterday’s winner can leave a photo, voice note, or short video.'
    : 'Ranked play is unavailable right now. Friends can still use this link to try the same daily map.';
  $('invite-dialog').showModal();
});
$('copy-invite').addEventListener('click', () => void copy($('friend-link').value, $('copy-invite')));
$('switch-room').addEventListener('click', () => activateRoom(room === 'global' ? newRoom : 'global'));
$('bank').addEventListener('click', () => {
  if (exhibition) {
    const score = scoreRoute(board, route);
    const gap = score - exhibition.run.score;
    $('status').textContent = `Exhibition: ${score} points. ${gap > 0 ? 'You beat the scout!' : gap === 0 ? 'You tied the scout.' : `${-gap} behind the scout.`} Daily ranks unchanged.`;
    if (soundEnabled) playCue(score, true);
    return;
  }
  $('pilot').value = readLocal('pilot') ?? '';
  $('bank-summary').textContent = `${scoreRoute(board, route)} points in ${route.length - 1} moves.${client ? '' : ' This practice run stays on this device.'}`;
  $('bank-error').textContent = '';
  $('bank-dialog').showModal();
});
$('bank-close').addEventListener('click', () => $('bank-dialog').close());
$('bank-dialog').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('bank-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const pilot = $('pilot').value.trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,19}$/u.test(pilot)) {
    $('bank-error').textContent = 'Use 1–20 letters, numbers, spaces, dots, hyphens or underscores. Start with a letter or number.';
    $('pilot').focus();
    return;
  }
  busy = true;
  $('bank-submit').disabled = $('bank-close').disabled = true;
  $('bank-submit').textContent = 'Banking…';
  try {
    let run = { day, pilot, route: [...route], score: scoreRoute(board, route), version: VERSION };
    if (client) {
      await getSession();
      bankId ??= crypto.randomUUID();
      const { data, error } = await client.functions.invoke('relay', { body: { id: bankId, day, room, pilot, route } });
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        throw Error(response?.error ?? 'Could not bank this run. Your route is safe; try again.');
      }
      run = data;
    } else if (practice?.day !== day || run.score > practice.score) {
      practice = run;
      writeLocal('practice', practice);
    }
    writeLocal('pilot', pilot);
    $('bank-dialog').close();
    route = [START];
    bankId = undefined;
    if (soundEnabled) playCue(run.score, true);
    const watch = node('button', 'Watch replay', 'line');
    watch.type = 'button';
    watch.addEventListener('click', () => startReplay(run));
    const result = rival?.day !== day ? '' : run.score > rival.score ? ` You beat ${rival.pilot}!` : run.score === rival.score ? ` You tied ${rival.pilot}.` : ` ${rival.score - run.score} behind ${rival.pilot}.`;
    $('status').replaceChildren(document.createTextNode(`Banked ${run.score} points.${result} `), watch);
    if (run.id) {
      const share = node('button', 'Copy replay link', 'line');
      share.type = 'button';
      share.addEventListener('click', () => void copy(linkFor(room, run.id), share));
      $('status').append(' ', share);
    }
    const card = node('button', 'Share score image', 'line');
    card.type = 'button';
    card.addEventListener('click', async () => {
      card.disabled = true;
      try {
        const outcome = await shareScore(run, run.id ? linkFor(room, run.id) : undefined, newRoom ? linkFor(newRoom) : undefined);
        if (outcome.status === 'downloaded') card.textContent = 'Image downloaded';
        if (outcome.status === 'error') card.textContent = 'Could not share · retry';
      } catch {
        card.textContent = 'Could not share · retry';
      } finally { card.disabled = false; }
    });
    $('status').append(' ', card);
  } catch (error) {
    $('bank-error').textContent = error.message;
  } finally {
    busy = false;
    $('bank-submit').disabled = $('bank-close').disabled = false;
    $('bank-submit').textContent = 'Bank route';
    render();
    await loadRanks();
  }
});

render();
new ResizeObserver(render).observe($('grid'));
const scoutSeed = params.get('scout');
if (scoutSeedPattern.test(scoutSeed)) launchScout(scoutSeed);
if (setup) {
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.110.2/+esm');
    client = createClient(setup.url, setup.key);
    postcards = createPostcards({ client, getSession });
    $('connection').textContent = 'Ranked';
    activateRoom(room);
    const id = params.get('replay');
    if (id && !lastScout) await fetchReplay(id).catch(error => { $('status').textContent = error.message; });
  } catch {
    showLocal();
    $('status').textContent = 'Could not connect to live competition. Practice is available.';
  }
  if (client) setInterval(() => { void loadRanks(); void postcards?.show(room); }, 45_000);
} else {
  showLocal();
}
