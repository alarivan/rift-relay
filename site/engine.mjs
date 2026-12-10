export const START = 12;
export const MIN_MOVES = 4;
export const MAX_MOVES = 8;
export const VERSION = 1;

export const CELLS = {
  start: { name: 'Landing pad', points: 0 },
  dust: { name: 'Star dust', points: 3 },
  shard: { name: 'Moon shard', points: 7 },
  relic: { name: 'Sun relic', points: 12 },
  rift: { name: 'Void rift', points: -5 },
};

export function dailyBoard(day) {
  let seed = 2166136261;
  for (const char of `rift-relay/v${VERSION}/${day}`) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const cells = [...Array(6).fill('dust'), ...Array(10).fill('shard'), ...Array(4).fill('relic'), ...Array(4).fill('rift')];
  for (let i = cells.length - 1; i > 0; i--) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    const j = (seed >>> 0) % (i + 1);
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  cells.splice(START, 0, 'start');
  return cells;
}

export function canStep(route, tile) {
  const last = route.at(-1);
  return route.length <= MAX_MOVES && Number.isInteger(tile) && tile >= 0 && tile < 25 &&
    !route.includes(tile) && Math.abs(last % 5 - tile % 5) + Math.abs(Math.floor(last / 5) - Math.floor(tile / 5)) === 1;
}

export function scoreRoute(board, route) {
  let score = 0, chain = 0;
  for (let i = 1; i < route.length; i++) {
    const kind = board[route[i]];
    if (kind === 'shard' || kind === 'relic') chain++;
    else chain = 0;
    score += CELLS[kind].points + Math.min(Math.max(0, chain - 1), 3) * 2;
  }
  return score + (route.length === MAX_MOVES + 1 ? 12 : 0);
}

export function validateRoute(day, route) {
  if (!Array.isArray(route) || route[0] !== START || route.length <= MIN_MOVES || route.length > MAX_MOVES + 1) return null;
  for (let i = 1; i < route.length; i++) if (!canStep(route.slice(0, i), route[i])) return null;
  return scoreRoute(dailyBoard(day), route);
}
