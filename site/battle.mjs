// Rift Relay daily battle: a deterministic, seedable, pure turn-based card fight.
// No clocks, no Math.random: every shuffle and pick comes from the seeded stream in state.rs.
export const BATTLE_VERSION = 1;
export const MAX_ACTIONS = 160;
const ROUND_CAP = 10; // a fight not won by the end of this turn is lost
const ENRAGE_TURN = 7; // from here the foe gains +1 Strength every turn
const HAND = 5, HAND_MAX = 10, MAX_ENERGY = 3, HEAL = 6;

export const HEROES = {
  scrap: { name: 'Rivet', title: 'Scrap Gremlin', tagline: 'Hoards junk. Warranties are for other people.', combo: 'Pile up Scrap, then void the warranty for a huge hit.', power: 'Scrap Heap Special', powerText: 'Once per fight: lose 4 HP, gain 4 Scrap.', maxHp: 52 },
  necro: { name: 'Miso the Unburied', title: 'Necromancer Cat', tagline: 'Has died eight times. Is fine. Is furious.', combo: 'Stack Hex, then cash it in with Ninth Life.', power: 'Double Trouble', powerText: 'Once per fight, 1 Energy: double the foe\u2019s Hex.', maxHp: 46 },
  audit: { name: 'Agent Overdue', title: 'Cosmic Debt Collector', tagline: 'Your soul is 3 payments behind.', combo: 'Run up IOUs, then repossess them for damage and Block.', power: 'Open a Tab', powerText: 'Once per fight: foe gains 4 IOUs. Next turn, 1 less Energy.', maxHp: 46 },
};

// id: [name, cost, type, text, effect(state) -> status text]. Effects mutate a draft state.
const gain = (s, n) => { s.scrap = Math.min(12, s.scrap + n); };
const hex = (s, n) => { s.enemy.hex = Math.min(15, s.enemy.hex + n); };
const iou = (s, n) => { s.enemy.iou = Math.min(15, s.enemy.iou + n); };
const hit = (s, n) => { const e = s.enemy, b = Math.min(e.block, n); e.block -= b; e.hp -= n - b; return n; };
const heal = (s, n) => { s.hp = Math.min(s.maxHp, s.hp + n); };
const draw = (s, n) => {
  for (let i = 0; i < n && s.hand.length < HAND_MAX; i++) {
    if (!s.draw.length) { if (!s.discard.length) return; s.draw = shuffle(s, s.discard); s.discard = []; }
    s.hand.push(s.draw.pop());
  }
};
const recall = s => {
  if (!s.discard.length || s.hand.length >= HAND_MAX) return 'nothing';
  const id = s.discard.pop(); s.hand.push(id); return CARDS[id].name;
};

