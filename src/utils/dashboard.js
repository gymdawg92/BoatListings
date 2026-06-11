import fs from 'node:fs/promises';
import { PATHS } from './paths.js';

const DASHBOARD_PATH = PATHS.dashboard;

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function writeDashboard({ listings, summary, newUrls, lastRunAt, runCount }) {
  const rows = listings.map((l) => ({
    ...l,
    isNew: newUrls?.has(l.url) ?? false,
  }));
  // Newest first (by isNew, then staterooms known, then price ascending)
  rows.sort((a, b) => {
    if (a.isNew !== b.isNew) return a.isNew ? -1 : 1;
    const aStaterooms = a.staterooms != null ? 0 : 1;
    const bStaterooms = b.staterooms != null ? 0 : 1;
    if (aStaterooms !== bStaterooms) return aStaterooms - bStaterooms;
    return (a.price ?? Infinity) - (b.price ?? Infinity);
  });

  const sources = [...new Set(rows.map((r) => r.source))].sort();
  const confirmed = rows.filter((r) => r.staterooms != null && !r.needsVerification).length;
  const unverified = rows.filter((r) => r.needsVerification).length;
  const newCount = rows.filter((r) => r.isNew).length;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Sailboat Listings Dashboard</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  :root {
    --bg: #fafaf8;
    --panel: #fff;
    --border: #e6e4dd;
    --ink: #1d1d1b;
    --muted: #6f6e68;
    --accent: #0a5785;
    --new: #d97706;
    --verify: #b45309;
    --chip-bg: #efece4;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    margin: 0; background: var(--bg); color: var(--ink);
    font-size: 14px; line-height: 1.4;
  }
  header {
    background: var(--panel); border-bottom: 1px solid var(--border);
    padding: 18px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;
  }
  h1 { margin: 0; font-size: 20px; font-weight: 600; }
  .meta { color: var(--muted); font-size: 12px; }
  .counts { display: flex; gap: 16px; font-size: 13px; }
  .counts b { color: var(--ink); font-weight: 600; }
  .new-badge { background: var(--new); color: #fff; padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; }
  .controls {
    padding: 16px 24px; background: var(--panel); border-bottom: 1px solid var(--border);
    display: flex; gap: 12px; flex-wrap: wrap; align-items: center;
  }
  .controls input[type=search], .controls select {
    padding: 7px 10px; border: 1px solid var(--border); border-radius: 6px; font-size: 13px;
    background: #fff;
  }
  .controls input[type=search] { min-width: 240px; }
  .chip {
    display: inline-block; padding: 3px 10px; border-radius: 12px;
    background: var(--chip-bg); color: var(--ink); font-size: 11px; font-weight: 500;
    text-decoration: none; border: 1px solid transparent;
  }
  .chip.verified { background: #dcfce7; color: #166534; }
  .chip.verify { background: #fef3c7; color: var(--verify); }
  .chip.new-row { background: var(--new); color: #fff; }
  main { padding: 20px 24px; }
  table { width: 100%; border-collapse: collapse; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { background: #f4f2ec; font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); cursor: pointer; user-select: none; }
  th:hover { color: var(--ink); }
  tr:last-child td { border-bottom: none; }
  tr.new-row td { background: #fff7ed; }
  tr:hover td { background: #f8f6ef; }
  tr.new-row:hover td { background: #ffedd5; }
  a.title { color: var(--accent); text-decoration: none; font-weight: 500; }
  a.title:hover { text-decoration: underline; }
  .price { font-variant-numeric: tabular-nums; font-weight: 600; }
  .year { color: var(--muted); font-variant-numeric: tabular-nums; }
  .location { color: var(--muted); font-size: 12px; }
  .source-chip { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 11px; }
  .empty { padding: 40px; text-align: center; color: var(--muted); }
  footer { padding: 20px 24px; color: var(--muted); font-size: 12px; text-align: center; }
  .filter-btn { padding: 6px 12px; border: 1px solid var(--border); background: #fff; border-radius: 6px; font-size: 12px; cursor: pointer; }
  .filter-btn.active { background: var(--ink); color: #fff; border-color: var(--ink); }
</style>
</head>
<body>
<header>
  <div>
    <h1>Sailboat Listings <span class="meta">· ≥3 cabins · ≥30 ft · ≤$50k · active</span></h1>
    <div class="meta">Last run: ${escapeHtml(lastRunAt ?? 'never')} · Tick #${escapeHtml(runCount ?? 0)}</div>
  </div>
  <div class="counts">
    <div><b>${rows.length}</b> total</div>
    <div><b>${confirmed}</b> confirmed cabins</div>
    <div><b>${unverified}</b> to verify</div>
    ${newCount > 0 ? `<div><span class="new-badge">${newCount} NEW</span></div>` : ''}
  </div>
</header>

<div class="controls">
  <input type="search" id="q" placeholder="Search title, make, model, location…" />
  <select id="sourceFilter">
    <option value="">All sources (${sources.length})</option>
    ${sources.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
  </select>
  <label><input type="checkbox" id="newOnly" /> New only</label>
  <label><input type="checkbox" id="confirmedOnly" /> Confirmed cabins only</label>
  <button class="filter-btn" id="resetBtn">Reset</button>
</div>

<main>
  ${rows.length === 0 ? '<div class="empty">No matching listings yet. Next tick will pick them up.</div>' : ''}
  ${rows.length > 0 ? `
  <table id="tbl">
    <thead>
      <tr>
        <th data-sort="isNew">Status</th>
        <th data-sort="year">Year</th>
        <th data-sort="title">Title</th>
        <th data-sort="price">Price</th>
        <th data-sort="lengthFt">Length</th>
        <th data-sort="staterooms">Cabins</th>
        <th data-sort="source">Source</th>
        <th>Location</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map((r) => `
        <tr class="${r.isNew ? 'new-row' : ''}" data-source="${escapeHtml(r.source)}" data-new="${r.isNew}" data-confirmed="${r.staterooms != null ? '1' : '0'}">
          <td>${r.isNew ? '<span class="chip new-row">NEW</span>' : ''}</td>
          <td class="year">${escapeHtml(r.year ?? '—')}</td>
          <td><a class="title" href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.title ?? '(no title)')}</a></td>
          <td class="price">${r.price != null ? '$' + r.price.toLocaleString() : escapeHtml(r.priceRaw ?? '—')}</td>
          <td class="year">${r.lengthFt != null ? `${Math.round(r.lengthFt * 10) / 10}'` : '—'}</td>
          <td>${
            r.staterooms != null
              ? `<span class="chip verified">${r.staterooms} ${escapeHtml(r.stateroomTerm ?? 'cabin')}${r.staterooms === 1 ? '' : 's'}</span>`
              : '<span class="chip verify">verify</span>'
          }</td>
          <td><span class="chip source-chip">${escapeHtml(r.source)}</span></td>
          <td class="location">${escapeHtml(r.location ?? '—')}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>` : ''}
</main>

<footer>
  Per-source status: ${Object.entries(summary.perSourceStatus ?? {}).map(([s, st]) => `<span class="chip source-chip">${escapeHtml(s)}: ${escapeHtml(st)}</span>`).join(' ')}
</footer>

<script>
  const q = document.getElementById('q');
  const sourceFilter = document.getElementById('sourceFilter');
  const newOnly = document.getElementById('newOnly');
  const confirmedOnly = document.getElementById('confirmedOnly');
  const resetBtn = document.getElementById('resetBtn');
  const tbl = document.getElementById('tbl');
  const rows = tbl ? [...tbl.querySelectorAll('tbody tr')] : [];

  function applyFilters() {
    const qv = q.value.toLowerCase().trim();
    const sv = sourceFilter.value;
    const nv = newOnly.checked;
    const cv = confirmedOnly.checked;
    for (const r of rows) {
      const txt = r.textContent.toLowerCase();
      const matches =
        (!qv || txt.includes(qv)) &&
        (!sv || r.dataset.source === sv) &&
        (!nv || r.dataset.new === 'true') &&
        (!cv || r.dataset.confirmed === '1');
      r.style.display = matches ? '' : 'none';
    }
  }
  [q, sourceFilter, newOnly, confirmedOnly].forEach((el) => el.addEventListener('input', applyFilters));
  resetBtn.addEventListener('click', () => { q.value = ''; sourceFilter.value = ''; newOnly.checked = false; confirmedOnly.checked = false; applyFilters(); });

  if (tbl) {
    tbl.querySelectorAll('th[data-sort]').forEach((th, i) => {
      let asc = true;
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        const sorted = [...rows].sort((a, b) => {
          const av = a.children[i].textContent.trim();
          const bv = b.children[i].textContent.trim();
          const an = parseFloat(av.replace(/[^\\d.-]/g, ''));
          const bn = parseFloat(bv.replace(/[^\\d.-]/g, ''));
          if (!isNaN(an) && !isNaN(bn)) return asc ? an - bn : bn - an;
          return asc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
        const tbody = tbl.querySelector('tbody');
        sorted.forEach((r) => tbody.appendChild(r));
        asc = !asc;
      });
    });
  }
</script>
</body>
</html>
`;

  await fs.writeFile(DASHBOARD_PATH, html, 'utf8');
  return DASHBOARD_PATH;
}
