import { START, MAX_MOVES, VERSION, canStep, dailyBoard, scoreRoute } from './engine.mjs';

export const scoutSeedPattern = /^[0-9a-f]{16}$/;
export const scoutMap = seed => `scout/${seed}`;

export function scoutRun(seed, day) {
  if (!scoutSeedPattern.test(seed)) throw Error('Scout seeds must be 16 lowercase hex digits.');
  const board = dailyBoard(scoutMap(seed));
  let state = (Number.parseInt(seed.slice(0, 8), 16) ^ Number.parseInt(seed.slice(8), 16)) >>> 0;
  const route = [START];
  // Seeded variation, with a preference for richer tiles. Backtracking guarantees eight steps.
  const visit = () => {
    if (route.length === MAX_MOVES + 1) return true;
    const choices = [];
    const previous = scoreRoute(board, route);
    for (const tile of [route.at(-1) - 5, route.at(-1) + 1, route.at(-1) + 5, route.at(-1) - 1]) {
      if (!canStep(route, tile)) continue;
      route.push(tile);
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      const weight = scoreRoute(board, route) - previous + state / 0x1_0000_0000 * 24;
      route.pop();
      choices.push({ tile, weight });
    }
    choices.sort((a, b) => b.weight - a.weight);
    for (const { tile } of choices) {
      route.push(tile);
      if (visit()) return true;
      route.pop();
    }
    return false;
  };
  visit();
  return { pilot: 'Rift Scout', day, route, score: scoreRoute(board, route), version: VERSION, seed };
}
