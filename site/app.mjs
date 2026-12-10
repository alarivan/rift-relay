import { BATTLE_VERSION, HEROES, CARDS, MONSTERS, MAX_ACTIONS, createBattle, applyAction, legalActions, replayBattle, scoutBattle } from './battle.mjs';
import { setup } from './config.mjs';
import { playCue } from './audio.mjs';
import { createPostcards } from './postcard.mjs';
import { createDunks } from './dunks.mjs';

const $ = id => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
const dateFormat = new Intl.DateTimeFormat('en', { timeZone: 'UTC', month: 'short', day: 'numeric' });
const roomPattern = /^[a-z0-9]{12}$/;
const seedPattern = /^[0-9a-f]{16}$/;
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const params = new URLSearchParams(location.search);
const incomingRoom = params.get('room');
const fromStorage = key => { try { return JSON.parse(localStorage.getItem(`rascals:${key}`)); } catch { return null; } };
const remember = (key, value) => { try { localStorage.setItem(`rascals:${key}`, JSON.stringify(value)); } catch { /* Storage may be disabled. */ } };
const randomHex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, '0')).join('');
const councilArt = new Map([
  ['Pool Copplestone', 'pool'], ['Ant Gillson', 'ant'], ['Roary Wildfin', 'roary'],
  ['Scott Buoyxton', 'scott'], ['Tracy Lake', 'tracy'],
]);
const portrait = id => `./assets/battle/${id}.webp`;
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const button = (label, cls = 'quiet') => {
  const result = node('button', label, cls);
  result.type = 'button';
  return result;
};
const outlines = {
  attack: '<path d="m4 20 5-5m-2-5 7 7M9 14 18 3h3v3l-9 10M3 21l2-2"/>',
  skill: '<path d="M12 2 4 6v5c0 5 3.3 8.8 8 11 4.7-2.2 8-6 8-11V6zM8 12l3 3 5-6"/>',
  trick: '<path d="m12 2 2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6zM19 3v4m-2-2h4"/>',
  hp: '<path d="M12 21C9 18 3 15 3 9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-6 9-9 12Z"/>',
  energy: '<path d="M13 2 4 14h7l-1 8 10-12h-7z"/>',
};
function icon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('stroke-linecap', 'round');
  svg.innerHTML = outlines[kind];
  return svg;
}

let day = today();
let room = roomPattern.test(incomingRoom) ? incomingRoom : 'global';
const savedRoom = fromStorage('room');
let friendRoom = room === 'global' ? (roomPattern.test(savedRoom) ? savedRoom : null) : room;
let sound = fromStorage('sound') === true;
let player;
let viewing;
let replayTimer;
let client;
let channel;
let postcards;
let dunks;
let signIn;
let requestId = 0;
let posting = false;
let localResult = fromStorage('practice');

function renderLobby() {
  $('day').dateTime = day;
  $('day').textContent = dateFormat.format(new Date(day));
  $('roster').replaceChildren(...Object.entries(HEROES).map(([id, hero]) => {
    const ticket = node('article', undefined, `hero-ticket ${id}`);
    const picture = node('figure');
    const art = node('img');
    art.src = portrait(id); art.alt = ''; art.width = 420; art.height = 840;
    picture.append(art, node('span', `${hero.maxHp} HP`));
    const body = node('div', undefined, 'hero-copy');
    const pick = button(`Brawl as ${hero.name === 'Miso the Unburied' ? 'Miso' : hero.name}`, 'ink');
    pick.dataset.hero = id;
    const arrow = node('span', '→');
    arrow.setAttribute('aria-hidden', 'true');
    pick.append(arrow);
    pick.addEventListener('click', () => start(id));
    body.append(node('h2', hero.name), node('p', hero.title, 'role'), node('p', hero.tagline, 'description'), node('p', hero.combo, 'combo'), pick);
    ticket.append(picture, body);
    return ticket;
  }));
}

function stats(id, hp, maxHp, block) {
  const life = node('span', undefined, 'hp');
  life.append(icon('hp'), `${hp}/${maxHp} HP`);
  const guard = node('span', undefined, 'guard');
  guard.append(icon('skill'), `${block ?? 0} block`);
  $(id).replaceChildren(life, guard);
}

