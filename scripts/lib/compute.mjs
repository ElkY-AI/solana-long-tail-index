// Pure functions that turn CoinGecko data into the Long Tail Index. No network access here, so they are easy to test.

export const LOOKBACK = 30; // days used for "beat SOL"
const DAY = 86400000;

export const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10);
export const shiftDate = (d, days) => dateOf(Date.parse(d + 'T00:00:00Z') + days * DAY);

// /coins/{id}/market_chart -> Map(date -> {p, mc, v}); the last point of a day wins.
export function toDaily(chart) {
  const out = new Map();
  if (!chart || !Array.isArray(chart.prices)) return out;
  const mcs = new Map((chart.market_caps || []).map(([t, v]) => [dateOf(t), v]));
  const vols = new Map((chart.total_volumes || []).map(([t, v]) => [dateOf(t), v]));
  for (const [t, p] of chart.prices) {
    if (!(p > 0)) continue;
    const d = dateOf(t);
    out.set(d, { p, mc: mcs.get(d) || 0, v: vols.get(d) || 0 });
  }
  return out;
}

export function ret(series, date, days) {
  const a = series.get(shiftDate(date, -days));
  const b = series.get(date);
  if (!a || !b) return null;
  return b.p / a.p - 1;
}

export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Stablecoin-like or pegged assets slip through category filters sometimes; drop them by behaviour.
export function isPeggedLike(series) {
  const ps = [...series.values()].slice(-90).map((x) => x.p);
  if (ps.length < 30) return false;
  const m = median(ps);
  const near = ps.filter((p) => Math.abs(p / m - 1) < 0.03).length;
  return near / ps.length > 0.9;
}

// Coins that count on a given day: top N by that day's market cap among coins with prices on both ends of the window.
export function universeAt(coins, date, topN, lookback = LOOKBACK) {
  const live = [];
  for (const c of coins) {
    const r = ret(c.series, date, lookback);
    const now = c.series.get(date);
    if (r === null || !now || !(now.mc > 0)) continue;
    live.push({ coin: c, r, mc: now.mc });
  }
  live.sort((a, b) => b.mc - a.mc);
  return live.slice(0, topN);
}

export function above50dma(series, date) {
  const now = series.get(date);
  if (!now) return null;
  let sum = 0, n = 0;
  for (let i = 0; i < 50; i++) {
    const x = series.get(shiftDate(date, -i));
    if (x) { sum += x.p; n++; }
  }
  return n >= 40 ? now.p > sum / n : null;
}

export function zone(index) {
  if (index === null || index === undefined) return 'n/a';
  if (index >= 75) return 'Long-tail season';
  if (index <= 25) return 'SOL season';
  return 'Mixed';
}

// The daily index history.
export function computeHistory(coins, sol, { topN = 100, days = 330, minCoins = 30, endDate } = {}) {
  const end = endDate || [...sol.keys()].sort().at(-1);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = shiftDate(end, -i);
    const solRet = ret(sol, d, LOOKBACK);
    if (solRet === null) continue;
    const u = universeAt(coins, d, topN);
    if (u.length < minCoins) continue;
    const beat = u.filter((x) => x.r > solRet).length;
    const b50 = u.map((x) => above50dma(x.coin.series, d)).filter((x) => x !== null);
    out.push({
      date: d,
      index: Math.round((100 * beat) / u.length),
      n: u.length,
      solRet,
      medianRel: median(u.map((x) => x.r - solRet)),
      breadth50: b50.length ? Math.round((100 * b50.filter(Boolean).length) / b50.length) : null,
    });
  }
  return out;
}

export const SECTOR_RULES = [
  ['Meme', /meme/i],
  ['AI', /artificial intelligence|\bai\b|ai agent/i],
  ['DePIN', /depin|physical infrastructure/i],
  ['RWA', /real world asset|\brwa\b/i],
  ['Gaming', /gaming|gamefi|metaverse|play to earn/i],
  ['DeFi', /defi|decentralized finance|decentralized exchange|\bdex\b|lending|perpetual|yield|derivatives|launchpad/i],
  ['Infra', /oracle|infrastructure|interoperability|wallet|layer|storage|data|payment/i],
];

// One primary sector per coin, first matching rule wins (so an "AI meme" coin counts as Meme).
export function sectorOf(categories = []) {
  for (const [name, re] of SECTOR_RULES) if (categories.some((c) => re.test(c))) return name;
  return 'Other';
}

export const EXCLUDE_RE = /stablecoin|liquid stak|liquid restak|restaking|wrapped|bridged|tokenized|xstock|stock|gold|fiat-backed|yield-bearing stable|\blst\b/i;

