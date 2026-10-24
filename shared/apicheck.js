/* API endpoint checker: the logic, with no screen, so it can be tested with a pretend `fetch`.
   Used by shared/apicheck-panel.js on live.html; tested by test/apicheck.test.js (node --test).

     parseEndpoint(form)          -> { ok, endpoint } or { ok:false, error }
     runCheck(endpoint, options)  -> one result: pass / warn / fail, with the reasons
     runAll(list, run, limit)     -> results a few at a time
     mergeResults(...)            -> history that cannot lose updates
     sanitizeEndpoints(raw)       -> saved data, repaired or dropped
     reportMarkdown(rows)         -> a Markdown report

   What a browser can and cannot see: a page may only read another site's reply when that site allows it (CORS), and only
   a few headers are visible. When the real request is blocked we try a second "no-cors" request that cannot be read but
   proves the server answered, and say so plainly instead of guessing. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ApiCheck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = { name: 60, url: 2000, headers: 12, headerValue: 500, body: 64 * 1024, maxMs: 60000, readBytes: 8 * 1024 * 1024, bigBytes: 1024 * 1024, timeoutMs: 10000 };
  const METHODS = ['GET', 'HEAD', 'POST'];
  // A browser refuses to let a page set these, and a header that smuggles a new line could split the request.
  const BANNED_HEADERS = /^(host|content-length|connection|cookie|set-cookie|origin|referer|user-agent|transfer-encoding|upgrade|te|trailer|proxy-.*|sec-.*)$/i;
  const TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

  const newId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'e' + Math.random().toString(36).slice(2) + Date.now().toString(36));

  /** Turn what was typed into a safe, tidy endpoint, or say what is wrong. */
  function parseEndpoint(form, id) {
    const name = String(form.name == null ? '' : form.name).trim().replace(/\s+/g, ' ');
    if (!name) return { ok: false, error: 'Give the endpoint a name.' };
    if (name.length > LIMITS.name) return { ok: false, error: 'Names are ' + LIMITS.name + ' characters or fewer.' };
    const method = String(form.method == null ? 'GET' : form.method).toUpperCase();
    if (!METHODS.includes(method)) return { ok: false, error: 'Method must be GET, HEAD or POST.' };
    const rawUrl = String(form.url == null ? '' : form.url).trim();
    if (!rawUrl || rawUrl.length > LIMITS.url) return { ok: false, error: 'Enter the endpoint URL.' };
    let url;
    try { url = new URL(rawUrl); } catch (e) { return { ok: false, error: 'That is not a valid URL. Start it with https:// (or http://).' }; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'Only http:// and https:// addresses can be checked.' };
    if (url.username || url.password) return { ok: false, error: 'Do not put a username or password in the URL. Use a header instead.' };
    const headers = {};
    const lines = String(form.headers == null ? '' : form.headers).split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length > LIMITS.headers) return { ok: false, error: 'At most ' + LIMITS.headers + ' headers.' };
    for (const line of lines) {
      const colon = line.indexOf(':');
      const key = colon > 0 ? line.slice(0, colon).trim() : '';
      const value = colon > 0 ? line.slice(colon + 1).trim() : '';
      if (!key || !TOKEN.test(key)) return { ok: false, error: 'Header "' + line.slice(0, 40) + '" must look like Name: value.' };
      if (BANNED_HEADERS.test(key)) return { ok: false, error: 'The browser does not allow setting the ' + key + ' header.' };
      if (value.length > LIMITS.headerValue || /[\r\n\u0000]/.test(value)) return { ok: false, error: 'The value of ' + key + ' is not allowed.' };
      headers[key] = value;
    }
    const body = String(form.body == null ? '' : form.body);
    if (body.length > LIMITS.body) return { ok: false, error: 'The request body is too large (64 KB at most).' };
    if (body && method !== 'POST') return { ok: false, error: 'Only POST requests can have a body.' };
    const expectStatus = [];
    for (const part of String(form.expectStatus == null ? '' : form.expectStatus).split(/[\s,]+/).filter(Boolean)) {
      const code = Number(part);
      if (!Number.isInteger(code) || code < 100 || code > 599) return { ok: false, error: '"' + part + '" is not an HTTP status code (100 to 599).' };
      expectStatus.push(code);
    }
    const expectKeys = String(form.expectKeys == null ? '' : form.expectKeys).split(/[\s,]+/).filter(Boolean).slice(0, 30);
    if (expectKeys.length && method === 'HEAD') return { ok: false, error: 'A HEAD request returns no body, so it cannot be checked for JSON keys.' };
    const maxMs = Number(form.maxMs === undefined || form.maxMs === '' || form.maxMs === null ? 1500 : form.maxMs);
    if (!Number.isFinite(maxMs) || maxMs < 50 || maxMs > LIMITS.maxMs) return { ok: false, error: 'The time limit must be between 50 and ' + LIMITS.maxMs + ' milliseconds.' };
    return { ok: true, endpoint: { id: id || newId(), name, method, url: url.toString(), headers, body, expectStatus, expectKeys, maxMs: Math.round(maxMs) } };
  }

  const sizeLabel = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B';

  /** Read at most `limit` bytes of a response. */
  async function readLimited(res, limit) {
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    if (!reader) {
      const all = new Uint8Array(await res.arrayBuffer());
      return all.length > limit ? { bytes: all.slice(0, limit), truncated: true } : { bytes: all, truncated: false };
    }
    const chunks = [];
    let total = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      chunks.push(part.value);
      total += part.value.length;
      if (total > limit) { await reader.cancel(); break; }
    }
    const bytes = new Uint8Array(Math.min(total, limit));
    let at = 0;
    for (const chunk of chunks) {
      const room = bytes.length - at;
      if (room <= 0) break;
      bytes.set(chunk.length > room ? chunk.slice(0, room) : chunk, at);
      at += Math.min(chunk.length, room);
    }
    return { bytes, truncated: total > limit };
  }

  /** Make the request and judge the answer. Never throws: every problem becomes part of the result. */
  async function runCheck(endpoint, options) {
    options = options || {};
    const doFetch = options.fetchImpl || ((...a) => fetch(...a));
    const now = options.now || (() => performance.now());
    const timeoutMs = options.timeoutMs || LIMITS.timeoutMs;
    const result = { endpointId: endpoint.id, at: Date.now(), verdict: 'pass', ms: 0, readable: false, problems: [], notes: [] };
    const problems = result.problems;
    const notes = result.notes;
    if (endpoint.url.startsWith('http:')) notes.push('This address is not encrypted (http). Anyone on the network can read or change what is sent.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = now();
    let res;
    try {
      res = await doFetch(endpoint.url, {
        method: endpoint.method,
        headers: endpoint.headers,
        body: endpoint.method === 'POST' && endpoint.body ? endpoint.body : undefined,
        cache: 'no-store', credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
    } catch (error) {
      result.ms = Math.round(now() - started);
      clearTimeout(timer);
      if (controller.signal.aborted) {
        problems.push('No answer within ' + timeoutMs / 1000 + ' seconds.');
      } else {
        // Browsers say only "failed to fetch" for a network problem and a CORS block alike. A no-cors request that
        // succeeds proves the server answered even though this page may not read the answer.
        let reachable = false;
        try {
          const probe = new AbortController();
          const probeTimer = setTimeout(() => probe.abort(), Math.min(timeoutMs, 5000));
          const answer = await doFetch(endpoint.url, { method: endpoint.method === 'POST' ? 'GET' : endpoint.method, mode: 'no-cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: probe.signal });
          clearTimeout(probeTimer);
          reachable = answer.type === 'opaque' || answer.status === 0;
        } catch (e) { reachable = false; }
        if (reachable) {
          result.verdict = 'warn';
          notes.push('The server answered, but the browser will not let this page read the reply (the server does not allow it, called CORS). The status, size and body cannot be checked from here.');
          return result;
        }
        problems.push('Could not reach it. Check the address, your connection and the certificate (a blocked mixed-content request from an https page also looks like this).');
      }
      result.verdict = 'fail';
      return result;
    }
    try {
      const read = await readLimited(res, LIMITS.readBytes);
      result.ms = Math.round(now() - started);
      result.readable = true;
      result.status = res.status;
      result.bytes = read.bytes.length;
      const type = res.headers.get('content-type') || '';
      result.contentType = type.split(';')[0].trim().toLowerCase() || undefined;
      if (read.truncated) notes.push('The reply is larger than ' + sizeLabel(LIMITS.readBytes) + '; only the first part was read.');
      const ok = endpoint.expectStatus.length ? endpoint.expectStatus.includes(res.status) : res.status >= 200 && res.status < 300;
      if (!ok) problems.push('Status ' + res.status + (endpoint.expectStatus.length ? ', expected ' + endpoint.expectStatus.join(' or ') : ', expected a 2xx') + '.');
      const isJson = (result.contentType || '').includes('json');
      let parsed;
      let parsedOk = false;
      if (endpoint.method !== 'HEAD' && read.bytes.length && (isJson || endpoint.expectKeys.length)) {
        try { parsed = JSON.parse(new TextDecoder().decode(read.bytes)); parsedOk = true; }
        catch (e) {
          if (isJson) problems.push('The reply says it is JSON but it does not parse.');
          else if (endpoint.expectKeys.length) problems.push('Expected JSON keys, but the reply is not JSON.');
        }
      }
      if (parsedOk && endpoint.expectKeys.length) {
        for (const key of endpoint.expectKeys) {
          if (key === '[]') { if (!Array.isArray(parsed)) problems.push('Expected a JSON array.'); }
          else if (Array.isArray(parsed) || typeof parsed !== 'object' || parsed === null || !(key in parsed)) problems.push('The key "' + key + '" is missing from the reply.');
        }
      }
      if (endpoint.expectKeys.length && !parsedOk && !problems.some(p => p.includes('JSON'))) problems.push('Expected JSON keys, but the reply is empty.');
      if (result.ms > endpoint.maxMs) notes.push('Slow: ' + result.ms + ' ms (limit ' + endpoint.maxMs + ' ms).');
      if (result.bytes >= LIMITS.bigBytes) notes.push('Large reply: ' + sizeLabel(result.bytes) + ' once unpacked. Browsers usually receive it compressed, but it still takes time to download and read on a phone.');
      const powered = res.headers.get('x-powered-by');
      if (powered) notes.push('The server announces its software (x-powered-by: ' + powered.slice(0, 40) + '). Turn this header off; it helps attackers pick exploits.');
      if (res.redirected && res.url && endpoint.url.startsWith('https:') && res.url.startsWith('http:')) problems.push('It redirected from https to an unencrypted http address.');
    } catch (error) {
      result.ms = Math.round(now() - started);
      problems.push(controller.signal.aborted ? 'The reply stopped arriving after ' + timeoutMs / 1000 + ' seconds.' : 'The reply could not be read.');
    }
    clearTimeout(timer);
    result.verdict = problems.length ? 'fail' : notes.some(n => /^(Slow|Large|The server announces|This address is not encrypted)/.test(n)) ? 'warn' : 'pass';
    return result;
  }

  /** Worst verdict of a set: fail beats warn beats pass. */
  const worst = verdicts => verdicts.includes('fail') ? 'fail' : verdicts.includes('warn') ? 'warn' : 'pass';

  /** Run checks a few at a time, keeping the order. A run that throws becomes a failed result. */
  async function runAll(list, run, limit) {
    limit = limit || 3;
    const out = new Array(list.length);
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const index = next++;
        try { out[index] = await run(list[index]); }
        catch (e) { out[index] = { endpointId: list[index].id, at: Date.now(), verdict: 'fail', ms: 0, readable: false, problems: ['The check could not be run.'], notes: [] }; }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, list.length)) }, worker));
    return out;
  }

  /** Newest first, at most `keep` per endpoint, deleted endpoints dropped; never touches the object passed in. */
  function mergeResults(current, fresh, endpointIds, keep) {
    keep = keep || 10;
    const alive = new Set(endpointIds);
    const next = {};
    for (const id of Object.keys(current || {})) if (alive.has(id)) next[id] = current[id];
    for (const r of fresh) if (alive.has(r.endpointId)) next[r.endpointId] = [r, ...(next[r.endpointId] || [])].slice(0, keep);
    return next;
  }

  /** Saved data goes back through the same rules as typed data; damaged or tampered entries are repaired or dropped. */
  function sanitizeEndpoints(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const e of raw.slice(0, 400)) {
      if (!e || typeof e !== 'object') continue;
      const headerLines = e.headers && typeof e.headers === 'object' ? Object.entries(e.headers).map(([k, v]) => k + ': ' + String(v)).join('\n') : '';
      const id = typeof e.id === 'string' && /^[\w-]{8,64}$/.test(e.id) && !seen.has(e.id) ? e.id : newId();
      const parsed = parseEndpoint({
        name: typeof e.name === 'string' ? e.name : '', method: typeof e.method === 'string' ? e.method : 'GET', url: typeof e.url === 'string' ? e.url : '',
        headers: headerLines, body: typeof e.body === 'string' ? e.body : '',
        expectStatus: Array.isArray(e.expectStatus) ? e.expectStatus.join(',') : '', expectKeys: Array.isArray(e.expectKeys) ? e.expectKeys.join(',') : '',
        maxMs: typeof e.maxMs === 'number' ? e.maxMs : undefined,
      }, id);
      if (parsed.ok) { seen.add(id); out.push(parsed.endpoint); }
      if (out.length >= 100) break;
    }
    return out;
  }

  const cell = text => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const mark = v => v === 'pass' ? 'PASS' : v === 'warn' ? 'WARN' : v === 'fail' ? 'FAIL' : 'not run';

  /** A Markdown report of the latest results. */
  function reportMarkdown(rows, when) {
    when = when || new Date();
    const done = rows.filter(r => r.result);
    const counts = { pass: 0, warn: 0, fail: 0 };
    done.forEach(r => counts[r.result.verdict]++);
    const lines = ['# API check report', '',
      'Run ' + when.toISOString().slice(0, 16).replace('T', ' ') + ' UTC. ' + done.length + ' of ' + rows.length + ' endpoints checked: ' + counts.pass + ' pass, ' + counts.warn + ' warn, ' + counts.fail + ' fail.', '',
      '| Endpoint | Result | Status | Time | Size |', '| --- | --- | ---: | ---: | ---: |'];
    for (const row of rows) {
      const r = row.result;
      lines.push('| ' + cell(row.endpoint.name) + ' | ' + mark(r && r.verdict) + ' | ' + (r && r.status != null ? r.status : '-') + ' | ' + (r ? r.ms + ' ms' : '-') + ' | ' + (r && r.bytes != null ? sizeLabel(r.bytes) : '-') + ' |');
    }
    const detail = rows.filter(r => r.result && (r.result.problems.length || r.result.notes.length));
    if (detail.length) {
      lines.push('', '## Details');
      for (const row of detail) {
        lines.push('', '### ' + row.endpoint.name, '', row.endpoint.method + ' ' + row.endpoint.url, '');
        row.result.problems.forEach(p => lines.push('- Problem: ' + p));
        row.result.notes.forEach(n => lines.push('- Note: ' + n));
      }
    }
    return lines.join('\n');
  }

  return { LIMITS, parseEndpoint, runCheck, runAll, mergeResults, sanitizeEndpoints, reportMarkdown, worst, sizeLabel };
});