function councilPicture(card) {
  const art = node('img', undefined, 'card-art');
  art.src = portrait(councilArt.get(card.name));
  art.alt = ''; art.width = art.height = 240;
  return art;
}
function renderCouncil() {
  const byName = new Map(Object.values(CARDS).map(card => [card.name, card]));
  $('council').replaceChildren(...Array.from(councilArt.keys(), name => {
    const card = byName.get(name);
    if (!card) return null;
    const tile = node('article');
    tile.append(councilPicture(card), node('h3', card.name), node('p', card.text));
    return tile;
  }).filter(Boolean));
}

function drawCard(id, action, blocked, key, free = false) {
  const card = CARDS[id];
  const pick = button(undefined, 'card');
  pick.dataset.action = action;
  pick.dataset.card = id;
  pick.dataset.kind = card.type;
  pick.disabled = blocked;
  const tag = node('span', undefined, 'card-tag');
  const kind = node('span');
  kind.append(icon(card.type), card.type);
  const cost = node('span', undefined, 'cost');
  cost.append(icon('energy'), free ? '0' : String(card.cost));
  tag.append(kind, cost);
  pick.append(tag);
  if (action[0] === 'l' && councilArt.has(card.name)) pick.append(councilPicture(card));
  pick.append(node('span', card.name, 'name'), node('span', card.text, 'effect'));
  if (key) pick.append(node('kbd', key));
  pick.addEventListener('click', () => act(action));
  return pick;
}

function renderBattle() {
  const state = viewing ? viewing.frames[viewing.index] : player?.state;
  $('battle').hidden = !state;
  $('lobby').hidden = !!state;
  if (!state) return;
  const hero = HEROES[state.hero];
  const monster = MONSTERS[state.enemy.id];
  $('battle-title').textContent = viewing ? `${viewing.run.pilot}’s replay` : state.seed ? 'Scout scrimmage' : 'The daily brawl';
  $('match-label').textContent = `${state.seed ? 'Unranked · ' : ''}Monster ${state.wave} of 3 · Turn ${state.turn}`;
  $('contender').className = `contender ${state.hero}`;
  $('hero-art').src = portrait(state.hero);
  $('hero-name').textContent = hero.name;
  stats('hero-stats', state.hp, state.maxHp, state.block);
  $('counters').replaceChildren(...Object.entries(state.counters).map(([name, value]) => node('span', `${name} ${value}`)));
  $('enemy-art').parentElement.className = state.enemy.id;
  $('enemy-art').src = portrait(state.enemy.id);
  $('enemy-name').textContent = monster.name;
  $('enemy-line').textContent = monster.line;
  stats('enemy-stats', state.enemy.hp, state.enemy.maxHp, state.enemy.block);
  $('intent').parentElement.dataset.kind = state.enemy.intent.kind;
  $('intent').textContent = state.phase === 'battle' ? state.enemy.intent.label : state.enemy.hp <= 0 ? 'Knocked out' : 'Fight over';
  if ($('battle-status').textContent !== state.status) $('battle-status').textContent = state.status;
  const active = state.phase === 'battle';
  const legal = viewing ? [] : legalActions(state);
  $('play-controls').hidden = !active;
  $('loot-panel').hidden = state.phase !== 'loot';
  $('loot').replaceChildren(...(state.phase === 'loot' ? state.loot.map((id, i) => drawCard(id, `l${i}`, !!viewing)) : []));
  $('energy').replaceChildren(icon('energy'), `${state.energy}/${state.maxEnergy} energy`);
  $('hand').replaceChildren(...(active ? state.hand.map((id, i) => drawCard(id, `c${i}`, !legal.includes(`c${i}`), i < 9 ? String(i + 1) : '', !!state.free)) : []));
  $('end').disabled = !!viewing || !active;
  $('power').disabled = !!viewing || !active || !state.powerAvailable;
  $('power-name').textContent = hero.power;
  $('power-effect').textContent = state.pu ? 'Spent for this monster' : hero.powerText;
  const done = state.phase === 'won' || state.phase === 'lost';
  $('results').hidden = !done || !!viewing;
  $('result-title').textContent = state.phase === 'won' ? 'The pond regrets everything.' : 'The pond got you.';
  $('result-score').textContent = `${state.score} points · ${state.kills} monsters down · ${state.combos} combos`;
  $('publish').hidden = !!state.seed || !!player?.posted;
  $('publish').textContent = client ? 'Post score' : 'Save practice score';
  $('publish').disabled = posting;
  $('share').hidden = !player?.posted?.id;
  $('replay-controls').hidden = !viewing;
  if (viewing) {
    $('replay-step').textContent = `${viewing.index}/${viewing.frames.length - 1} moves${done ? ` · ${state.score} points` : ''}`;
    $('back').disabled = viewing.index === 0;
    $('forward').disabled = viewing.index === viewing.frames.length - 1;
    $('autoplay').textContent = replayTimer ? 'Pause' : 'Play';
    $('takeover').hidden = !viewing.run.seed;
    $('copy-scout').hidden = !viewing.run.seed;
  }
}