export function sectorRotation(coins, sol, { topN = 100, endDate, days = 90 } = {}) {
  const end = endDate || [...sol.keys()].sort().at(-1);
  const names = [...SECTOR_RULES.map((r) => r[0]), 'Other'];
  const solRetNow = ret(sol, end, LOOKBACK);
  const uNow = universeAt(coins, end, topN);
  const uThen = universeAt(coins, shiftDate(end, -LOOKBACK), topN);
  const mcTotal = (u) => u.reduce((s, x) => s + x.mc, 0) || 1;
  const totNow = mcTotal(uNow), totThen = mcTotal(uThen);

  const sectors = names.map((name) => {
    const inNow = uNow.filter((x) => x.coin.sector === name);
    const inThen = uThen.filter((x) => x.coin.sector === name);
    const trend = [];
    for (let i = days - 1; i >= 0; i -= 3) {
      const d = shiftDate(end, -i);
      const s = ret(sol, d, LOOKBACK);
      if (s === null) continue;
      const u = universeAt(coins, d, topN).filter((x) => x.coin.sector === name);
      trend.push({ date: d, medianRel: u.length >= 3 ? median(u.map((x) => x.r - s)) : null });
    }
    return {
      name,
      count: inNow.length,
      medianRel: inNow.length ? median(inNow.map((x) => x.r - solRetNow)) : null,
      beatShare: inNow.length ? inNow.filter((x) => x.r > solRetNow).length / inNow.length : null,
      mcapShare: inNow.reduce((s, x) => s + x.mc, 0) / totNow,
      mcapShareThen: inThen.reduce((s, x) => s + x.mc, 0) / totThen,
      trend,
    };
  }).filter((s) => s.count > 0);
  sectors.sort((a, b) => (b.medianRel ?? -9) - (a.medianRel ?? -9));
  return sectors;
}

// Weights each coin by its Solana DEX liquidity: "if you could only trade what has real depth, what would the index say?"
export function depthWeighted(rows) {
  const withDepth = rows.filter((r) => r.liquidityUsd > 0);
  const tot = withDepth.reduce((s, r) => s + r.liquidityUsd, 0);
  if (!tot) return null;
  return Math.round((100 * withDepth.filter((r) => r.beatSol).reduce((s, r) => s + r.liquidityUsd, 0)) / tot);
}

export const THIN_LIQUIDITY_USD = 250_000;

const pct = (x, d = 1) => (x === null || x === undefined ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`);
const pts = (x) => (x === null || x === undefined ? 'n/a' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} pts`);

// The plain-English daily note. Every number comes from the computed data.
export function writeNote({ history, sectors, rows, depthIndex }) {
  const now = history.at(-1);
  const wk = history.find((h) => h.date === shiftDate(now.date, -7));
  const lines = [];
  const move = wk ? now.index - wk.index : null;
  lines.push(
    `The Solana Long Tail Index reads ${now.index}/100 (${zone(now.index)})` +
      (move !== null ? `, ${move === 0 ? 'flat' : (move > 0 ? 'up ' : 'down ') + Math.abs(move) + ' points'} on the week.` : '.')
  );
  const beat = rows.filter((r) => r.beatSol).length;
  lines.push(`${beat} of the top ${rows.length} Solana tokens beat SOL over the last 30 days, while SOL itself moved ${pct(now.solRet)}.`);

  const ranked = sectors.filter((s) => s.count >= 3 && s.medianRel !== null);
  if (ranked.length >= 2) {
    const lead = ranked[0], lag = ranked.at(-1);
    lines.push(`${lead.name} led (median ${pts(lead.medianRel)} vs SOL across ${lead.count} tokens); ${lag.name} lagged (${pts(lag.medianRel)}).`);
  }
  const mover = [...sectors].sort((a, b) => Math.abs(b.mcapShare - b.mcapShareThen) - Math.abs(a.mcapShare - a.mcapShareThen))[0];
  if (mover) {
    const dir = mover.mcapShare >= mover.mcapShareThen ? 'grew' : 'shrank';
    lines.push(`Biggest rotation: ${mover.name} ${dir} from ${(mover.mcapShareThen * 100).toFixed(1)}% to ${(mover.mcapShare * 100).toFixed(1)}% of long-tail market cap in 30 days.`);
  }
  const thin = rows.filter((r) => r.beatSol && r.liquidityUsd !== null && r.liquidityUsd < THIN_LIQUIDITY_USD).length;
  if (depthIndex !== null && depthIndex !== undefined) {
    lines.push(`${thin} of the ${beat} winners have under $250k of Solana DEX liquidity. Weighted by onchain depth, the reading is ${depthIndex}/100.`);
  }
  const recent = history.slice(-8, -1);
  const prior = history.slice(0, -8);
  const lastAsHigh = [...prior].reverse().find((h) => h.index >= now.index);
  if (lastAsHigh && now.index >= 60) lines.push(`Before this week, the last reading this high was on ${lastAsHigh.date}.`);
  else if (!lastAsHigh && prior.length > 60 && recent.every((h) => h.index < now.index)) {
    lines.push(`That is the highest reading in the ${history.length} days on record.`);
  }
  return lines;
}
