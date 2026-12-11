// Solana Long Tail Index front end. Reads data/latest.json (built by scripts/build.mjs) and draws everything with plain SVG.
(async function () {
  const $ = (s) => document.querySelector(s);
  const embed = new URLSearchParams(location.search).has('embed');
  if (embed) document.body.classList.add('embed');

  let data;
  try {
    const res = await fetch('data/latest.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
  } catch (e) {
    $('#note').textContent = 'No data yet. Run "npm run build" (or the GitHub Action) to generate data/latest.json.';
    return;
  }

  const fmtPct = (x, d = 1) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`);
  const fmtPts = (x) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}`);
  const fmtUsd = (x) => {
    if (x == null) return '–';
    const a = Math.abs(x);
    if (a >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'k';
    return '$' + x.toFixed(0);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const THIN = 250000;

  if (data.sample) $('#sample-banner').hidden = false;

  // Repo link: on GitHub Pages (user.github.io/repo) point to github.com/user/repo.
  const gh = location.hostname.match(/^([^.]+)\.github\.io$/);
  if (gh) $('#repo-link').href = `https://github.com/${gh[1]}/${location.pathname.split('/')[1] || ''}`;
  else $('#repo-link').style.display = 'none';

  // ---------- Hero tiles ----------
  const L = data.latest;
  const hist = data.history;
  $('#idx').textContent = L.index;
  $('#zone').textContent = L.zone;
  $('#meter').style.width = L.index + '%';
  const wk = hist.find((h) => h.date === shiftDate(L.date, -7));
  $('#chg7').textContent = wk ? `${L.index - wk.index >= 0 ? '+' : ''}${L.index - wk.index}` : '–';
  $('#depth').textContent = L.depthIndex ?? '–';
  $('#sol30').textContent = fmtPct(L.solRet);

  // ---------- Note + share ----------
  $('#note').innerHTML = data.note.map((l) => `<p>${esc(l)}</p>`).join('');
  const pageUrl = location.href.split('?')[0].split('#')[0];
  const tweet = `Solana Long Tail Index: ${L.index}/100 (${L.zone}). ${data.rows.filter((r) => r.beatSol).length} of the top ${data.rows.length} Solana tokens beat $SOL over 30 days. Depth-weighted: ${L.depthIndex}/100.\n\nData by CoinGecko API`;
  $('#share').href = `https://x.com/intent/tweet?text=${encodeURIComponent(tweet)}&url=${encodeURIComponent(pageUrl)}`;
  $('#copy-embed').addEventListener('click', async () => {
    const code = `<iframe src="${pageUrl}?embed=1" width="100%" height="560" style="border:0;border-radius:12px" title="Solana Long Tail Index"></iframe>`;
    try { await navigator.clipboard.writeText(code); $('#copy-embed').textContent = 'Copied'; }
    catch { prompt('Copy this embed code:', code); }
    setTimeout(() => ($('#copy-embed').textContent = 'Copy embed code'), 1500);
  });

  $('#meta').textContent = `Built ${new Date(data.generatedAt).toUTCString()} from ${data.api.calls} CoinGecko API calls (${data.api.endpoints.join(', ')}). ${data.excludedCount} coins excluded by the filters.`;

  // ---------- Tooltip helper ----------
  const tip = $('#tip');
  const showTip = (html, x, y) => {
    tip.innerHTML = html; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(window.innerWidth - w - 8, x + 14) + 'px';
    tip.style.top = Math.max(8, y - h - 12) + 'px';
  };
  const hideTip = () => (tip.hidden = true);

  // ---------- Index line chart ----------
  let range = 9999;
  function drawChart() {
    const pts = hist.slice(-range);
    const host = $('#chart');
    const W = Math.max(320, host.clientWidth), H = W < 600 ? 240 : 300;
    const m = { l: 34, r: 92, t: 12, b: 26 };
    const x = (i) => m.l + (i / Math.max(1, pts.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + (1 - v / 100) * (H - m.t - m.b);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Index history line chart">`;
    // grid + y axis
    for (const v of [0, 25, 50, 75, 100]) {
      const dashed = v === 25 || v === 75;
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)" stroke-width="1" ${dashed ? 'stroke-dasharray="4 4" stroke="#55575c"' : ''}/>`;
      s += `<text class="axis" x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end" fill="var(--text-secondary)" font-size="11">${v}</text>`;
    }
    s += `<text x="${W - m.r + 6}" y="${y(75) + 4}" fill="var(--text-secondary)" font-size="11">Long-tail season</text>`;
    s += `<text x="${W - m.r + 6}" y="${y(25) + 4}" fill="var(--text-secondary)" font-size="11">SOL season</text>`;
    // x labels: month starts
    let lastMonth = '';
    pts.forEach((p, i) => {
      const mo = p.date.slice(0, 7);
      if (mo !== lastMonth && p.date.slice(8) <= '07') {
        lastMonth = mo;
        const label = new Date(p.date + 'T00:00:00Z').toLocaleString('en', { month: 'short', timeZone: 'UTC' });
        if (x(i) < W - m.r - 20) s += `<text x="${x(i)}" y="${H - 6}" fill="var(--text-secondary)" font-size="11" text-anchor="middle">${label}</text>`;
      } else if (mo !== lastMonth) lastMonth = mo;
    });
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.index).toFixed(1)}`).join('');
    s += `<path d="${d}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>`;
    const lx = x(pts.length - 1), ly = y(pts.at(-1).index);
    s += `<circle cx="${lx}" cy="${ly}" r="4.5" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2"/>`;
    s += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${H - m.b}" stroke="var(--text-secondary)" stroke-width="1" visibility="hidden"/>`;
    s += `<circle id="xd" r="4.5" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2" visibility="hidden"/>`;
    s += `<rect id="hit" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>`;
    s += '</svg>';
    host.innerHTML = s;
    const svg = host.querySelector('svg');
    const hit = host.querySelector('#hit'), xh = host.querySelector('#xh'), xd = host.querySelector('#xd');
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / (W - m.l - m.r)) * (pts.length - 1))));
      const p = pts[i];
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
      xd.setAttribute('cx', x(i)); xd.setAttribute('cy', y(p.index)); xd.setAttribute('visibility', 'visible');
      showTip(`<div>${p.date}</div><b>${p.index}/100</b><div>${p.n} tokens · SOL 30d ${fmtPct(p.solRet)}</div><div>Median token vs SOL ${fmtPts(p.medianRel)} pts</div>${p.breadth50 != null ? `<div>${p.breadth50}% above their 50-day average</div>` : ''}`, ev.clientX, ev.clientY);
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerleave', () => { hideTip(); xh.setAttribute('visibility', 'hidden'); xd.setAttribute('visibility', 'hidden'); });
  }
  document.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-range]').forEach((o) => o.classList.toggle('on', o === b));
    range = Number(b.dataset.range); drawChart();
  }));
  drawChart();
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawChart, 150); });

  // ---------- Sector rotation (diverging bars) ----------
  const maxAbs = Math.max(0.05, ...data.sectors.map((s) => Math.abs(s.medianRel || 0)));
  let sh = `<div class="sector-row head"><div>Sector</div><div>Median 30d return vs SOL</div><div class="n">vs SOL</div><div class="share n">Share of mcap (30d ago → now)</div></div>`;
  for (const s of data.sectors) {
    const v = s.medianRel || 0, w = (Math.abs(v) / maxAbs) * 50;
    const bar = v >= 0 ? `<div class="bar pos" style="left:50%;width:${w}%"></div>` : `<div class="bar neg" style="left:${50 - w}%;width:${w}%"></div>`;
    const dShare = s.mcapShare - s.mcapShareThen;
    sh += `<div class="sector-row" data-tip="${esc(`<b>${s.name}</b><div>${s.count} tokens in today's top ${data.rows.length}</div><div>${Math.round((s.beatShare || 0) * 100)}% of them beat SOL</div><div>Median vs SOL: ${fmtPts(s.medianRel)} pts</div>`)}">
      <div>${esc(s.name)} <small style="color:var(--text-secondary)">${s.count}</small></div>
      <div class="bar-track"><span class="zero"></span>${bar}</div>
      <div class="n">${fmtPts(s.medianRel)}</div>
      <div class="share n">${(s.mcapShareThen * 100).toFixed(1)}% → ${(s.mcapShare * 100).toFixed(1)}% <small class="${dShare >= 0 ? 'up' : 'down'}">${dShare >= 0 ? '▲' : '▼'} ${Math.abs(dShare * 100).toFixed(1)}</small></div>
    </div>`;
  }
  $('#sectors').innerHTML = sh;
  document.querySelectorAll('.sector-row[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (ev) => showTip(el.dataset.tip, ev.clientX, ev.clientY));
    el.addEventListener('pointerleave', hideTip);
  });

  // ---------- Token table ----------
  let filter = 'all', sortKey = 'rank', asc = true;
  function drawTable() {
    let rows = data.rows.slice();
    if (filter === 'win') rows = rows.filter((r) => r.beatSol);
    if (filter === 'thin') rows = rows.filter((r) => r.beatSol && r.liquidityUsd != null && r.liquidityUsd < THIN);
    rows.sort((a, b) => {
      const va = a[sortKey], vb = b[sortKey];
      if (va == null) return 1; if (vb == null) return -1;
      const c = typeof va === 'string' ? va.localeCompare(vb) : va - vb;
      return asc ? c : -c;
    });
    $('#tokens tbody').innerHTML = rows.map((r) => {
      const thin = r.beatSol && r.liquidityUsd != null && r.liquidityUsd < THIN;
      const img = r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy">` : '';
      return `<tr>
        <td class="n">${r.rank}</td>
        <td class="tok">${img}<a href="https://www.coingecko.com/en/coins/${esc(r.id)}" target="_blank" rel="noopener">${esc(r.symbol)}</a> <span class="nm">${esc(r.name)}</span></td>
        <td>${esc(r.sector)}</td>
        <td class="n ${r.rel30 >= 0 ? 'up' : 'down'}">${fmtPts(r.rel30)}</td>
        <td class="n ${r.rel7 >= 0 ? 'up' : 'down'}">${fmtPts(r.rel7)}</td>
        <td class="n">${fmtUsd(r.marketCap)}</td>
        <td class="n"><a href="https://www.geckoterminal.com/solana/tokens/${esc(r.mint)}" target="_blank" rel="noopener">${fmtUsd(r.liquidityUsd)}</a>${thin ? '<span class="flag">⚠ thin</span>' : ''}</td>
        <td class="n">${r.liqToMcap == null ? '–' : (r.liqToMcap * 100).toFixed(2) + '%'}</td>
      </tr>`;
    }).join('') || `<tr><td colspan="8" style="color:var(--text-secondary)">No tokens match this filter today.</td></tr>`;
    document.querySelectorAll('#tokens th').forEach((th) => {
      th.classList.toggle('sorted', th.dataset.sort === sortKey);
      th.classList.toggle('asc', th.dataset.sort === sortKey && asc);
    });
  }
  document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('[data-filter]').forEach((o) => o.classList.toggle('on', o === b));
    filter = b.dataset.filter; drawTable();
  }));
  document.querySelectorAll('#tokens th').forEach((th) => th.addEventListener('click', () => {
    const k = th.dataset.sort;
    if (k === sortKey) asc = !asc; else { sortKey = k; asc = k === 'rank' || k === 'symbol' || k === 'sector'; }
    drawTable();
  }));
  drawTable();

  function shiftDate(d, days) { return new Date(Date.parse(d + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10); }
})();
