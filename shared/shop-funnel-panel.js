/* 2AM shop funnel panel for live.html (2026-12-18). Reads GET /api/analytics/funnel on the mega backend (admin only).
   Shows how many shoppers reached each step, phone vs computer, how many dropped off between steps, which page
   sections they saw, how far they scrolled and what they tapped. Only shoppers who tapped Accept are counted.
   Everything goes on the page with textContent (never innerHTML): this page holds the dashboard login token. */
(function () {
  'use strict';
  const DAYS = [7, 30, 90];
  let days = 30;

  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = String(text);
    if (cls) e.className = cls;
    return e;
  };
  const pctText = (p) => (p == null ? '—' : `${p}%`);

  // Pure: the funnel rows as plain text cells (tested in test/shop-funnel.test.js).
  function funnelRows(steps) {
    return (steps || []).map((s) => [
      s.label,
      String(s.mobile), s.drop ? `−${s.drop.mobile.people} (${pctText(s.drop.mobile.pct)})` : '',
      String(s.desktop), s.drop ? `−${s.drop.desktop.people} (${pctText(s.drop.desktop.pct)})` : '',
      String(s.total),
    ]);
  }
  // Pure: the step where the most people were lost (the place to look first).
  function biggestDrop(steps) {
    let best = null;
    for (const s of steps || []) if (s.drop && s.drop.total.people > 0 && (!best || s.drop.total.people > best.drop.total.people)) best = s;
    return best ? `Most people leave before "${best.label}": ${best.drop.total.people} (${pctText(best.drop.total.pct)}).` : 'Not enough data yet to see where people leave.';
  }

  function table(head, rows) {
    const t = el('table', null, 'board');
    const tr = el('tr');
    head.forEach((h) => tr.appendChild(el('th', h)));
    const thead = el('thead');
    thead.appendChild(tr);
    t.appendChild(thead);
    const tb = el('tbody');
    rows.forEach((r) => {
      const row = el('tr');
      r.forEach((c) => row.appendChild(el('td', c)));
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }
  const mapRows = (list, n = 12) => (list || []).slice(0, n).map((x) => [`${x.page} · ${x.name}`, String(x.mobile), String(x.desktop), String(x.total)]);

  function render(panel, data, error) {
    panel.replaceChildren();
    const head = el('div', null, 'panel-head');
    head.appendChild(el('div', '2AM shop funnel', 'panel-title'));
    const pick = el('div');
    DAYS.forEach((d) => {
      const b = el('button', `${d} days`, d === days ? 'btn btn-fill' : 'btn btn-line');
      b.type = 'button';
      b.addEventListener('click', () => { days = d; load(); });
      pick.appendChild(b);
    });
    head.appendChild(pick);
    panel.appendChild(head);
    if (error) { panel.appendChild(el('p', error, 'err')); return; }
    if (!data) { panel.appendChild(el('div', 'Loading…', 'skel')); return; }

    panel.appendChild(el('p', biggestDrop(data.steps)));
    panel.appendChild(table(['Step', 'Phone', 'Left (phone)', 'Computer', 'Left (computer)', 'Total'], funnelRows(data.steps)));
    panel.appendChild(el('h3', 'Sections seen (home + catalog)'));
    panel.appendChild(table(['Section', 'Phone', 'Computer', 'Total'], mapRows(data.sections)));
    panel.appendChild(el('h3', 'How far down they scrolled'));
    panel.appendChild(table(['Page · %', 'Phone', 'Computer', 'Total'], mapRows(data.scroll)));
    panel.appendChild(el('h3', 'Most tapped buttons'));
    panel.appendChild(table(['Page · button', 'Phone', 'Computer', 'Total'], mapRows(data.clicks, 15)));
    panel.appendChild(el('p', `${data.note} Quick Add skips "Opened options", so that step can be lower than the next one.`, 'panel-note'));
  }

  async function load() {
    const panel = document.getElementById('shop-funnel-panel');
    if (!panel || typeof window.fetchJSON !== 'function') return;
    render(panel, null);
    try {
      render(panel, await window.fetchJSON(`/api/analytics/funnel?days=${days}`));
    } catch (e) {
      render(panel, null, e.status === 404 ? 'The funnel report is not on the server yet (backend not deployed).' : 'Could not load the funnel.');
    }
  }

  if (typeof window !== 'undefined') window.loadShopFunnel = load;
  if (typeof module !== 'undefined') module.exports = { funnelRows, biggestDrop };
})();