const DEFS = {
  strike: ['Strike', 1, 'attack', 'Deal 6.', s => `Strike for ${hit(s, 6)}.`],
  guard: ['Guard', 1, 'skill', 'Gain 5 Block.', s => { s.block += 5; return 'Guarded: +5 Block.'; }],
  haymaker: ['Haymaker of Regret', 2, 'attack', 'Deal 13.', s => `Haymaker for ${hit(s, 13)}.`],
  tower: ['Tower of Chairs', 2, 'skill', 'Gain 13 Block.', s => { s.block += 13; return 'Built a chair fort: +13 Block.'; }],
  snack: ['Second Breakfast', 1, 'skill', 'Heal 6. Draw 1.', s => { heal(s, 6); draw(s, 1); return 'Snack time: +6 HP.'; }],
  coffee: ['Cursed Coffee', 0, 'trick', 'Draw 2. Lose 2 HP.', s => { s.hp -= 2; draw(s, 2); return 'Jittery: drew 2, lost 2 HP.'; }],
  sludge: ['Sludge', 0, 'trick', 'Gain 1 Block. Squelch.', s => { s.block += 1; return 'Squelch. +1 Block.'; }],
  invoice: ['Moon Invoice', 0, 'trick', 'Lose 2 HP. Draw 1.', s => { s.hp -= 2; draw(s, 1); return 'Paid a Moon Invoice: -2 HP.'; }],

  // SupaBass: Pond Brawl executives, offered as loot to every hero
  copple: ['Pool Copplestone', 1, 'attack', 'Gain 5 Block. Deal damage equal to half your Block (round up).', s => {
    s.block += 5; return `Pool Copplestone cannonballs for ${hit(s, Math.ceil(s.block / 2))}, +5 Block.`;
  }],
  gillson: ['Ant Gillson', 1, 'trick', 'Draw 2. +1 Energy.', s => { s.energy++; draw(s, 2); return 'Ant Gillson colonies: drew 2, Energy refunded.'; }],
  wildfin: ['Roary Wildfin', 1, 'attack', 'Deal 9, ignoring Block. Lose 3 HP.', s => { s.hp -= 3; s.enemy.hp -= 9; return 'Roary Wildfin chomps for 9 through Block, -3 HP.'; }],
  buoyxton: ['Scott Buoyxton', 0, 'skill', 'Spend all unused Energy: gain 4 Block each. If 2+, draw 1.', s => {
    const k = s.energy; s.energy = 0; s.block += 4 * k; if (k >= 2) draw(s, 1);
    return k ? `Scott Buoyxton balanced the books: ${k} Energy into ${4 * k} Block.` : 'Scott Buoyxton found no budget to spend.';
  }],

  lake: ['Tracy Lake', 1, 'skill', 'Legal Loophole: gain 6 Block. Foe loses all Strength.', s => {
    const k = s.enemy.str; s.enemy.str = 0; s.block += 6;
    return k ? `Tracy Lake found a loophole: +6 Block, foe loses ${k} Strength.` : 'Tracy Lake files a clean brief: +6 Block.';
  }],

  // Rivet: Scrap
  wrench: ['Wrench Throw', 1, 'attack', 'Deal 5. +2 Scrap.', s => { gain(s, 2); return `Wrench for ${hit(s, 5)}, +2 Scrap.`; }],
  duct: ['Duct Tape Armor', 1, 'skill', 'Gain 5 Block. +1 Scrap.', s => { s.block += 5; gain(s, 1); return 'Taped up: +5 Block, +1 Scrap.'; }],
  dive: ['Dumpster Dive', 1, 'skill', '+2 Scrap. Return your last discard to hand.', s => { gain(s, 2); return `Dove in: +2 Scrap, found ${recall(s)}.`; }],
  void: ['Warranty Void', 2, 'attack', 'Spend all Scrap: deal 4 + 3 per Scrap.', s => {
    const k = s.scrap; s.scrap = 0; if (k >= 4) s.combos++;
    return `WARRANTY VOID! ${k} Scrap for ${hit(s, 4 + 3 * k)}.`;
  }],
  shell: ['Scrap Shell', 1, 'skill', 'Gain Block equal to 2x Scrap. Keep Scrap.', s => { s.block += 2 * s.scrap; if (s.scrap >= 4) s.combos++; return `Scrap Shell: +${2 * s.scrap} Block.`; }],
  rig: ['Rube Goldberg', 0, 'trick', '+3 Scrap. Lose 3 HP.', s => { s.hp -= 3; gain(s, 3); return 'It works! Mostly. +3 Scrap, -3 HP.'; }],
  chop: ['Chop Shop', 1, 'skill', 'Spend 3 Scrap: draw 3. Otherwise draw 1.', s => {
    const ok = s.scrap >= 3; if (ok) s.scrap -= 3; draw(s, ok ? 3 : 1); return ok ? 'Chopped 3 Scrap into 3 cards.' : 'Scraped by: drew 1.';
  }],
  rocket: ['Rocket Chair', 1, 'attack', 'Deal 2 + Scrap. Keep Scrap.', s => { if (s.scrap >= 4) s.combos++; return `Rocket Chair for ${hit(s, 2 + s.scrap)}.`; }],
  bonanza: ['Loose Bolt Bonanza', 1, 'attack', 'Hit twice for 4. +1 Scrap per hit.', s => { gain(s, 2); return `Bolts for ${hit(s, 4) + hit(s, 4)}, +2 Scrap.`; }],

  // Miso: Hex
  curse: ['Cursed Hairball', 1, 'skill', '+3 Hex.', s => { hex(s, 3); return 'Hacked up a curse: +3 Hex.'; }],
  nip: ['Nibble of Doom', 1, 'attack', 'Deal 4. +1 Hex.', s => { hex(s, 1); return `Nibble for ${hit(s, 4)}, +1 Hex.`; }],
  bone: ['Cardboard Crypt', 1, 'skill', 'Gain 5 Block. +1 Hex.', s => { s.block += 5; hex(s, 1); return 'Hid in a box: +5 Block, +1 Hex.'; }],
  ninth: ['Ninth Life', 2, 'attack', 'Spend all Hex: deal 3 per Hex. If it kills, heal 9.', s => {
    const k = s.enemy.hex; s.enemy.hex = 0; if (k >= 4) s.combos++;
    const d = hit(s, 3 * k); if (s.enemy.hp <= 0) heal(s, 9);
    return `NINTH LIFE! ${k} Hex for ${d}${s.enemy.hp <= 0 ? ', +9 HP' : ''}.`;
  }],
  raise: ['Dig Up Fluffy', 1, 'skill', '+1 Hex. Return your last discard to hand.', s => { hex(s, 1); return `Dug up ${recall(s)}, +1 Hex.`; }],
  plague: ['Sneeze of Plague', 1, 'attack', 'Deal 3. +2 Hex.', s => { hex(s, 2); return `Sneeze for ${hit(s, 3)}, +2 Hex.`; }],
  purr: ['Death Purr', 0, 'trick', '+1 Hex. Gain 3 Block.', s => { hex(s, 1); s.block += 3; return 'Purr: +1 Hex, +3 Block.'; }],
  scratch: ['Grave Scratch', 1, 'attack', 'Deal 2 + Hex. Keep Hex.', s => { if (s.enemy.hex >= 4) s.combos++; return `Scratch for ${hit(s, 2 + s.enemy.hex)}.`; }],
  zoomies: ['3AM Zoomies', 0, 'trick', 'Your next paid card costs 0.', s => { s.free++; return 'ZOOMIES! Next paid card is free.'; }],
  catnap: ['Coffin Catnap', 1, 'skill', 'Gain 7 Block. +1 Hex.', s => { s.block += 7; hex(s, 1); return 'Napped in a coffin: +7 Block, +1 Hex.'; }],

  // Agent Overdue: IOUs
  notice: ['Final Notice', 1, 'attack', 'Deal 4. Foe gains 2 IOUs.', s => { iou(s, 2); return `Notice for ${hit(s, 4)}, +2 IOUs.`; }],
  ledger: ['Cook the Books', 1, 'skill', 'Gain 4 Block. +1 IOU. Draw 1.', s => { s.block += 4; iou(s, 1); draw(s, 1); return 'Books cooked: +4 Block, +1 IOU, drew 1.'; }],
  repo: ['Repossession', 2, 'attack', 'Spend all IOUs: deal 3 and gain 1 Block per IOU.', s => {
    const k = s.enemy.iou; s.enemy.iou = 0; s.block += k; if (k >= 4) s.combos++;
    return `REPOSSESSED! ${k} IOUs: ${hit(s, 3 * k)} damage, +${k} Block.`;
  }],
  interest: ['Compound Interest', 1, 'skill', 'Double the foe\u2019s IOUs (at least +2).', s => { const k = s.enemy.iou; iou(s, Math.max(2, k)); return `Interest! IOUs ${k} -> ${s.enemy.iou}.`; }],
  loan: ['Predatory Loan', 0, 'trick', '+2 Energy. Next turn, 1 less Energy.', s => { s.energy += 2; s.debt++; return 'Took a loan: +2 Energy now, -1 next turn.'; }],
  audit: ['Surprise Audit', 2, 'attack', 'Deal 8. Foe gains 3 IOUs.', s => { iou(s, 3); return `Audit for ${hit(s, 8)}, +3 IOUs.`; }],
  writeoff: ['Tax Write-Off', 1, 'skill', 'Spend 3 IOUs: gain 10 Block. Otherwise gain 4.', s => {
    const ok = s.enemy.iou >= 3; if (ok) { s.enemy.iou -= 3; s.combos++; } s.block += ok ? 10 : 4; return `Wrote it off: +${ok ? 10 : 4} Block.`;
  }],
  lien: ['Cosmic Lien', 1, 'skill', 'Foe gains 4 IOUs.', s => { iou(s, 4); return 'Slapped a lien: +4 IOUs.'; }],
  shred: ['Shred Evidence', 0, 'trick', '+1 IOU. Return your last discard to hand.', s => { iou(s, 1); return `Shredded and recovered ${recall(s)}, +1 IOU.`; }],
  takeover: ['Hostile Takeover', 1, 'attack', 'Deal 5 + IOUs. Keep IOUs.', s => { if (s.enemy.iou >= 4) s.combos++; return `Takeover for ${hit(s, 5 + s.enemy.iou)}.`; }],
};