function start(hero, seed, battleDay = day) {
  stopPlayback();
  viewing = undefined;
  player = { state: createBattle({ day: battleDay, hero, seed }), room, actions: [] };
  $('result-note').textContent = '';
  renderBattle();
  $('battle').scrollIntoView({ block: 'start' });
  $('battle-title').tabIndex = -1;
  $('battle-title').focus({ preventScroll: true });
}

function act(action) {
  if (viewing || !player) return;
  const before = player.state;
  const next = applyAction(before, action);
  if (!next) return;
  const keyboard = document.activeElement;
  const wasCard = keyboard?.classList.contains('card');
  const kind = action[0] === 'c' ? CARDS[before.hand[Number(action.slice(1))]]?.type : '';
  player.state = next;
  player.actions.push(action);
  if (sound) playCue(next.hp < before.hp ? -5 : kind === 'attack' ? 8 : 3, next.kills > before.kills);
  renderBattle();
  $('battle-status').classList.remove('impact');
  if (next.hp < before.hp || next.enemy.hp < before.enemy.hp || next.kills > before.kills) {
    requestAnimationFrame(() => $('battle-status').classList.add('impact'));
  }
  if (next.phase !== before.phase) {
    (next.phase === 'loot' ? $('loot').querySelector('button') : next.phase === 'battle' ? $('hand').querySelector('button:not(:disabled)') : $('retry'))?.focus({ preventScroll: true });
  } else if (wasCard) {
    ($('hand').querySelector(`[data-action="${action}"]:not(:disabled)`) ?? $('hand').querySelector('button:not(:disabled)') ?? $('end')).focus({ preventScroll: true });
  }
}

function stopPlayback() { clearInterval(replayTimer); replayTimer = undefined; }
function replay(run) {
  if (typeof run.pilot !== 'string') throw Error('This replay has no player name.');
  if (run.mode !== 'battle' || run.version !== BATTLE_VERSION || !Object.hasOwn(HEROES, run.hero) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(run.day) || !Array.isArray(run.actions) || run.actions.length > MAX_ACTIONS ||
    replayBattle(run)?.score !== run.score) throw Error('This replay is not a SupaBass battle.');
  stopPlayback();
  $('replay-note').textContent = '';
  const frames = [createBattle(run)];
  for (const action of run.actions) frames.push(applyAction(frames.at(-1), action));
  viewing = { run, frames, index: 0 };
  renderBattle();
  $('battle').scrollIntoView({ block: 'start' });
  $('forward').focus({ preventScroll: true });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) playReplay();
}
function playReplay() {
  if (!viewing) return;
  if (replayTimer) stopPlayback();
  else {
    if (viewing.index === viewing.frames.length - 1) viewing.index = 0;
    replayTimer = setInterval(() => {
      viewing.index++;
      if (viewing.index >= viewing.frames.length - 1) stopPlayback();
      renderBattle();
    }, 460);
  }
  renderBattle();
}
function stepReplay(delta) {
  if (!viewing) return;
  stopPlayback();
  viewing.index = Math.max(0, Math.min(viewing.frames.length - 1, viewing.index + delta));
  renderBattle();
}
function showScout(seed, preferredHero, battleDay = day) {
  const heroes = Object.keys(HEROES);
  const hero = Object.hasOwn(HEROES, preferredHero) ? preferredHero : heroes[parseInt(seed.slice(-2), 16) % heroes.length];
  replay(scoutBattle({ day: battleDay, hero, seed }));
}

