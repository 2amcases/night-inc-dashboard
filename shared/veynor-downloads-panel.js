/* Veynor OS downloads panel for live.html (2026-12-24). Asks GitHub's public API how often each release's installer
   was downloaded. No login or key: it calls GitHub with plain fetch, never fetchJSON, so the dashboard token stays here.
   "New" counts from the last time "Mark as seen" was pressed in this browser. Everything goes on the page with textContent. */
(function () {
  'use strict';
  const API = 'https://api.github.com/repos/2amcases/veynor-os/releases?per_page=100';
  const SEEN = 'veynor_os_downloads_seen';

  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = String(text);
    if (cls) e.className = cls;
    return e;
  };

  // Pure: one row per published release, newest first. Only installers count, not checksum files.
  function downloadRows(releases) {
    return (Array.isArray(releases) ? releases : []).filter((r) => r && !r.draft).map((r) => ({
      version: String(r.tag_name || '').replace(/^v/, ''),
      date: String(r.published_at || '').slice(0, 10),
      count: (Array.isArray(r.assets) ? r.assets : []).reduce((n, a) => n + (/\.tar\.gz$/.test(a.name) && Number.isSafeInteger(a.download_count) ? a.download_count : 0), 0),
    })).sort((a, b) => b.date.localeCompare(a.date) || b.version.localeCompare(a.version, undefined, { numeric: true }));
  }
  // Pure: the big number and what is new since the last "Mark as seen".
  function downloadSummary(rows, seen) {
    const total = rows.reduce((n, r) => n + r.count, 0);
    const known = seen && Number.isSafeInteger(seen.total) && typeof seen.at === 'string';
    return { total, fresh: known ? Math.max(0, total - seen.total) : null, since: known ? seen.at.slice(0, 10) : null };
  }

  function readSeen() {
    try { return JSON.parse(localStorage.getItem(SEEN)); } catch { return null; }
  }

  function render(panel, rows, error) {
    panel.replaceChildren();
    const head = el('div', null, 'panel-head');
    head.appendChild(el('div', 'Veynor OS downloads', 'panel-title'));
    const refresh = el('button', 'Refresh', 'btn btn-line');
    refresh.type = 'button';
    refresh.addEventListener('click', () => load(true));
    head.appendChild(refresh);
    panel.appendChild(head);
    if (error) { panel.appendChild(el('p', error, 'err')); return; }
    if (!rows) { panel.appendChild(el('div', 'Loading…', 'skel')); return; }

    const s = downloadSummary(rows, readSeen());
    panel.appendChild(el('div', s.total, 'stat-value'));
    panel.appendChild(el('p', s.fresh == null ? 'downloads in total. Press "Mark as seen" to start counting new ones.' : `downloads in total · ${s.fresh} new since ${s.since}`));
    const mark = el('button', 'Mark as seen', 'btn btn-fill');
    mark.type = 'button';
    mark.addEventListener('click', () => {
      try { localStorage.setItem(SEEN, JSON.stringify({ total: s.total, at: new Date().toISOString() })); } catch { /* private window */ }
      render(panel, rows);
    });
    mark.style.margin = '14px 0 18px';
    panel.appendChild(mark);

    const table = el('table', null, 'board');
    const thead = el('thead');
    const tr = el('tr');
    ['Version', 'Released', 'Downloads'].forEach((h) => tr.appendChild(el('th', h)));
    thead.appendChild(tr);
    table.appendChild(thead);
    const body = el('tbody');
    rows.forEach((r) => {
      const row = el('tr');
      [r.version, r.date, r.count].forEach((c) => row.appendChild(el('td', c)));
      body.appendChild(row);
    });
    table.appendChild(body);
    panel.appendChild(table);
    panel.appendChild(el('p', 'Counted by GitHub. It counts files, not people, so it includes our own release checks, bots and repeat downloads.', 'panel-note'));
  }

  // The dashboard refreshes itself often; GitHub allows 60 checks an hour, so ask at most every 10 minutes.
  let asked = 0;
  async function load(now) {
    const panel = document.getElementById('veynor-downloads-panel');
    if (!panel || (now !== true && Date.now() - asked < 10 * 60_000)) return;
    asked = Date.now();
    render(panel, null);
    try {
      const res = await fetch(API, { credentials: 'omit', headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(String(res.status));
      render(panel, downloadRows(await res.json()));
    } catch {
      render(panel, null, 'GitHub did not answer. It allows 60 checks an hour, so wait a bit and press Refresh.');
    }
  }

  if (typeof window !== 'undefined') window.loadVeynorDownloads = load;
  if (typeof module !== 'undefined') module.exports = { downloadRows, downloadSummary };
})();
