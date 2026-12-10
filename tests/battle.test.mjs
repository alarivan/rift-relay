import test from 'node:test';
import assert from 'node:assert/strict';
import { BATTLE_VERSION, HEROES, CARDS, MONSTERS, createBattle, applyAction, replayBattle, validateBattle, scoutAction, legalActions, scoutBattle } from '../site/battle.mjs';

const DAY = '2026-12-10';
const HERO_IDS = Object.keys(HEROES);
const play = (s, id, patch = {}) => {
  const at = { ...s, ...patch, hand: [id], energy: 3, enemy: { ...s.enemy, ...(patch.enemy ?? {}) } };
  return applyAction(at, 'c0');
};
const finish = (s, pick, cap = 400) => {
  const acts = [];
  while ((s.phase === 'battle' || s.phase === 'loot') && cap--) { const a = pick(s); s = applyAction(s, a); acts.push(a); }
  return { s, acts };
};

// Test-only bots. The planner searches every card order in a turn and scores the board after the foe replies.
const eval_ = s => (s.phase === 'won' || s.phase === 'loot' ? 1e4 : s.phase === 'lost' ? -1e4
  : 2 * s.hp - s.enemy.hp - s.enemy.block / 2 + 0.9 * s.scrap + 1.5 * s.enemy.hex + 1.6 * s.enemy.iou);
const PREF = {
  scrap: ['shell', 'rocket', 'chop', 'bonanza', 'rig', 'haymaker', 'tower', 'snack', 'coffee'],
  necro: ['scratch', 'plague', 'zoomies', 'catnap', 'purr', 'haymaker', 'tower', 'snack', 'coffee'],
  audit: ['takeover', 'audit', 'writeoff', 'lien', 'shred', 'haymaker', 'tower', 'snack', 'coffee'],
};
const planner = s => {
  if (s.phase === 'loot') {
    const rank = c => (['copple', 'buoyxton', 'lake'].includes(c) ? -1 : PREF[s.hero].includes(c) ? PREF[s.hero].indexOf(c) : 50); // defense/refund over recoil
    const r = s.loot.map(rank);
    return `l${r.indexOf(Math.min(...r))}`;
  }
  let best = { v: -Infinity, seq: ['end'] }, nodes = 0;
  (function go(st, seq) {
    nodes++;
    const v = eval_(applyAction(st, 'end'));
    if (v > best.v) best = { v, seq: [...seq, 'end'] };
    if (seq.length >= 7 || nodes > 3000) return;
    for (const a of legalActions(st).filter(x => x !== 'end')) {
      const n = applyAction(st, a);
      if (n.phase !== 'battle') { if (eval_(n) > best.v) best = { v: eval_(n), seq: [...seq, a] }; continue; }
      go(n, [...seq, a]);
    }
  })(s, []);
  return best.seq[0];
};
const aggro = s => { // raw aggression: never blocks, never sets up, takes the loot with the biggest attack
  if (s.phase === 'loot') return `l${Math.max(0, s.loot.findIndex(c => CARDS[c].type === 'attack'))}`;
  const i = s.hand.findIndex((id, k) => CARDS[id].type === 'attack' && legalActions(s).includes(`c${k}`));
  return i < 0 ? 'end' : `c${i}`;
};
const turtle = s => (s.phase === 'loot' ? 'l0' : legalActions(s).find(a => a !== 'end' && CARDS[s.hand[+a.slice(1)]]?.type === 'skill') ?? 'end');
const days = n => Array.from({ length: n }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);

test('contract: heroes, cards, monsters and the opening state', () => {
  assert.equal(BATTLE_VERSION, 1);
  assert.deepEqual(Object.keys(HEROES).sort(), ['audit', 'necro', 'scrap']);
  assert.deepEqual(HEROES.necro.name, 'Miso the Unburied');
  assert.deepEqual(Object.values(MONSTERS).map(m => m.name).sort(), ['Duke of Grudge', 'Sir Gloop', 'The Mimic HR Dept.', 'The Moon Landlord']);
  for (const c of Object.values(CARDS)) assert.ok(['attack', 'skill', 'trick'].includes(c.type) && c.text && c.name);
  for (const hero of HERO_IDS) {
    const s = createBattle({ day: DAY, hero });
    assert.equal(s.hand.length, 5);
    assert.equal(s.energy, 3);
    assert.equal(s.phase, 'battle');
    assert.ok(s.enemy.intent.label && s.enemy.intent.value > 0 && s.enemy.intent.kind);
    assert.equal(s.hp, HEROES[hero].maxHp);
    assert.ok(Number.isInteger(s.score) && s.score >= 0 && s.score <= 1000);
  }
});

