// Builds site/data/latest.json and site/badge.svg from the CoinGecko API.
//   Live:    CG_API_KEY=... node scripts/build.mjs
//   Offline: node scripts/build.mjs --fixtures fixtures   (synthetic sample data, clearly marked as such on the page)
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createClient } from './lib/cg.mjs';
import {
  toDaily, ret, isPeggedLike, universeAt, computeHistory, sectorRotation, sectorOf,
  depthWeighted, writeNote, zone, EXCLUDE_RE, LOOKBACK,
} from './lib/compute.mjs';

// Load .env if present (local runs only; in GitHub Actions the key comes from a secret).
try {
  for (const line of (await readFile('.env', 'utf8')).split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
} catch {}

const argv = process.argv.slice(2);
const fixturesDir = argv.includes('--fixtures') ? argv[argv.indexOf('--fixtures') + 1] : null;
const apiKey = process.env.CG_API_KEY;
const plan = (process.env.CG_PLAN || 'pro').toLowerCase();
const TOP_N = Number(process.env.TOP_N) || 100;
const CANDIDATES = Math.min(500, Math.round(TOP_N * 5)); // many coins in the category are bridged from other chains, so fetch extra

if (!fixturesDir && (!apiKey || apiKey === 'your-key-here')) {
  console.error('Missing CG_API_KEY. Copy .env.example to .env and add your CoinGecko key, or run "npm run sample" for offline sample data.');
  process.exit(1);
}

const cg = createClient({ apiKey, plan, fixturesDir });
const log = (...a) => console.log(...a);

// 1. Candidate tokens: CoinGecko's Solana Ecosystem category, by market cap.
log(`Fetching the top ${CANDIDATES} coins in the Solana Ecosystem category...`);
const markets = [];
for (let page = 1; markets.length < CANDIDATES; page++) {
  const per = Math.min(250, CANDIDATES - markets.length);
  const batch = (await cg.get('/coins/markets', {
    vs_currency: 'usd', category: 'solana-ecosystem', order: 'market_cap_desc', per_page: per, page,
  })) || [];
  markets.push(...batch);
  if (batch.length < per) break;
}
if (!markets.length) throw new Error('No market data returned for category solana-ecosystem.');

const SKIP_IDS = new Set(['solana', 'wrapped-solana']);
const coins = [];
const excluded = [];
for (const m of markets) {
  if (SKIP_IDS.has(m.id)) continue;
  // 2. Categories + Solana mint address for each coin.
  const d = await cg.get(`/coins/${m.id}`, {
    localization: false, tickers: false, market_data: false, community_data: false, developer_data: false, sparkline: false,
  });
  if (!d) continue;
  const mint = d.platforms?.solana || d.detail_platforms?.solana?.contract_address || '';
  const cats = (d.categories || []).filter(Boolean);
  if (!mint) { excluded.push({ id: m.id, why: 'no Solana mint' }); continue; }
  // Solana-native only: the coin's home chain must be Solana, not a bridged copy of a token from another chain.
  if (d.asset_platform_id !== 'solana') { excluded.push({ id: m.id, why: `home chain: ${d.asset_platform_id || 'own chain'}` }); continue; }
  const bad = cats.find((c) => EXCLUDE_RE.test(c));
  if (bad) { excluded.push({ id: m.id, why: bad }); continue; }
  coins.push({ id: m.id, symbol: (m.symbol || '').toUpperCase(), name: m.name, image: m.image, mint, categories: cats, sector: sectorOf(cats) });
}
log(`  ${coins.length} Solana tokens kept, ${excluded.length} excluded (not Solana-native, stablecoins, LSTs, wrapped, tokenized stocks).`);

// 3. Daily price + market cap history (365 days works on every plan, including the free Demo plan).
log('Fetching 365 days of daily history for SOL and each token...');
const chart = (id) => cg.get(`/coins/${id}/market_chart`, { vs_currency: 'usd', days: 365, interval: 'daily' });
const sol = toDaily(await chart('solana'));
if (sol.size < 60) throw new Error('Not enough SOL history returned.');
for (const c of coins) c.series = toDaily(await chart(c.id));
const usable = coins.filter((c) => c.series.size >= LOOKBACK + 1 && !isPeggedLike(c.series));
log(`  ${usable.length} tokens have enough history.`);

const endDate = [...sol.keys()].sort().at(-1);
const history = computeHistory(usable, sol, { topN: TOP_N, endDate });
if (!history.length) throw new Error('Could not compute the index: too few tokens with history.');
const now = history.at(-1);

// 4. Onchain depth on Solana: total DEX liquidity and 24h DEX volume per mint (CoinGecko onchain / GeckoTerminal data).
const uNow = universeAt(usable, now.date, TOP_N);
const mints = uNow.map((x) => x.coin.mint);
const depth = new Map();
log(`Fetching Solana DEX liquidity for ${mints.length} mints...`);
for (let i = 0; i < mints.length; i += cg.maxMulti) {
  const chunk = mints.slice(i, i + cg.maxMulti);
  const res = await cg.get(`/onchain/networks/solana/tokens/multi/${chunk.join(',')}`);
  for (const t of res?.data || []) {
    const a = t.attributes || {};
    depth.set(a.address, {
      liquidityUsd: a.total_reserve_in_usd != null ? Number(a.total_reserve_in_usd) : null,
      dexVol24h: a.volume_usd?.h24 != null ? Number(a.volume_usd.h24) : null,
      launchpad: a.launchpad_details ? true : false,
    });
  }
}

const solRet7 = ret(sol, now.date, 7);
const rows = uNow.map((x, i) => {
  const c = x.coin;
  const dpt = depth.get(c.mint) || {};
  const r7 = ret(c.series, now.date, 7);
  return {
    rank: i + 1, id: c.id, symbol: c.symbol, name: c.name, image: c.image, sector: c.sector, mint: c.mint,
    marketCap: x.mc, r30: x.r, rel30: x.r - now.solRet, r7, rel7: r7 !== null && solRet7 !== null ? r7 - solRet7 : null,
    beatSol: x.r > now.solRet,
    liquidityUsd: dpt.liquidityUsd ?? null, dexVol24h: dpt.dexVol24h ?? null,
    liqToMcap: dpt.liquidityUsd != null && x.mc ? dpt.liquidityUsd / x.mc : null,
    fromLaunchpad: dpt.launchpad || false,
  };
});

const sectors = sectorRotation(usable, sol, { topN: TOP_N, endDate: now.date });
const depthIndex = depthWeighted(rows);
const note = writeNote({ history, sectors, rows, depthIndex });

const out = {
  generatedAt: new Date().toISOString(),
  sample: Boolean(fixturesDir),
  topN: TOP_N,
  lookbackDays: LOOKBACK,
  latest: { ...now, zone: zone(now.index), depthIndex, solPrice: sol.get(now.date)?.p ?? null },
  note,
  history,
  sectors,
  rows,
  excludedCount: excluded.length,
  api: { calls: cg.stats.calls, endpoints: [...cg.stats.endpoints].sort(), plan: fixturesDir ? 'sample' : plan },
};

await mkdir('site/data', { recursive: true });
await writeFile('site/data/latest.json', JSON.stringify(out));
await writeFile('site/badge.svg', badge(now.index, zone(now.index), now.date));
log(`\nIndex ${now.index}/100 (${zone(now.index)}) on ${now.date}. Depth-weighted: ${depthIndex}. ${cg.stats.calls} API calls.`);
log(note.join('\n'));

function badge(index, z, date) {
  const color = index >= 75 ? '#14F195' : index <= 25 ? '#9945FF' : '#F5B83D';
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="330" height="56" viewBox="0 0 330 56" role="img" aria-label="Solana Long Tail Index ${index}">
<rect width="330" height="56" rx="10" fill="#0E1117"/>
<text x="16" y="23" font-family="Inter,Arial,sans-serif" font-size="12" fill="#9AA4B2">Solana Long Tail Index · ${esc(date)}</text>
<text x="16" y="45" font-family="Inter,Arial,sans-serif" font-size="20" font-weight="700" fill="${color}">${index}/100 · ${esc(z)}</text>
<text x="314" y="45" text-anchor="end" font-family="Inter,Arial,sans-serif" font-size="9" fill="#6B7380">Data by CoinGecko API</text>
</svg>`;
}