function roomLink(target, id) {
  const url = new URL(location.pathname, location.origin);
  if (target && target !== 'global') url.searchParams.set('room', target);
  if (id) url.searchParams.set('replay', id);
  return url.href;
}
async function copy(text, fallback) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { fallback?.select(); return false; }
}
async function getSession() {
  if (!signIn) signIn = (async () => {
    const session = await client.auth.getSession();
    if (session.error) throw session.error;
    if (session.data.session) return;
    const fresh = await client.auth.signInAnonymously();
    if (fresh.error) throw fresh.error;
  })().catch(error => { signIn = undefined; throw error; });
  return signIn;
}
async function fetchReplay(id) {
  if (!client || !uuidPattern.test(id)) throw Error('This replay link is unavailable.');
  const link = client.storage.from('rift-replays').getPublicUrl(`${id}.json`).data.publicUrl;
  const res = await fetch(link);
  if (!res.ok) throw Error('Could not load the replay. Try the link again.');
  replay(await res.json());
}
function renderRanks(runs) {
  $('ranks').replaceChildren(...runs.map((run, i) => {
    const li = node('li');
    const watch = button('Replay');
    watch.setAttribute('aria-label', `Replay ${run.pilot}’s battle`);
    watch.addEventListener('click', async () => {
      try { if (run.actions) replay(run); else await fetchReplay(run.id); }
      catch (error) { $('ranks-note').textContent = error.message; }
    });
    if (i === 0) li.className = 'front-runner';
    li.append(node('span', String(i + 1)), node('span', run.pilot), node('strong', String(run.score)), watch);
    return li;
  }));
  $('ranks-note').textContent = runs.length ? '' : 'No scores yet. Pick a rascal and make some trouble.';
}
async function loadRanks() {
  if (!client) {
    renderRanks(localResult?.day === day ? [localResult] : []);
    $('room-label').textContent = 'Practice board · this device only';
    return;
  }
  void dunks?.show(room);
  const request = ++requestId;
  const { data, error } = await client.rpc('battle_board', { p_room: room });
  if (request !== requestId) return;
  if (error || !data) { $('ranks-note').textContent = 'Could not load scores. Your battle is still here.'; return; }
  if (data.day !== day) { day = data.day; renderLobby(); void subscribe(); }
  renderRanks(data.runs);
}
async function subscribe() {
  if (!client) return;
  const topic = `rift:${day}:battle-${room}`;
  try {
    await getSession();
    if (topic !== `rift:${day}:battle-${room}` || channel?.topic === `realtime:${topic}`) return;
    if (channel) void client.removeChannel(channel);
    channel = client.channel(topic, { config: { private: true } });
    channel.on('broadcast', { event: 'rank' }, () => void loadRanks())
      .on('broadcast', { event: 'dunk' }, () => void dunks?.show(room))
      .subscribe(status => {
        if (topic !== `rift:${day}:battle-${room}`) return;
        $('connection').dataset.live = String(status === 'SUBSCRIBED');
        $('connection').textContent = status === 'SUBSCRIBED' ? 'Live ranks' : 'Ranked';
        if (status === 'SUBSCRIBED') void loadRanks();
      });
  } catch { $('connection').textContent = 'Ranked · reconnect to post'; }
}
function setRoom(next) {
  room = next;
  const url = new URL(location.href);
  if (room === 'global') url.searchParams.delete('room');
  else url.searchParams.set('room', room);
  history.replaceState(null, '', url);
  $('room-label').textContent = room === 'global' ? 'Global board · best daily battle per player' : 'Friend board · best daily battle per player';
  $('switch-room').hidden = !friendRoom;
  $('switch-room').textContent = room === 'global' ? 'Friend board' : 'Global board';
  $('ranks').replaceChildren();
  $('ranks-note').textContent = 'Loading scores…';
  void loadRanks();
  void subscribe();
  void postcards?.show(room);
}