test('determinism: same day, hero and seed replay identically; seeds and days vary the fights', () => {
  for (const hero of HERO_IDS) {
    const a = finish(createBattle({ day: DAY, hero }), scoutAction);
    const b = replayBattle({ day: DAY, hero, actions: a.acts });
    assert.deepEqual(b, a.s);
    assert.deepEqual(structuredClone(createBattle({ day: DAY, hero, seed: 'x' })), createBattle({ day: DAY, hero, seed: 'x' }));
  }
  const order = (day, seed) => { const s = createBattle({ day, hero: 'scrap', seed }); return s.order.join(); };
  assert.ok(new Set(days(12).map(d => order(d))).size > 1);
  assert.ok(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(sd => order(DAY, sd))).size > 1);
  const s = createBattle({ day: DAY, hero: 'scrap' });
  assert.equal(applyAction(s, 'end') !== null && s.turn, 1, 'applyAction must not mutate its input');
});

test('danger: the shown intent is what hits you, stalling is punished, aggression alone loses', () => {
  for (const hero of HERO_IDS) {
    let s = createBattle({ day: DAY, hero });
    while (!['attack', 'multi'].includes(s.enemy.intent.kind)) s = applyAction(s, 'end');
    const { value, hits } = s.enemy.intent, hp = s.hp;
    assert.equal(hp - applyAction(s, 'end').hp, value * hits);
    assert.equal(s.block, 0);
  }
  // blocking the shown intent stops it
  let s = createBattle({ day: DAY, hero: 'scrap' });
  while (s.enemy.intent.kind !== 'attack') s = applyAction(s, 'end');
  const blocked = applyAction({ ...s, block: 99 }, 'end');
  assert.equal(blocked.hp, s.hp);

  // turtling never wins: enrage + round cap end the run
  for (const hero of HERO_IDS) assert.notEqual(finish(createBattle({ day: DAY, hero }), turtle).s.phase, 'won');
  // raw aggression loses on every sampled day for every hero
  for (const hero of HERO_IDS) for (const d of days(4)) assert.equal(finish(createBattle({ day: d, hero }), aggro).s.phase, 'lost', `${hero} ${d}`);
});

test('balance: a thoughtful planner clears with all three heroes and beats raw aggression', () => {
  for (const hero of HERO_IDS) {
    let wins = 0, aggroWins = 0;
    for (const d of days(6)) {
      const { s, acts } = finish(createBattle({ day: d, hero }), planner);
      wins += s.phase === 'won';
      assert.ok(acts.length <= 160);
      aggroWins += finish(createBattle({ day: d, hero }), aggro).s.phase === 'won';
    }
    assert.ok(wins >= 5, `${hero} planner wins ${wins}/6`);
    assert.ok(wins > aggroWins);
  }
});

test('Rivet combos: Scrap feeds Warranty Void, Scrap Shell and Dumpster Dive loops', () => {
  const s = createBattle({ day: DAY, hero: 'scrap' });
  const e = { block: 0, hp: 500, maxHp: 500 };
  let n = play(s, 'wrench', { enemy: e }); assert.equal(n.scrap, 2);
  n = play(s, 'void', { scrap: 5, enemy: e });
  assert.equal(n.scrap, 0); assert.equal(500 - n.enemy.hp, 4 + 15); assert.equal(n.combos, 1);
  assert.ok(500 - play(s, 'strike', { enemy: e }).enemy.hp < 19);
  n = play(s, 'shell', { scrap: 5 }); assert.equal(n.block, 10); assert.equal(n.scrap, 5);
  const dive = applyAction({ ...s, hand: ['dive'], discard: ['void'], energy: 3 }, 'c0');
  assert.deepEqual(dive.hand, ['void']); assert.equal(dive.scrap, 2);
  // the power is a real choice: HP for Scrap
  const p = applyAction(s, 'power');
  assert.equal(p.hp, s.hp - 4); assert.equal(p.scrap, 4); assert.equal(applyAction(p, 'power'), null);
});