export const CARDS = Object.fromEntries(Object.entries(DEFS).map(([id, [name, cost, type, text]]) => [id, { name, cost, type, text }]));

const DECKS = {
  scrap: ['strike', 'strike', 'guard', 'guard', 'wrench', 'wrench', 'duct', 'duct', 'dive', 'void'],
  necro: ['strike', 'strike', 'guard', 'guard', 'curse', 'curse', 'nip', 'bone', 'ninth', 'raise'],
  audit: ['strike', 'strike', 'guard', 'guard', 'notice', 'notice', 'ledger', 'repo', 'interest', 'loan'],
};
const HERO_LOOT = {
  scrap: ['shell', 'rig', 'chop', 'rocket', 'bonanza'],
  necro: ['plague', 'purr', 'scratch', 'zoomies', 'catnap'],
  audit: ['audit', 'writeoff', 'lien', 'shred', 'takeover'],
};
const NEUTRAL_LOOT = ['haymaker', 'tower', 'snack', 'coffee'];
const EXECS = ['copple', 'gillson', 'wildfin', 'buoyxton', 'lake']; // loot 1 offers one of these, loot 2 offers two

const m = (k, n, v, extra) => ({ k, n, v, ...extra });
const FOES = {
  gloop: { name: 'Sir Gloop', line: 'Knighted by a puddle. Takes it very seriously.', hp: 38, moves: [m('attack', 'Slime Slap', 9), m('junk', 'Goop Splat', 5, { card: 'sludge' }), m('guard', 'Jelly Jiggle', 8), m('attack', 'Belly Flop', 14)] },
  mimic: { name: 'The Mimic HR Dept.', line: 'Looks like a chest. Is a mandatory meeting.', hp: 46, moves: [m('guard', 'Mandatory Fun', 9), m('jinx', 'Exit Interview', 8), m('attack', 'Performance Review', 13), m('multi', 'Passive-Aggressive Email', 4, { hits: 3 })] },
  duke: { name: 'Duke of Grudge', line: 'Remembers every slight since 1347.', hp: 54, moves: [m('rage', 'Hold a Grudge', 2), m('attack', 'Petty Slap', 8), m('multi', 'Both Barrels of Spite', 6, { hits: 2 }), m('attack', 'Old Wound', 14)] },
  moon: { name: 'The Moon Landlord', line: 'Rent is due. Rent has always been due.', hp: 80, moves: [m('attack', 'Rent Increase', 11), m('junk', 'Eviction Notice', 7, { card: 'invoice' }), m('guard', 'Gravity Deposit', 12), m('multi', 'Tidal Late Fees', 5, { hits: 3 }), m('attack', 'Full Moon Foreclosure', 22)] },
};
export const MONSTERS = Object.fromEntries(Object.entries(FOES).map(([id, f]) => [id, { name: f.name, line: f.line }]));

