import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toDaily, ret, median, universeAt, computeHistory, sectorOf, zone, depthWeighted, isPeggedLike, EXCLUDE_RE, shiftDate,
} from '../scripts/lib/compute.mjs';

const DAY = 86400000;
const t0 = Date.parse('2026-01-01T00:00:00Z');
const mk = (fn, n = 120, mc = 1e6) => toDaily({
  prices: Array.from({ length: n }, (_, i) => [t0 + i * DAY, fn(i)]),
  market_caps: Array.from({ length: n }, (_, i) => [t0 + i * DAY, mc * fn(i)]),
});

test('toDaily keeps the last point of each day and skips bad prices', () => {
  const s = toDaily({ prices: [[t0, 1], [t0 + 3600e3, 2], [t0 + DAY, 0]], market_caps: [[t0, 10]] });
  assert.equal(s.size, 1);
  assert.equal(s.get('2026-01-01').p, 2);
});

test('ret uses calendar days and returns null on gaps', () => {
  const s = mk((i) => 100 + i);
  assert.equal(ret(s, '2026-01-31', 30), 130 / 100 - 1);
  assert.equal(ret(s, '2026-01-10', 30), null);
});

test('median handles even, odd, empty', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
});

test('index counts the share of the top N that beat SOL', () => {
  const sol = mk((i) => 100 * (1 + i * 0.01));                       // SOL +~30% per 30d window
  const winners = Array.from({ length: 30 }, (_, k) => ({ id: 'w' + k, sector: 'AI', series: mk((i) => 1 + i * 0.05, 120, 2e6 + k) }));
  const losers = Array.from({ length: 10 }, (_, k) => ({ id: 'l' + k, sector: 'Meme', series: mk(() => 1, 120, 3e6 + k) }));
  const h = computeHistory([...winners, ...losers], sol, { topN: 100, days: 10, endDate: '2026-04-30', minCoins: 10 });
  assert.equal(h.at(-1).index, 75);
  assert.equal(h.at(-1).n, 40);
});

test('universe is ranked by market cap on that day', () => {
  const a = { id: 'a', series: mk((i) => 1, 60, 5) }, b = { id: 'b', series: mk((i) => 1, 60, 9) };
  const u = universeAt([a, b], '2026-02-15', 1);
  assert.equal(u[0].coin.id, 'b');
});

test('sector rules give one primary sector, memes first', () => {
  assert.equal(sectorOf(['Solana Ecosystem', 'Artificial Intelligence (AI)', 'Meme']), 'Meme');
  assert.equal(sectorOf(['DePIN']), 'DePIN');
  assert.equal(sectorOf(['Solana Ecosystem']), 'Other');
});

test('exclusions catch stablecoins, LSTs, wrapped and tokenized stocks but not normal sectors', () => {
  for (const c of ['Stablecoins', 'Liquid Staking Tokens', 'Wrapped-Tokens', 'Bridged USDC', 'Tokenized Stock', 'xStocks Ecosystem']) assert.ok(EXCLUDE_RE.test(c), c);
  for (const c of ['Meme', 'DePIN', 'Artificial Intelligence (AI)', 'Decentralized Finance (DeFi)', 'Solana Ecosystem']) assert.ok(!EXCLUDE_RE.test(c), c);
});

test('pegged assets are detected by behaviour', () => {
  assert.ok(isPeggedLike(mk(() => 1.0)));
  assert.ok(!isPeggedLike(mk((i) => 1 + i * 0.02)));
});

test('zones and depth weighting', () => {
  assert.equal(zone(80), 'Long-tail season');
  assert.equal(zone(20), 'SOL season');
  assert.equal(zone(50), 'Mixed');
  assert.equal(depthWeighted([{ beatSol: true, liquidityUsd: 100 }, { beatSol: false, liquidityUsd: 300 }, { beatSol: true, liquidityUsd: null }]), 25);
});

test('shiftDate crosses months', () => {
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28');
});