test('Miso combos: Hex ticks, Ninth Life cashes it in and heals on a kill, power doubles it', () => {
  const s = createBattle({ day: DAY, hero: 'necro' });
  const e = { block: 0, hp: 500, maxHp: 500 };
  let n = play(s, 'curse', { enemy: e }); assert.equal(n.enemy.hex, 3);
  n = play(s, 'ninth', { enemy: { ...e, hex: 4 }, hp: 10 });
  assert.equal(500 - n.enemy.hp, 12); assert.equal(n.enemy.hex, 0); assert.equal(n.combos, 1); assert.equal(n.hp, 10);
  n = play(s, 'ninth', { enemy: { ...e, hp: 12, hex: 4 }, hp: 10, wave: 1 });
  assert.equal(n.phase, 'loot'); assert.equal(n.hp, 19);
  const tick = applyAction({ ...s, hand: [], enemy: { ...s.enemy, hex: 3, hp: 100, maxHp: 100 } }, 'end');
  assert.equal(tick.enemy.hp, 97); assert.equal(tick.enemy.hex, 2);
  assert.equal(applyAction(s, 'power'), null, 'needs Hex to double');
  const d = applyAction({ ...s, enemy: { ...s.enemy, hex: 4 } }, 'power');
  assert.equal(d.enemy.hex, 8); assert.equal(d.energy, 2);
});

test('Agent Overdue combos: IOUs compound each round and Repossession cashes them for damage and Block', () => {
  const s = createBattle({ day: DAY, hero: 'audit' });
  const e = { block: 0, hp: 500, maxHp: 500 };
  let n = play(s, 'notice', { enemy: e }); assert.equal(n.enemy.iou, 2);
  n = play(s, 'interest', { enemy: { ...e, iou: 3 } }); assert.equal(n.enemy.iou, 6);
  n = play(s, 'repo', { enemy: { ...e, iou: 5 } });
  assert.equal(500 - n.enemy.hp, 15); assert.equal(n.block, 5); assert.equal(n.enemy.iou, 0); assert.equal(n.combos, 1);
  n = play(s, 'loan'); assert.equal(n.energy, 5); // 3 + 2, loan itself is free
  assert.equal(applyAction(n, 'end').energy, 2, 'loan is paid back next turn');
  const grown = applyAction({ ...s, hand: [], enemy: { ...s.enemy, iou: 2 } }, 'end');
  assert.equal(grown.enemy.iou, 3);
});

test('executive loot: offers grow from 2 to 3 choices, all five executives appear and are playable', () => {
  const execs = ['copple', 'gillson', 'wildfin', 'buoyxton', 'lake'];
  assert.deepEqual(execs.map(id => CARDS[id].name), ['Pool Copplestone', 'Ant Gillson', 'Roary Wildfin', 'Scott Buoyxton', 'Tracy Lake']);
  const seen = new Set(), rounds = new Set();
  for (const hero of HERO_IDS) for (let i = 0; i < 12; i++) {
    let s = createBattle({ day: DAY, hero, seed: `loot${i}` });
    for (let round = 1; round <= 2; round++) {
      while (s.phase === 'battle') s = applyAction(s, scoutAction(s));
      if (s.phase !== 'loot') break;
      assert.equal(s.loot.length, round + 1);
      assert.deepEqual(legalActions(s), s.loot.map((_, k) => `l${k}`));
      assert.equal(applyAction(s, `l${s.loot.length}`), null);
      assert.equal(s.loot.filter(id => execs.includes(id)).length, round);
      const exec = s.loot.find(id => execs.includes(id));
      s.loot.filter(id => execs.includes(id)).forEach(id => seen.add(id)); rounds.add(round);
      s = applyAction(s, `l${s.loot.indexOf(exec)}`);
      assert.ok(s.deck.includes(exec));
    }
  }
  assert.deepEqual([...seen].sort(), [...execs].sort());
  assert.deepEqual([...rounds], [1, 2]);

  const s = createBattle({ day: DAY, hero: 'scrap' }), e = { block: 0, hp: 500, maxHp: 500 };
  assert.equal(500 - play(s, 'copple', { block: 4, enemy: e }).enemy.hp, 5); // (4 + 5) / 2, rounded up
  const g = applyAction({ ...s, hand: ['gillson'], draw: ['strike', 'guard'], energy: 3 }, 'c0');
  assert.equal(g.energy, 3); assert.equal(g.hand.length, 2);
  const w = play(s, 'wildfin', { enemy: { ...e, block: 20 } });
  assert.equal(500 - w.enemy.hp, 9); assert.equal(w.enemy.block, 20); assert.equal(w.hp, s.hp - 3);
  const l = play(s, 'lake', { enemy: { ...e, str: 3 } });
  assert.equal(l.block, 6); assert.equal(l.enemy.str, 0);
  const b = applyAction({ ...s, hand: ['buoyxton'], draw: ['strike'], energy: 2 }, 'c0');
  assert.equal(b.block, 8); assert.equal(b.energy, 0); assert.equal(b.hand.length, 1);
});

test('every hero faces the same foes on a day; the seed can change them', () => {
  const view = hero => { const s = createBattle({ day: DAY, hero }); return [s.order, s.enemy.id, s.enemy.intent.label]; };
  assert.deepEqual(view('scrap'), view('necro'));
  assert.deepEqual(view('scrap'), view('audit'));
  const o = seed => createBattle({ day: DAY, hero: 'scrap', seed }).order.join();
  assert.ok(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(o)).size > 1);
});

