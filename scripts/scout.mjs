import { randomBytes } from 'node:crypto';
import { dailyBoard } from '../site/engine.mjs';
import { scoutMap, scoutRun } from '../site/scout.mjs';

try {
  const seed = process.argv[2] ?? randomBytes(8).toString('hex');
  const run = scoutRun(seed, new Date().toISOString().slice(0, 10));
  const url = new URL('https://alarivan.github.io/rift-relay/');
  url.searchParams.set('scout', seed);
  console.log(JSON.stringify({ mode: 'exhibition', ranked: false, board: dailyBoard(scoutMap(seed)), replay: url.href, ...run }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
