import { randomBytes } from 'node:crypto';
import { HEROES, scoutBattle } from '../site/battle.mjs';

try {
  const seed = process.argv[2] ?? randomBytes(8).toString('hex');
  const heroes = Object.keys(HEROES);
  const hero = process.argv[3] ?? heroes[parseInt(seed.slice(-2), 16) % heroes.length];
  const run = scoutBattle({ day: new Date().toISOString().slice(0, 10), hero, seed });
  if (!run) throw Error('Use a 16-digit lowercase hex seed and scrap, necro or audit.');
  const url = new URL('https://alarivan.github.io/rift-relay/');
  url.searchParams.set('scout', seed);
  url.searchParams.set('hero', hero);
  url.searchParams.set('scoutDay', run.day);
  console.log(JSON.stringify({ ...run, ranked: false, replay: url.href }, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