test('recycling: the draw pile reshuffles the discard so different cards come back', () => {
  let s = { ...createBattle({ day: DAY, hero: 'necro' }), hp: 9999, maxHp: 9999 };
  const seen = new Set(s.hand);
  for (let i = 0; i < 6; i++) { s = applyAction(s, 'end'); if (s.phase !== 'battle') break; s.hand.forEach(c => seen.add(c)); }
  assert.ok(seen.size >= 6);
  s = { ...s, draw: [], discard: ['curse', 'nip', 'bone'], hand: [] };
  s = applyAction({ ...s, hand: ['guard'] }, 'end');
  assert.ok(s.hand.includes('curse') || s.hand.includes('nip') || s.hand.includes('bone'));
});

test('illegal actions and replay: bad input, wrong phase, unaffordable cards, over-long and unfinished runs', () => {
  const s = createBattle({ day: DAY, hero: 'scrap' });
  for (const bad of [undefined, null, 5, '', 'c', 'c-1', 'c01', 'c9', 'c5', 'l0', 'l1', 'l2', 'C0', 'end ', 'power ', 'x']) assert.equal(applyAction(s, bad), null, String(bad));
  assert.equal(applyAction({ ...s, energy: 0 }, 'c0'), null);
  assert.equal(applyAction({ ...s, phase: 'won' }, 'end'), null);
  assert.equal(applyAction({ ...s, phase: 'lost' }, 'c0'), null);
  assert.equal(createBattle({ day: DAY, hero: 'nope' }), null);
  assert.equal(replayBattle({ day: DAY, hero: 'scrap', actions: ['end', 'zzz'] }), null);
  assert.equal(replayBattle({ day: DAY, hero: 'scrap', actions: 'end' }), null);

  const run = finish(createBattle({ day: DAY, hero: 'audit' }), planner);
  assert.ok(run.acts.length <= 160);
  assert.equal(validateBattle(DAY, 'audit', run.acts), run.s.score);
  assert.equal(validateBattle(DAY, 'audit', run.acts.slice(0, -1)), null, 'unfinished');
  assert.equal(validateBattle(DAY, 'audit', [...run.acts, 'end']), null, 'actions after the end');
  assert.equal(validateBattle(DAY, 'audit', Array(161).fill('end')), null);
  assert.equal(validateBattle(DAY, 'audit', 'end'), null);
  assert.equal(validateBattle('not-a-day', 'audit', run.acts), null);
  assert.equal(validateBattle(DAY, 'wizard', run.acts), null);
  // dying is a complete run too, and scores less than winning
  const dead = finish(createBattle({ day: DAY, hero: 'necro' }), aggro);
  assert.equal(dead.s.phase, 'lost');
  assert.ok(validateBattle(DAY, 'necro', dead.acts) < 600);
});

test('action budget: an endless stall ends the run by the 160th action', () => {
  let s = createBattle({ day: DAY, hero: 'scrap' });
  for (let i = 0; i < 160 && (s.phase === 'battle' || s.phase === 'loot'); i++) s = applyAction(s, s.phase === 'loot' ? 'l0' : 'c0') ?? applyAction(s, 'end');
  assert.equal(s.phase, 'lost');
});

test('scout: always picks a legal action, even when it loses, and is never a ranked score', () => {
  for (const hero of HERO_IDS) for (const seed of ['a', 'b', 'c']) {
    let s = createBattle({ day: DAY, hero, seed }), steps = 0;
    while ((s.phase === 'battle' || s.phase === 'loot') && steps++ < 160) {
      const a = scoutAction(s);
      assert.ok(legalActions(s).includes(a));
      s = applyAction(s, a);
      assert.ok(s);
    }
    assert.ok(['won', 'lost'].includes(s.phase));
    assert.equal(createBattle({ day: DAY, hero, seed }).seed, seed);
    assert.equal(createBattle({ day: DAY, hero }).seed, '');
  }
});

test('shareable Scout runs replay at the same score and reject inherited hero names', () => {
  const options = { day: DAY, hero: 'necro', seed: '0062731abf911b62' };
  const run = scoutBattle(options);
  assert.deepEqual(scoutBattle(options), run);
  assert.equal(replayBattle(run).score, run.score);
  assert.equal(scoutBattle({ ...options, hero: 'constructor' }), null);
  assert.equal(scoutBattle({ ...options, seed: 'invalid' }), null);
  assert.equal(validateBattle(DAY, '__proto__', ['end']), null);
});