// ---- seeded randomness ----
function hash(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
function rand(s) { // mulberry32 over s.rs
  let t = (s.rs = (s.rs + 0x6D2B79F5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(s, a) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand(s) * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---- fight flow ----
const intentOf = (e, turn) => {
  const mv = e.moves[(e.off + turn - 1) % e.moves.length];
  const v = mv.k === 'guard' || mv.k === 'rage' ? mv.v : mv.v + e.str;
  const hits = mv.hits ?? 1;
  const label = { attack: `${mv.n}: ${v} dmg`, multi: `${mv.n}: ${v}x${hits} dmg`, junk: `${mv.n}: ${v} dmg + junk card`, jinx: `${mv.n}: ${v} dmg, you lose 1 Energy next turn`, guard: `${mv.n}: foe gains ${v} Block`, rage: `${mv.n}: foe gains ${v} Strength` }[mv.k];
  return { kind: mv.k, value: v, label, hits, card: mv.card, name: mv.n };
};

function startTurn(s) {
  s.turn++; s.tt++;
  if (s.turn >= ENRAGE_TURN) s.enemy.str++;
  s.block = 0; s.free = 0;
  s.energy = Math.max(1, s.maxEnergy - s.debt); s.debt = 0;
  s.enemy.intent = intentOf(s.enemy, s.turn);
  draw(s, HAND);
}

function startFight(s) {
  const id = s.order[s.wave - 1], f = FOES[id];
  s.enemy = { id, hp: f.hp, maxHp: f.hp, block: 0, intent: null, hex: 0, iou: 0, str: 0, off: s.offs[s.wave - 1] % f.moves.length, moves: f.moves };
  s.draw = shuffle(s, s.deck); s.discard = []; s.hand = [];
  s.scrap = 0; s.debt = 0; s.pu = false; s.turn = 0;
  startTurn(s);
}

const canPower = s => s.phase === 'battle' && !s.pu && (s.hero === 'scrap' ? s.hp > 4 : s.hero === 'necro' ? s.energy >= 1 && s.enemy.hex > 0 : true);

const hurt = (s, n) => { const b = Math.min(s.block, n); s.block -= b; s.hp -= n - b; return [n - b, b]; };

function enemyTurn(s) {
  const e = s.enemy, i = e.intent; let msg = '';
  e.block = 0;
  if (e.hex) { e.hp -= e.hex; msg += `Hex ticks for ${e.hex}. `; e.hex--; if (e.hp <= 0) return msg; }
  if (e.iou) e.iou = Math.min(15, e.iou + 1);
  let lost = 0, blocked = 0;
  if (['attack', 'multi', 'junk', 'jinx'].includes(i.kind)) for (let h = 0; h < i.hits; h++) { const [l, b] = hurt(s, i.value); lost += l; blocked += b; }
  if (i.kind === 'guard') e.block += i.value;
  if (i.kind === 'rage') e.str += i.value;
  if (i.kind === 'junk') s.discard.push(i.card);
  if (i.kind === 'jinx') s.debt++;
  return msg + `${i.name}! ` + (lost + blocked ? `Blocked ${blocked}, took ${lost}.` : '');
}

function pickLoot(s) {
  const pool = [...HERO_LOOT[s.hero], ...NEUTRAL_LOOT];
  const out = [pool[Math.floor(rand(s) * pool.length)]], execs = [...EXECS];
  for (let i = 0; i < s.wave; i++) out.push(execs.splice(Math.floor(rand(s) * execs.length), 1)[0]);
  return out;
}

function score(s) {
  const e = s.enemy, won = s.phase === 'won';
  let v = s.kills * 140 + Math.min(100, s.combos * 20);
  if (won) v += 220 + Math.round(200 * s.hp / s.maxHp) + Math.max(0, 100 - Math.max(0, s.tt - 15) * 8);
  else if (s.phase !== 'loot') v += Math.round(120 * (1 - Math.max(0, e.hp) / e.maxHp));
  return Math.max(0, Math.min(1000, v));
}

function settle(s) {
  if (s.phase === 'battle') {
    if (s.hp <= 0) { s.hp = 0; s.phase = 'lost'; s.status = `${s.status} You are dead. ${HEROES[s.hero].name} will be back tomorrow.`; }
    else if (s.enemy.hp <= 0) {
      s.enemy.hp = 0; s.kills++; s.hand = [];
      if (s.wave === 3) { s.phase = 'won'; s.status = `${s.status} ${FOES[s.enemy.id].name} is defeated. The rift is rent-free!`; }
      else { s.phase = 'loot'; s.loot = pickLoot(s); s.status = `${s.status} ${FOES[s.enemy.id].name} falls. Choose your loot.`; }
    } else if (s.turn >= ROUND_CAP && s.ended) { s.phase = 'lost'; s.status = `${s.status} Out of time: the fight dragged on and you were evicted.`; }
  }
  if (s.n >= MAX_ACTIONS && (s.phase === 'battle' || s.phase === 'loot')) { s.phase = 'lost'; s.status = 'Union break: the shift is over.'; }
  delete s.ended;
  if (s.phase !== 'loot') s.loot = [];
  s.counters = {
    ...(s.hero === 'scrap' ? { Scrap: s.scrap } : s.hero === 'necro' ? { Hex: s.enemy.hex } : { IOUs: s.enemy.iou }),
    ...(s.enemy.str ? { 'Foe Strength': s.enemy.str } : {}),
    ...(s.debt ? { 'Energy Debt': s.debt } : {}), ...(s.free ? { Free: s.free } : {}),
    'Rounds Left': Math.max(0, ROUND_CAP - s.turn), Draw: s.draw.length, Discard: s.discard.length,
  };
  s.powerAvailable = canPower(s);
  s.score = score(s);
  return s;
}

export function createBattle({ day, hero, seed } = {}) {
  if (typeof hero !== 'string' || !Object.hasOwn(HEROES, hero) || typeof day !== 'string') return null;
  const s = {
    day, hero, seed: seed ?? '', hp: HEROES[hero].maxHp, maxHp: HEROES[hero].maxHp, block: 0, energy: 0, maxEnergy: MAX_ENERGY,
    turn: 0, wave: 1, hand: [], enemy: null, powerAvailable: false, phase: 'battle', loot: [], status: '', counters: {}, score: 0, kills: 0, combos: 0,
    deck: [...DECKS[hero]], draw: [], discard: [], rs: hash(`rift-battle/v${BATTLE_VERSION}/${day}/${hero}/${seed ?? ''}`),
    scrap: 0, debt: 0, free: 0, pu: false, tt: 0, n: 0, order: [], offs: [],
  };
  // Foes come from a hero-independent stream so every hero faces the same day; only shoe/shuffles and loot are hero-specific.
  const foe = { rs: hash(`rift-battle/v${BATTLE_VERSION}/foes/${day}/${seed ?? ''}`) };
  s.order = [...shuffle(foe, ['gloop', 'mimic', 'duke']).slice(0, 2), 'moon'];
  s.offs = [0, 1, 2].map(() => Math.floor(rand(foe) * 60));
  startFight(s);
  s.status = `${HEROES[hero].name} vs ${FOES[s.order[0]].name}. ${FOES[s.order[0]].line}`;
  return settle(s);
}

export function applyAction(state, action) {
  if (typeof action !== 'string' || !state) return null;
  const s = structuredClone(state);
  if (s.phase === 'loot') {
    const k = /^l(0|[1-9]\d*)$/.exec(action)?.[1];
    if (k === undefined || +k >= s.loot.length) return null;
    const id = s.loot[k];
    s.deck.push(id); heal(s, HEAL); s.wave++; s.phase = 'battle';
    startFight(s);
    s.status = `Took ${CARDS[id].name}, healed ${HEAL}. Next: ${FOES[s.enemy.id].name}. ${FOES[s.enemy.id].line}`;
  } else if (s.phase === 'battle') {
    if (action === 'power') {
      if (!canPower(s)) return null;
      s.pu = true;
      if (s.hero === 'scrap') { s.hp -= 4; gain(s, 4); s.status = 'Scrap Heap Special: -4 HP, +4 Scrap.'; }
      else if (s.hero === 'necro') { s.energy--; hex(s, s.enemy.hex); s.status = `Double Trouble: Hex is now ${s.enemy.hex}.`; }
      else { iou(s, 4); s.debt++; s.status = 'Opened a Tab: +4 IOUs. Next turn, 1 less Energy.'; }
    } else if (action === 'end') {
      s.discard.push(...s.hand); s.hand = [];
      s.status = enemyTurn(s);
      if (s.hp > 0 && s.enemy.hp > 0) { if (s.turn < ROUND_CAP) startTurn(s); else s.ended = true; }
    } else {
      const i = /^c(0|[1-9]\d*)$/.exec(action)?.[1];
      if (i === undefined || +i >= s.hand.length) return null;
      const id = s.hand[+i], paid = !s.free || !CARDS[id].cost ? CARDS[id].cost : 0;
      if (paid > s.energy) return null;
      if (CARDS[id].cost && !paid) s.free--;
      s.energy -= paid; s.hand.splice(+i, 1);
      s.status = DEFS[id][4](s);
      s.discard.push(id);
    }
  } else return null;
  s.n++;
  return settle(s);
}

export function replayBattle({ day, hero, seed, actions } = {}) {
  if (!Array.isArray(actions) || actions.length > MAX_ACTIONS) return null;
  let s = createBattle({ day, hero, seed });
  for (const a of actions) if (!s || !(s = applyAction(s, a))) return null;
  return s;
}

export function validateBattle(day, hero, actions) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const s = replayBattle({ day, hero, actions });
  return s && (s.phase === 'won' || s.phase === 'lost') ? s.score : null;
}

export const legalActions = s => {
  if (s.phase === 'loot') return s.loot.map((_, i) => `l${i}`);
  if (s.phase !== 'battle') return [];
  const out = s.hand.flatMap((id, i) => ((s.free && CARDS[id].cost ? 0 : CARDS[id].cost) <= s.energy ? [`c${i}`] : []));
  if (s.powerAvailable) out.push('power');
  return [...out, 'end'];
};

// Greedy one-ply tactic for the in-app scout (unranked): scores each legal action's resulting board.
const worth = s => {
  if (s.phase === 'won' || s.phase === 'loot') return 1e4;
  if (s.phase === 'lost') return -1e4;
  const e = s.enemy, i = e.intent, threat = ['attack', 'junk', 'jinx'].includes(i.kind) ? i.value : i.kind === 'multi' ? i.value * i.hits : 0;
  return 2 * (s.hp + Math.min(s.block, threat)) - e.hp - e.block / 2 + 0.8 * s.scrap + 1.2 * e.hex + 1.5 * e.iou;
};
export function scoutAction(s) {
  const legal = legalActions(s);
  if (s.phase === 'loot') return 'l0';
  let best = null, top = -Infinity;
  for (const a of legal) { const v = worth(applyAction(s, a)) - (a === 'end' ? 0.01 : 0); if (v > top) { top = v; best = a; } }
  return best;
}

export function scoutBattle({ day, hero, seed }) {
  if (typeof seed !== 'string' || !/^[0-9a-f]{16}$/.test(seed)) return null;
  let state = createBattle({ day, hero, seed });
  if (!state) return null;
  const actions = [];
  while (state.phase === 'battle' || state.phase === 'loot') {
    const action = scoutAction(state);
    actions.push(action);
    state = applyAction(state, action);
  }
  return { mode: 'battle', pilot: 'Snag the Scout', day, hero, seed, version: BATTLE_VERSION, score: state.score, actions };
}
