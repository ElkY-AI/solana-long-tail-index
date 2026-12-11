# Solana Long Tail Index

> When SOL falls, do Solana's smaller tokens hold up? This index answers that in one number every day, and checks whether those gains can really be traded onchain.

**Is it long-tail season or SOL season?** A daily index of how many of the top 100 Solana tokens beat SOL over the last 30 days, which sectors are rotating in and out, and whether the winners have real onchain liquidity behind them.

**Live site:** https://elky-ai.github.io/solana-long-tail-index/
**Demo video:** LINK-TO-VIDEO

Built for the CoinGecko x Superteam *Long Tail* hackathon (Analytics, Data & Media track). Everything in this repo was written from 1 December 2026.


## Why

"Altseason" gets called on vibes. Traders, writers and funds on Solana keep asking the same question: are Solana tokens outperforming SOL broadly, or are a few names doing all the work? This answers it with one number, a year of history, and the two follow-up questions that matter:

- **Which sectors are driving it?** Median 30-day return vs SOL per sector (Meme, AI, DePIN, RWA, Gaming, DeFi, Infra) and each sector's share of long-tail market cap now vs 30 days ago.
- **Is the rally tradable?** Each token's total Solana DEX liquidity. The *depth-weighted* reading recomputes the index weighting each token by that liquidity, so a broad rally in thin tokens shows up as a gap between the two numbers. The "Winners on thin liquidity" filter lists them.

Every day the site writes a short plain-English note from the numbers, with a Share on X button, an embeddable version (`?embed=1`) for newsletters and blogs, an SVG badge and the raw JSON.

## How the index is calculated

1. Take the top 500 coins in CoinGecko's **Solana Ecosystem** category by market cap.
2. Keep only Solana-native tokens: CoinGecko's home chain (`asset_platform_id`) must be `solana`, so bridged copies of Ethereum or BNB tokens are left out. Drop stablecoins, liquid staking tokens, wrapped/bridged assets and tokenized stocks (by CoinGecko category), and anything whose price stays within 3% of its median for 90% of the last 90 days (pegged assets that slip through).
3. Pull 365 days of daily price and market cap for each token and for SOL.
4. For each day: rank the tokens by **that day's** market cap, take the top 100, and count how many returned more than SOL over the previous 30 days. Index = that share, 0-100. Above 75 is "Long-tail season", below 25 is "SOL season".
5. For today's 100 mints, read total liquidity and 24h volume across Solana DEX pools, and compute the depth-weighted index: liquidity of tokens that beat SOL / total liquidity.

**Known limits.** Tokens that are no longer in today's top 500 are missing from the history (survivorship bias), so older readings lean slightly high. Sectors use one primary category per token (first match: Meme, AI, DePIN, RWA, Gaming, DeFi, Infra, Other). The page says both of these next to the charts.

## How CoinGecko API is used

CoinGecko data drives every number on the page. A full rebuild makes about 700 calls.

| Endpoint | What it is used for |
|---|---|
| `GET /coins/markets?category=solana-ecosystem` | The candidate list of Solana tokens, by market cap |
| `GET /coins/{id}` | Each token's home chain, categories (sector and exclusions) and its Solana mint address |
| `GET /coins/{id}/market_chart?days=365&interval=daily` | Daily price and market cap history for each token and for SOL; the index, breadth and sector rotation are computed from these |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Total Solana DEX liquidity (`total_reserve_in_usd`) and 24h DEX volume for each mint, 50 mints per call |

The key never reaches the browser. A GitHub Action calls the API with the key from a repository secret, writes `site/data/latest.json`, and publishes the static site to GitHub Pages. "Data by CoinGecko API" is shown in the header, footer, badge and share text.

## How Solana is used

- The universe is Solana-native SPL tokens only (home chain Solana, with a mint address), and the benchmark is SOL itself.
- Onchain depth is read per mint from Solana DEX pools (Raydium, Orca, Meteora, PumpSwap and others, via CoinGecko's onchain API for the `solana` network). It drives the depth-weighted index, the liquidity/market-cap ratio and the thin-liquidity flags.
- Every token row links to its mint's pools on GeckoTerminal so readers can check the liquidity themselves.

## Run it yourself

Needs Node.js 20 or newer. No dependencies to install.

```bash
git clone https://github.com/ElkY-AI/solana-long-tail-index
cd solana-long-tail-index
cp .env.example .env          # then put your CoinGecko key in .env
npm run build                 # fetches data, writes site/data/latest.json (about 2 minutes on a paid key)
npm run serve                 # open http://localhost:8080
```

With a free **Demo** key, set `CG_PLAN=demo` in `.env`. It works the same but is throttled to the Demo rate limit, so a build takes about 25 minutes. Set `TOP_N=50` to make it faster.

No key? `npm run sample` builds the page from synthetic sample data (the page shows a yellow "Sample data" banner) so you can see how it works. `npm test` runs the unit tests for the index maths.

## Deploy your own copy (GitHub Pages, free)

1. Fork or upload this repo to GitHub (public).
2. **Settings > Secrets and variables > Actions > New repository secret**: name `CG_API_KEY`, value your CoinGecko key. For a Demo key, also add a variable `CG_PLAN` = `demo` on the Variables tab.
3. **Settings > Pages > Build and deployment > Source: GitHub Actions.**
4. **Actions > Build and publish the index > Run workflow.** The site appears at `https://YOUR-GITHUB-NAME.github.io/REPO-NAME/` and rebuilds every day at 01:15 UTC.

## Files

```
scripts/build.mjs        fetches CoinGecko data and writes site/data/latest.json + site/badge.svg
scripts/lib/compute.mjs  the index, sector rotation, depth weighting and the daily note (pure functions)
scripts/lib/cg.mjs       small API client: throttling, retries, call counting
site/                    the static page (index.html, app.js, style.css), no frameworks
test/                    unit tests (node --test)
.github/workflows/       daily build and deploy to GitHub Pages
```

## License

MIT. Not financial advice.
