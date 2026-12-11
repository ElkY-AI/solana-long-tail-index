// Writes SYNTHETIC sample responses to ./fixtures so the app can be built and tested without an API key.
// These numbers are random and are not market data. The page shows a "Sample data" banner when built from them.
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fixtureName } from './lib/cg.mjs';

const dir = 'fixtures';
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
const put = (path, query, body) => writeFile(join(dir, fixtureName(path, query)), JSON.stringify(body));

let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const fakeMint = () => Array.from({ length: 44 }, () => B58[Math.floor(rand() * 58)]).join('');

const DAY = 86400000;
const today = Math.floor(Date.now() / DAY) * DAY;
const days = 366;
const sectorCats = {
  Meme: ['Meme', 'Solana Meme'], AI: ['Artificial Intelligence (AI)', 'AI Agents'], DePIN: ['DePIN'],
  DeFi: ['Decentralized Finance (DeFi)', 'Decentralized Exchange (DEX)'], Gaming: ['Gaming (GameFi)'],
  Infra: ['Oracle'], RWA: ['Real World Assets (RWA)'],
};
const sectorNames = Object.keys(sectorCats);

// A shared market factor plus a sector factor plus noise, so rotation shows up.
const market = [], sectorF = Object.fromEntries(sectorNames.map((s) => [s, []]));
for (let i = 0; i < days; i++) {
  market.push(gauss() * 0.035 + 0.0004);
  for (const s of sectorNames) sectorF[s].push(gauss() * 0.02 + Math.sin(i / 40 + s.length) * 0.004);
}
const series = (p0, beta, sector, vol, mc0) => {
  let p = p0; const prices = [], mcs = [], vols = [];
  for (let i = 0; i < days; i++) {
    const r = beta * market[i] + (sector ? sectorF[sector][i] : 0) + gauss() * vol;
    p *= Math.exp(r);
    const t = today - (days - 1 - i) * DAY;
    prices.push([t, p]); mcs.push([t, p * (mc0 / p0)]); vols.push([t, p * (mc0 / p0) * 0.05]);
  }
  return { prices, market_caps: mcs, total_volumes: vols };
};

const markets = [];
await put('/coins/solana/market_chart', { vs_currency: 'usd', days: 365, interval: 'daily' }, series(150, 1, null, 0, 8e10));
const N = 250;
for (let i = 0; i < N; i++) {
  const id = `sample-token-${i + 1}`;
  const stable = i % 37 === 5;
  const sector = sectorNames[Math.floor(rand() * sectorNames.length)];
  const mc0 = 5e9 / Math.pow(i + 1, 1.1);
  const mint = fakeMint();
  markets.push({ id, symbol: `S${i + 1}`, name: `Sample Token ${i + 1}`, image: '', market_cap: mc0 });
  await put(`/coins/${id}`, { localization: false, tickers: false, market_data: false, community_data: false, developer_data: false, sparkline: false }, {
    id, categories: stable ? ['Stablecoins', 'Solana Ecosystem'] : [...sectorCats[sector], 'Solana Ecosystem'],
    platforms: { solana: mint }, asset_platform_id: i % 23 === 7 ? 'ethereum' : 'solana',
  });
  const ch = stable ? series(1, 0, null, 0.001, mc0) : series(1 + rand() * 5, 1.1 + rand() * 0.6, sector, 0.03 + rand() * 0.03, mc0);
  await put(`/coins/${id}/market_chart`, { vs_currency: 'usd', days: 365, interval: 'daily' }, ch);
  const liq = mc0 * (0.002 + rand() * 0.06);
  await writeFile(join(dir, `onchain_token_${mint}.json`), JSON.stringify({
    id: `solana_${mint}`, type: 'token',
    attributes: { address: mint, symbol: `S${i + 1}`, total_reserve_in_usd: String(liq), volume_usd: { h24: String(liq * rand() * 2) } },
  }));
}
markets.sort((a, b) => b.market_cap - a.market_cap);
await put('/coins/markets', { vs_currency: 'usd', category: 'solana-ecosystem', order: 'market_cap_desc', per_page: 250, page: 1 }, markets);
await put('/coins/markets', { vs_currency: 'usd', category: 'solana-ecosystem', order: 'market_cap_desc', per_page: 250, page: 2 }, []);
console.log(`Wrote synthetic sample fixtures for ${N} tokens to ./${dir}`);
