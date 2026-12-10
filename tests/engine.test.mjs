import test from 'node:test';
import assert from 'node:assert/strict';
import { START, canStep, dailyBoard, scoreRoute, validateRoute } from '../site/engine.mjs';
import { scoutMap, scoutRun } from '../site/scout.mjs';

test('a daily map is shared, changes at midnight, and has a fixed tile supply', () => {
  const day = '2026-12-10';
  const board = dailyBoard(day);
  assert.deepEqual(board, dailyBoard(day));
  assert.notDeepEqual(board, dailyBoard('2026-12-11'));
  assert.equal(board[START], 'start');
  assert.deepEqual(Object.groupBy(board, kind => kind).relic, ['relic', 'relic', 'relic', 'relic']);
  assert.equal(board.length, 25);
});

test('ranked validation rejects wrapping, diagonal, repeats, short routes and malformed moves', () => {
  const day = '2026-12-10';
  assert.equal(canStep([4], 5), false);
  for (const route of [null, [12, 13, 18, 19], [12, 13, 19, 18, 17], [12, 13, 12, 11, 10], [12, '13', 18, 19, 24], [11, 12, 13, 14, 19], [12, 13, 14, 19, 24, 23, 22, 21, 20, 15]]) {
    assert.equal(validateRoute(day, route), null);
  }
  assert.equal(validateRoute(day, [12, 13, 18, 19, 24]), scoreRoute(dailyBoard(day), [12, 13, 18, 19, 24]));
});

test('chains cap at +6, voids break chains, and a full route earns +12', () => {
  const route = [12, 13, 14, 19, 24, 23, 22, 21, 20];
  const board = Array(25).fill('shard');
  board[24] = 'rift';
  assert.equal(scoreRoute(board, route), 7 + 9 + 11 - 5 + 7 + 9 + 11 + 13 + 12);
});

test('scout routes are reproducible, varied, and use a separate unranked map', () => {
  const day = '2026-12-10';
  const seed = '0011223344556677';
  const run = scoutRun(seed, day);
  assert.deepEqual(run, scoutRun(seed, day));
  assert.equal(run.route.length, 9);
  assert.equal(validateRoute(scoutMap(seed), run.route), run.score);
  assert.notDeepEqual(dailyBoard(day), dailyBoard(scoutMap(seed)));
  assert.notDeepEqual(scoutRun('0011223344556678', day).route, run.route);
  assert.throws(() => scoutRun('not-a-seed', day), /Scout seeds/);
});