$('end').addEventListener('click', () => act('end'));
$('power').addEventListener('click', () => act('power'));
$('scout').addEventListener('click', () => showScout(randomHex(8), player?.state.hero));
$('back').addEventListener('click', () => stepReplay(-1));
$('forward').addEventListener('click', () => stepReplay(1));
$('autoplay').addEventListener('click', playReplay);
$('takeover').addEventListener('click', () => { if (viewing?.run.seed) start(viewing.run.hero, viewing.run.seed, viewing.run.day); });
$('copy-scout').addEventListener('click', async () => {
  const run = viewing?.run;
  if (!run?.seed) return;
  const url = new URL(roomLink(room));
  url.searchParams.set('scout', run.seed);
  url.searchParams.set('hero', run.hero);
  url.searchParams.set('scoutDay', run.day);
  $('replay-note').textContent = await copy(url.href) ? 'Scout link copied.' : url.href;
});
$('close-replay').addEventListener('click', () => { stopPlayback(); viewing = undefined; renderBattle(); });
$('leave').addEventListener('click', () => {
  stopPlayback(); viewing = undefined; player = undefined; renderBattle(); $('lobby').scrollIntoView({ block: 'start' });
});
$('retry').addEventListener('click', () => { if (player) start(player.state.hero, player.state.seed, player.state.seed ? player.state.day : day); });
$('switch-room').addEventListener('click', () => setRoom(room === 'global' ? friendRoom : 'global'));
$('invite').addEventListener('click', () => {
  friendRoom ??= randomHex(6);
  remember('room', friendRoom);
  setRoom(friendRoom);
  if (player && !player.posted) player.room = room;
  $('friend-link').value = roomLink(room);
  $('copy-invite').textContent = 'Copy link';
  $('invite-dialog').showModal();
});
$('copy-invite').addEventListener('click', async () => {
  $('copy-invite').textContent = await copy($('friend-link').value, $('friend-link')) ? 'Copied!' : 'Link selected';
});
function updateSound() {
  $('sound').textContent = sound ? 'Sound on' : 'Sound off';
  $('sound').setAttribute('aria-pressed', String(sound));
}
$('sound').addEventListener('click', () => {
  sound = !sound; remember('sound', sound); updateSound(); if (sound) playCue(7);
});
$('publish').addEventListener('click', () => {
  $('pilot').value = fromStorage('pilot') ?? '';
  $('score-error').textContent = '';
  $('score-dialog').showModal();
});
$('close-score').addEventListener('click', () => $('score-dialog').close());
$('score-dialog').addEventListener('cancel', event => { if (posting) event.preventDefault(); });
$('share').addEventListener('click', async () => {
  if (!player?.posted?.id) return;
  const url = roomLink(player.room, player.posted.id);
  $('result-note').textContent = await copy(url) ? 'Replay link copied.' : url;
});
$('score-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (posting || !player || player.state.seed || !['won','lost'].includes(player.state.phase)) return;
  const pilot = $('pilot').value.trim();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,19}$/u.test(pilot)) {
    $('score-error').textContent = 'Use 1–20 letters, numbers, spaces, dots, hyphens or underscores. Start with a letter or number.';
    return;
  }
  posting = true;
  $('post-score').disabled = $('close-score').disabled = true;
  try {
    let run = { mode: 'battle', day: player.state.day, hero: player.state.hero, actions: player.actions, score: player.state.score, pilot, version: BATTLE_VERSION };
    if (client) {
      await getSession();
      player.id ??= crypto.randomUUID();
      const { data, error } = await client.functions.invoke('relay', { body: { ...run, room: player.room, id: player.id } });
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        throw Error(response?.error ?? 'Could not post the score. Your battle is still here; try again.');
      }
      run = data;
    } else if (localResult?.day !== run.day || localResult.score < run.score) {
      localResult = run;
      remember('practice', run);
    }
    remember('pilot', pilot);
    player.posted = run;
    $('score-dialog').close();
    $('result-note').textContent = client ? `${run.score} points posted. Only your best daily run counts.` : 'Practice score saved to this device.';
    if (client && room !== 'global') {
      const board = node('a', 'See friend board');
      board.href = '#ranks-title';
      $('result-note').append(' ', board);
    }
    void loadRanks();
  } catch (error) { $('score-error').textContent = error.message; }
  finally { posting = false; $('post-score').disabled = $('close-score').disabled = false; renderBattle(); }
});
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || !player || viewing || player.state.phase !== 'battle' ||
    event.target.closest('dialog, input, textarea, select') || (event.key === 'Enter' && event.target.closest('button, a'))) return;
  if (/^[1-9]$/.test(event.key)) act(`c${Number(event.key) - 1}`);
  else if (event.key.toLowerCase() === 'p') act('power');
  else if (event.key === 'Enter') { event.preventDefault(); act('end'); }
});

renderLobby();
renderCouncil();
updateSound();
if (setup) {
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.110.2/+esm');
    client = createClient(setup.url, setup.key);
    postcards = createPostcards({ client, getSession, mode: 'battle' });
    dunks = createDunks({ client, getSession });
  } catch { $('site-note').textContent = 'Could not reach ranked play. You can still play practice battles.'; }
}
$('connection').textContent = client ? 'Ranked' : 'Practice';
setRoom(room);
if (client) setInterval(() => { void loadRanks(); void postcards.show(room); }, 45_000);
const replayId = params.get('replay');
const scoutSeed = params.get('scout');
if (replayId) void fetchReplay(replayId).catch(error => { $('site-note').textContent = error.message; });
else if (seedPattern.test(scoutSeed)) {
  const archiveDay = params.get('scoutDay');
  showScout(scoutSeed, params.get('hero'), /^\d{4}-\d{2}-\d{2}$/.test(archiveDay) ? archiveDay : day);
}
