// Minimal CoinGecko API client: throttled, retries on 429/5xx, counts calls.
// Live mode needs CG_API_KEY. Fixture mode reads saved JSON responses instead (for tests and offline demos).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const PLANS = {
  pro: { base: 'https://pro-api.coingecko.com/api/v3', header: 'x-cg-pro-api-key', gapMs: 160, maxMulti: 50 },
  demo: { base: 'https://api.coingecko.com/api/v3', header: 'x-cg-demo-api-key', gapMs: 2200, maxMulti: 30 },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Turns an API path + query into a safe fixture filename.
export function fixtureName(path, query = {}) {
  const q = Object.keys(query).sort().map((k) => `${k}=${query[k]}`).join('&');
  const name = (path + (q ? '?' + q : '')).replace(/^\//, '').replace(/[^a-zA-Z0-9._=-]+/g, '_');
  return (name.length > 150 ? name.slice(0, 60) + '_' + createHash('sha1').update(name).digest('hex') : name) + '.json';
}

export function createClient({ apiKey, plan = 'pro', fixturesDir = null, log = console.log } = {}) {
  const cfg = PLANS[plan] || PLANS.pro;
  let last = 0;
  const stats = { calls: 0, endpoints: new Set() };

  async function get(path, query = {}) {
    stats.calls++;
    stats.endpoints.add(path.replace(/\/coins\/[^/]+\/market_chart/, '/coins/{id}/market_chart')
      .replace(/\/coins\/(?!markets)[^/]+$/, '/coins/{id}')
      .replace(/tokens\/multi\/.+$/, 'tokens/multi/{addresses}'));

    if (fixturesDir) {
      const multi = path.match(/\/onchain\/networks\/solana\/tokens\/multi\/(.+)$/);
      if (multi) { // sample mode stores one file per mint
        const data = [];
        for (const a of multi[1].split(',')) {
          try { data.push(JSON.parse(await readFile(join(fixturesDir, `onchain_token_${a}.json`), 'utf8'))); } catch {}
        }
        return { data };
      }
      const file = join(fixturesDir, fixtureName(path, query));
      try { return JSON.parse(await readFile(file, 'utf8')); }
      catch { return null; } // missing fixture behaves like a 404
    }

    const url = new URL(cfg.base + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));

    for (let attempt = 1; attempt <= 5; attempt++) {
      const wait = last + cfg.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      let res;
      try {
        res = await fetch(url, { headers: { accept: 'application/json', [cfg.header]: apiKey } });
      } catch (e) {
        log(`  network error on ${path} (attempt ${attempt}): ${e.message}`);
        await sleep(1000 * attempt);
        continue;
      }
      if (res.ok) return res.json();
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) {
        throw new Error(`CoinGecko rejected the API key (${res.status}). Check the CG_API_KEY secret and CG_PLAN (pro or demo).`);
      }
      // 429 or 5xx: back off and retry
      const retryAfter = Number(res.headers.get('retry-after')) || 0;
      await sleep(Math.max(retryAfter * 1000, 1500 * attempt * (plan === 'demo' ? 10 : 1)));
    }
    throw new Error(`CoinGecko request failed after retries: ${path}`);
  }

  return { get, stats, maxMulti: cfg.maxMulti, plan };
}
