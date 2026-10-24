/* API checker panel for live.html. The logic is in shared/apicheck.js (tested); this file is only the screen.
   Everything shown is put on the page with textContent (never innerHTML), because this page holds the dashboard login
   token in sessionStorage and an endpoint name or a reply must never be able to run code here.

   Saved: endpoint list and the last results in localStorage. Header VALUES (tokens) are NOT saved there: they live in
   sessionStorage only, so they disappear when the tab closes. The checks go straight from this browser to the address
   entered: no cookies, no referrer, and never the dashboard token. */
(function () {
  'use strict';
  const A = window.ApiCheck;
  const EP_KEY = 'nighthq_apicheck_endpoints';
  const RES_KEY = 'nighthq_apicheck_results';
  const HDR_KEY = 'nighthq_apicheck_headers'; // sessionStorage: { endpointId: { 'Header-Name': 'value' } }
  const HISTORY = 10;
  const STARTERS = [
    { name: 'Mambru backend health', url: 'https://mega-backend-production.up.railway.app/', expectStatus: '200', expectKeys: 'status, service', maxMs: 1500 },
    { name: '2AM store products', url: 'https://cungus-production.up.railway.app/api/products', expectStatus: '200', expectKeys: 'products, total', maxMs: 2500 },
  ];
  const LABEL = { pass: 'Pass', warn: 'Warning', fail: 'Fail' };

  const read = (store, key, fallback) => { try { const v = JSON.parse(store.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; } };
  const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked: the panel still works for this visit */ } };

  // Header values are kept apart from the saved list.
  const sessionHeaders = () => read(sessionStorage, HDR_KEY, {});
  const withValues = e => ({ ...e, headers: { ...e.headers, ...(sessionHeaders()[e.id] || {}) } });
  const stripValues = e => ({ ...e, headers: Object.fromEntries(Object.keys(e.headers).map(k => [k, ''])) });

  let endpoints = A.sanitizeEndpoints(read(localStorage, EP_KEY, []));
  let results = read(localStorage, RES_KEY, {});
  let editing = null;
  let selected = null;
  let running = new Set();
  let status = 'Add an endpoint, then press Check.';
  let error = '';
  let form = null; // the form's inputs, so they survive re-renders

  function persist() {
    write(localStorage, EP_KEY, endpoints.map(stripValues));
    write(localStorage, RES_KEY, results);
  }

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== undefined && kid !== null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }

  const latest = id => (results[id] || [])[0];

  async function check(wanted) {
    const posts = wanted.filter(e => e.method === 'POST');
    // A POST really is sent and may create or change data on that server, so it needs a yes every time.
    const confirmed = !posts.length || window.confirm('These endpoints will send a real POST request, which may create or change data on the server:\n\n' + posts.map(e => e.name).join('\n') + '\n\nSend it?');
    const targets = confirmed ? wanted : wanted.filter(e => e.method !== 'POST');
    if (!targets.length) { status = 'Nothing was sent.'; render(); return; }
    error = '';
    targets.forEach(t => running.add(t.id));
    status = 'Checking ' + targets.length + (targets.length === 1 ? ' endpoint' : ' endpoints') + '…';
    render();
    const done = await A.runAll(targets, t => A.runCheck(withValues(t)), 3);
    targets.forEach(t => running.delete(t.id));
    // Merge into the LATEST data (the user may have edited or deleted endpoints while this ran).
    results = A.mergeResults(results, done, endpoints.map(e => e.id), HISTORY);
    persist();
    selected = done[0].endpointId;
    status = done.length + ' checked. Overall: ' + LABEL[A.worst(done.map(r => r.verdict))].toLowerCase() + '.' + (confirmed ? '' : ' POST endpoints were skipped.');
    render();
  }

  function submit() {
    const f = form;
    const parsed = A.parseEndpoint({ name: f.name.value, method: f.method.value, url: f.url.value, headers: f.headers.value, body: f.body.value, expectStatus: f.expectStatus.value, expectKeys: f.expectKeys.value, maxMs: f.maxMs.value }, editing || undefined);
    if (!parsed.ok) { error = parsed.error; render(); return; }
    error = '';
    // Keep the header values for this session only.
    const all = sessionHeaders();
    all[parsed.endpoint.id] = parsed.endpoint.headers;
    write(sessionStorage, HDR_KEY, all);
    endpoints = editing ? endpoints.map(e => e.id === editing ? parsed.endpoint : e) : [...endpoints, parsed.endpoint];
    status = editing ? 'Endpoint updated.' : 'Endpoint added.';
    editing = null;
    persist();
    render(true);
  }

  function remove(id) {
    endpoints = endpoints.filter(e => e.id !== id);
    delete results[id];
    const all = sessionHeaders(); delete all[id]; write(sessionStorage, HDR_KEY, all);
    if (selected === id) selected = null;
    if (editing === id) editing = null;
    persist();
    render(true);
  }

  function addStarters() {
    const known = new Set(endpoints.map(e => e.url));
    const fresh = STARTERS.map(s => A.parseEndpoint(s)).filter(p => p.ok && !known.has(p.endpoint.url)).map(p => p.endpoint);
    endpoints = [...endpoints, ...fresh];
    persist();
    status = fresh.length ? 'Added ' + fresh.length + ' of your own endpoints.' : 'Your starter endpoints are already here.';
    render();
  }

  function downloadReport() {
    const rows = endpoints.map(e => ({ endpoint: e, result: latest(e.id) }));
    const md = A.reportMarkdown(rows);
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = h('a', { href: url, download: 'api-check-report.md' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status = 'Saved api-check-report.md.';
    render();
  }

  function editForm() {
    const e = editing ? endpoints.find(x => x.id === editing) : null;
    const hv = e ? withValues(e).headers : {};
    const input = (name, label, attrs) => h('input', { class: 'apc-field', 'aria-label': label, 'data-f': name, ...attrs });
    const f = {
      name: input('name', 'Name', { placeholder: 'Name (for example Orders API)', maxlength: 60, value: e ? e.name : '' }),
      method: h('select', { class: 'apc-field apc-method', 'aria-label': 'Method' }, ['GET', 'HEAD', 'POST'].map(m => h('option', { value: m }, m))),
      url: input('url', 'URL', { placeholder: 'https://api.example.com/health', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', maxlength: 2000, value: e ? e.url : '' }),
      expectStatus: input('expectStatus', 'Expected status codes', { placeholder: 'Expected status (blank = any 2xx)', value: e ? e.expectStatus.join(', ') : '' }),
      maxMs: input('maxMs', 'Slow after milliseconds', { placeholder: 'Slow after (ms)', inputmode: 'numeric', value: e ? String(e.maxMs) : '1500' }),
      expectKeys: input('expectKeys', 'Required JSON keys', { placeholder: 'Required JSON keys, comma separated (use [] for an array)', value: e ? e.expectKeys.join(', ') : '' }),
      headers: h('textarea', { class: 'apc-field apc-text', 'aria-label': 'Headers', rows: 3, placeholder: 'Headers, one per line\nAuthorization: Bearer …' }),
      body: h('textarea', { class: 'apc-field apc-text', 'aria-label': 'Request body', rows: 3, placeholder: 'Request body (POST only, for example JSON)' }),
    };
    f.method.value = e ? e.method : 'GET';
    f.headers.value = Object.entries(hv).map(([k, v]) => k + ': ' + v).join('\n');
    f.body.value = e ? e.body : '';
    form = f;
    return h('div', { class: 'apc-form' },
      f.name,
      h('div', { class: 'apc-row' }, f.method, f.url),
      h('div', { class: 'apc-row' }, f.expectStatus, f.maxMs),
      f.expectKeys, f.headers, f.body,
      h('div', { class: 'apc-row' },
        h('button', { class: 'btn btn-fill apc-btn', onclick: submit }, editing ? 'Save changes' : 'Add endpoint'),
        editing ? h('button', { class: 'btn btn-line apc-btn', onclick: () => { editing = null; error = ''; render(true); } }, 'Cancel') : null));
  }

  function resultBlock(e) {
    const r = latest(e.id);
    if (!r) return h('p', { class: 'apc-muted' }, 'Not checked yet.');
    return h('div', { class: 'apc-detail' },
      h('p', null, h('span', { class: 'apc-badge apc-' + r.verdict }, LABEL[r.verdict]), ' ',
        [r.readable ? 'Status ' + r.status : null, r.ms + ' ms', r.bytes != null ? A.sizeLabel(r.bytes) : null, r.contentType].filter(Boolean).join(' · ')),
      r.problems.map(t => h('p', { class: 'err' }, t)),
      r.notes.map(t => h('p', { class: 'apc-muted' }, t)),
      !r.problems.length && !r.notes.length ? h('p', { class: 'apc-muted' }, 'Everything checked out.') : null,
      (results[e.id] || []).length > 1 ? h('p', { class: 'apc-muted' }, 'Recent: ' + results[e.id].map(x => LABEL[x.verdict] + ' ' + x.ms + ' ms').join(' · ')) : null);
  }

  function render(rebuildForm) {
    const root = document.getElementById('apicheck-panel');
    if (!root) return;
    const formKeep = !rebuildForm && form && root.querySelector('.apc-form') ? root.querySelector('.apc-form') : null;
    const anyRun = endpoints.some(e => latest(e.id));
    const list = endpoints.length ? h('div', { class: 'apc-list' }, endpoints.map(e => {
      const r = latest(e.id);
      return h('div', { class: 'apc-item' },
        h('button', { class: 'apc-main', onclick: () => { selected = e.id; render(); }, 'aria-label': 'Show details for ' + e.name },
          h('span', { class: 'apc-badge ' + (r ? 'apc-' + r.verdict : 'apc-none') }, running.has(e.id) ? 'Checking' : r ? LABEL[r.verdict] : 'Not run'),
          h('span', { class: 'apc-name' }, h('strong', null, e.name), h('span', { class: 'apc-muted apc-url' }, e.method + ' ' + e.url)),
          h('span', { class: 'apc-muted apc-meta' }, r ? (r.status != null ? r.status : '?') + ' · ' + r.ms + ' ms' : '')),
        h('button', { class: 'btn btn-line apc-btn', disabled: running.has(e.id), onclick: () => check([e]) }, 'Check'),
        h('button', { class: 'btn btn-line apc-btn', onclick: () => { editing = e.id; error = ''; render(true); } }, 'Edit'),
        h('button', { class: 'btn btn-line apc-btn apc-danger', 'aria-label': 'Delete ' + e.name, onclick: () => remove(e.id) }, 'Delete'));
    })) : h('p', { class: 'apc-muted' }, 'No endpoints yet.');
    const sel = selected ? endpoints.find(e => e.id === selected) : null;
    const nodes = [
      h('div', { class: 'panel-head' }, h('div', { class: 'panel-title' }, 'API checker'), h('span', { class: 'badge live' }, 'Browser checks')),
      h('div', { class: 'apc-row apc-actions' },
        h('button', { class: 'btn btn-fill apc-btn', disabled: !endpoints.length || running.size > 0, onclick: () => check(endpoints) }, 'Check all'),
        h('button', { class: 'btn btn-line apc-btn', disabled: !anyRun, onclick: downloadReport }, 'Download report (.md)'),
        !endpoints.length ? h('button', { class: 'btn btn-line apc-btn', onclick: addStarters }, 'Add my starter endpoints') : null),
      h('p', { class: 'apc-muted', role: 'status' }, status),
      error ? h('p', { class: 'err', role: 'alert' }, error) : null,
      list,
      sel ? h('div', { class: 'apc-sel' }, h('h3', { class: 'apc-h' }, 'Result: ' + sel.name), resultBlock(sel)) : null,
      h('h3', { class: 'apc-h' }, editing ? 'Edit endpoint' : 'Add an endpoint'),
      formKeep || editForm(),
      h('p', { class: 'panel-note' }, 'Checks go straight from this browser to the address you enter, with no cookies, no referrer and never the dashboard login. Header values (tokens) are kept only until this tab closes. A page can only read a reply when the server allows it (CORS); if not, the checker says so, and it cannot see headers like x-powered-by that way. A POST check really sends the request and can change data on that server, so you are asked first. Only check addresses you own or have permission to test.'),
    ];
    root.replaceChildren(...nodes.filter(Boolean)); // an absent piece is null, and null must not become the text "null"
  }

  document.addEventListener('DOMContentLoaded', () => render(true));
})();
