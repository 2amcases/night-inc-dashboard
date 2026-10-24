// Tests for shared/apicheck.js (the API checker logic). Run: npm test  (node --test test/)
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { LIMITS, mergeResults, parseEndpoint, reportMarkdown, runAll, runCheck, sanitizeEndpoints, worst } = require('../shared/apicheck.js');

const ep = (over = {}) => ({ id: 'e1', name: 'Test', method: 'GET', url: 'https://api.example.com/health', headers: {}, body: '', expectStatus: [], expectKeys: [], maxMs: 1500, ...over });
const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, ...init });
// A fake clock that moves `step` ms each time it is read, so response times are exact.
const clock = step => { let t = 0; return () => (t += step); };
const run = (endpoint, response, step = 100) => runCheck(endpoint, { fetchImpl: async () => { if (response instanceof Error) throw response; return response; }, now: clock(step) });
const result = (endpointId, ms, verdict = 'pass') => ({ endpointId, at: ms, verdict, ms, readable: true, problems: [], notes: [] });

// ── parseEndpoint ──────────────────────────────────────────────────────────────────────────────────────────────
test('parseEndpoint: a minimal form gives a tidy endpoint with sensible defaults', () => {
  const out = parseEndpoint({ name: '  My   API ', url: ' https://api.example.com/v1/items?x=1 ' }, 'id1');
  assert.ok(out.ok);
  assert.deepEqual(out.endpoint, { id: 'id1', name: 'My API', method: 'GET', url: 'https://api.example.com/v1/items?x=1', headers: {}, body: '', expectStatus: [], expectKeys: [], maxMs: 1500 });
});

test('parseEndpoint: only http and https addresses, with no password in the URL', () => {
  const bad = url => { const out = parseEndpoint({ name: 'x', url }); assert.equal(out.ok, false, url); return out.error; };
  for (const url of ['javascript:alert(1)', 'ftp://example.com/file', 'file:///etc/passwd', 'data:text/html,hi', 'not a url', '']) bad(url);
  assert.match(bad('https://user:secret@example.com/'), /username or password/);
  assert.equal(parseEndpoint({ name: 'x', url: 'http://localhost:5201/api/session' }).ok, true);
});

test('parseEndpoint: methods, bodies, status codes, keys and time limits are checked', () => {
  const good = { name: 'x', url: 'https://a.com' };
  assert.equal(parseEndpoint({ ...good, method: 'DELETE' }).ok, false);
  assert.equal(parseEndpoint({ ...good, method: 'get' }).ok, true);
  assert.equal(parseEndpoint({ ...good, method: 'GET', body: '{}' }).ok, false);
  assert.equal(parseEndpoint({ ...good, method: 'POST', body: '{}' }).ok, true);
  assert.equal(parseEndpoint({ ...good, method: 'POST', body: 'a'.repeat(LIMITS.body + 1) }).ok, false);
  const ok = parseEndpoint({ ...good, expectStatus: '200, 204 404', expectKeys: 'id, items,[]', maxMs: '300' });
  assert.ok(ok.ok && ok.endpoint.expectStatus.join() === '200,204,404' && ok.endpoint.expectKeys.join() === 'id,items,[]' && ok.endpoint.maxMs === 300);
  for (const code of ['99', '600', 'abc', '20.5']) assert.equal(parseEndpoint({ ...good, expectStatus: code }).ok, false, code);
  for (const ms of ['10', '70000', 'fast']) assert.equal(parseEndpoint({ ...good, maxMs: ms }).ok, false, ms);
  assert.equal(parseEndpoint({ name: '', url: 'https://a.com' }).ok, false);
  assert.equal(parseEndpoint({ name: 'a'.repeat(LIMITS.name + 1), url: 'https://a.com' }).ok, false);
});

test('parseEndpoint: headers must be Name: value, never forbidden or able to smuggle a new line', () => {
  const out = parseEndpoint({ name: 'x', url: 'https://a.com', headers: 'Authorization: Bearer abc\nX-Trace: 1' });
  assert.ok(out.ok && out.endpoint.headers.Authorization === 'Bearer abc' && out.endpoint.headers['X-Trace'] === '1');
  for (const headers of ['no colon here', ': empty name', 'Bad Name: x', 'Host: evil.com', 'Cookie: a=b', 'Origin: x', 'Content-Length: 5', 'X-A: ok\rX-B: injected']) {
    assert.equal(parseEndpoint({ name: 'x', url: 'https://a.com', headers }).ok, false, headers);
  }
  assert.equal(parseEndpoint({ name: 'x', url: 'https://a.com', headers: Array.from({ length: LIMITS.headers + 1 }, (_, i) => `X-${i}: v`).join('\n') }).ok, false);
});

test('a HEAD request has no body, so it cannot be asked for JSON keys', () => {
  assert.equal(parseEndpoint({ name: 'x', url: 'https://a.com', method: 'HEAD', expectKeys: 'id' }).ok, false);
  assert.equal(parseEndpoint({ name: 'x', url: 'https://a.com', method: 'HEAD' }).ok, true);
});

// ── runCheck ───────────────────────────────────────────────────────────────────────────────────────────────────
test('a healthy JSON endpoint passes and reports status, time, size and type', async () => {
  const r = await run(ep({ expectKeys: ['ok'] }), json({ ok: true }));
  assert.equal(r.verdict, 'pass');
  assert.equal(r.status, 200);
  assert.equal(r.ms, 100);
  assert.equal(r.bytes, 11);
  assert.equal(r.contentType, 'application/json');
  assert.equal(r.readable, true);
  assert.deepEqual([r.problems, r.notes], [[], []]);
});

test('the wrong status fails, and an expected non-2xx status passes', async () => {
  const failing = await run(ep(), new Response('nope', { status: 500 }));
  assert.equal(failing.verdict, 'fail');
  assert.match(failing.problems[0], /Status 500, expected a 2xx/);
  assert.equal((await run(ep({ expectStatus: [401] }), new Response('', { status: 401 }))).verdict, 'pass');
  assert.match((await run(ep({ expectStatus: [200, 204] }), new Response('', { status: 404 }))).problems[0], /expected 200 or 204/);
});

test('JSON checks: unreadable JSON, missing keys and "must be an array"', async () => {
  const broken = await run(ep(), new Response('{oops', { status: 200, headers: { 'content-type': 'application/json' } }));
  assert.match(broken.problems.join(' '), /does not parse/);
  assert.deepEqual((await run(ep({ expectKeys: ['id', 'name'] }), json({ id: 1 }))).problems, ['The key "name" is missing from the reply.']);
  assert.equal((await run(ep({ expectKeys: ['[]'] }), json([1, 2]))).verdict, 'pass');
  assert.deepEqual((await run(ep({ expectKeys: ['[]'] }), json({ a: 1 }))).problems, ['Expected a JSON array.']);
  assert.match((await run(ep({ expectKeys: ['id'] }), new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }))).problems.join(' '), /not JSON/);
});

test('warnings: slow replies, huge replies, an announced server and plain http', async () => {
  const slow = await run(ep({ maxMs: 150 }), json({ a: 1 }), 200);
  assert.equal(slow.verdict, 'warn');
  assert.match(slow.notes[0], /Slow: 200 ms \(limit 150 ms\)/);
  const big = await run(ep(), new Response('x'.repeat(LIMITS.bigBytes + 10), { status: 200, headers: { 'content-type': 'text/plain' } }));
  assert.equal(big.verdict, 'warn');
  assert.match(big.notes.join(' '), /Large reply: 1\.0 MB/);
  const powered = await run(ep(), new Response('hi', { status: 200, headers: { 'x-powered-by': 'Express' } }));
  assert.equal(powered.verdict, 'warn');
  assert.match(powered.notes.join(' '), /x-powered-by: Express/);
  const plain = await run(ep({ url: 'http://api.example.com/' }), json({}));
  assert.equal(plain.verdict, 'warn');
  assert.match(plain.notes[0], /not encrypted/);
});

test('a problem always beats a warning, and worst() ranks fail over warn over pass', async () => {
  const both = await run(ep({ maxMs: 50 }), new Response('x', { status: 503 }), 200);
  assert.equal(both.verdict, 'fail');
  assert.ok(both.notes.length > 0);
  assert.equal(worst(['pass', 'warn', 'pass']), 'warn');
  assert.equal(worst(['pass', 'fail', 'warn']), 'fail');
  assert.equal(worst([]), 'pass');
});

test('a blocked-by-CORS reply is a warning that says so, not a false failure', async () => {
  let calls = 0;
  const fetchImpl = async (_url, init) => { calls++; if (init.mode === 'no-cors') return { type: 'opaque', status: 0 }; throw new TypeError('Failed to fetch'); };
  const r = await runCheck(ep(), { fetchImpl, now: clock(10) });
  assert.equal(calls, 2);
  assert.equal(r.verdict, 'warn');
  assert.equal(r.readable, false);
  assert.match(r.notes[0], /CORS/);
  assert.equal(r.status, undefined);
});

test('an unreachable server fails with a plain explanation', async () => {
  const r = await run(ep(), new TypeError('Failed to fetch'));
  assert.equal(r.verdict, 'fail');
  assert.match(r.problems[0], /Could not reach it/);
});

test('a server that never answers fails after the time limit instead of hanging', async () => {
  const hang = (_url, init) => new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); });
  const r = await runCheck(ep(), { fetchImpl: hang, timeoutMs: 60, now: () => performance.now() });
  assert.equal(r.verdict, 'fail');
  assert.match(r.problems[0], /No answer within/);
});

test('requests never carry cookies or a referrer, are never cached, and send the body only for POST', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, init }); return json({}); };
  await runCheck(ep({ method: 'POST', body: '{"a":1}', headers: { Authorization: 'Bearer t' } }), { fetchImpl, now: clock(1) });
  await runCheck(ep({ method: 'GET', body: 'ignored' }), { fetchImpl, now: clock(1) });
  assert.equal(seen[0].init.credentials, 'omit');
  assert.equal(seen[0].init.referrerPolicy, 'no-referrer');
  assert.equal(seen[0].init.cache, 'no-store');
  assert.equal(seen[0].init.body, '{"a":1}');
  assert.deepEqual(seen[0].init.headers, { Authorization: 'Bearer t' });
  assert.equal(seen[1].init.body, undefined);
});

test('an https address that bounces to http is a failure', async () => {
  const redirected = { status: 200, headers: new Headers(), redirected: true, url: 'http://api.example.com/', body: null, arrayBuffer: async () => new ArrayBuffer(0) };
  const r = await run(ep(), redirected);
  assert.equal(r.verdict, 'fail');
  assert.match(r.problems.join(' '), /redirected from https to an unencrypted/);
});

test('a reply that breaks while being read is reported, not thrown', async () => {
  const broken = { status: 200, headers: new Headers(), body: null, arrayBuffer: async () => { throw new Error('connection reset'); } };
  const r = await run(ep(), broken);
  assert.equal(r.verdict, 'fail');
  assert.match(r.problems[0], /could not be read/);
});

test('a reply bigger than the read limit is cut off and flagged, not loaded in full', async () => {
  const r = await run(ep(), new Response(new Uint8Array(LIMITS.readBytes + 1000), { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
  assert.equal(r.bytes, LIMITS.readBytes);
  assert.match(r.notes.join(' '), /only the first part was read/);
});

// ── history, concurrency and saved data ────────────────────────────────────────────────────────────────────────
test('mergeResults keeps the latest first, caps the history, leaves other endpoints alone and drops deleted ones', () => {
  const before = { a: [result('a', 1), result('a', 2)], b: [result('b', 3)], gone: [result('gone', 4)] };
  const merged = mergeResults(before, [result('a', 5)], ['a', 'b'], 2);
  assert.deepEqual(merged.a.map(r => r.ms), [5, 1]);
  assert.deepEqual(merged.b.map(r => r.ms), [3]);
  assert.equal('gone' in merged, false);
  assert.deepEqual(before.a.map(r => r.ms), [1, 2]); // the old object is not changed
  assert.equal('late' in mergeResults({}, [result('late', 9)], ['a']), false);
});

test('two checks that finish one after the other both keep their results (no lost update)', () => {
  const afterA = mergeResults({}, [result('a', 1)], ['a', 'b']);
  const afterB = mergeResults(afterA, [result('b', 2)], ['a', 'b']);
  assert.deepEqual(Object.keys(afterB).sort(), ['a', 'b']);
});

test('runAll runs at most `limit` checks at once, keeps the order, and one failing run cannot sink the rest', async () => {
  let active = 0;
  let peak = 0;
  const list = Array.from({ length: 9 }, (_, i) => ep({ id: `e${i}`, name: `E${i}` }));
  const out = await runAll(list, async endpoint => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    if (endpoint.id === 'e4') throw new Error('boom');
    return result(endpoint.id, 1);
  }, 3);
  assert.equal(peak, 3);
  assert.deepEqual(out.map(r => r.endpointId), list.map(e => e.id));
  assert.equal(out[4].verdict, 'fail');
  assert.equal(out.filter(r => r.verdict === 'pass').length, 8);
  assert.deepEqual(await runAll([], async () => result('x', 1), 3), []);
});

test('sanitizeEndpoints repairs or drops saved data that is damaged, old or tampered with', () => {
  const good = ep({ id: 'keep-me-1234', headers: { 'X-Key': 'v' }, expectStatus: [200], expectKeys: ['id'] });
  const out = sanitizeEndpoints([good, null, 'text', 42, { name: 'no url' }, { name: 'bad scheme', url: 'javascript:alert(1)' }, { name: 'old', url: 'https://old.example.com/' }, { ...good, id: 'x'.repeat(500), name: 'long id' }]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], good);
  assert.equal(out[1].name, 'old');
  assert.equal(out[1].method, 'GET');
  assert.deepEqual(out[1].headers, {});
  assert.ok(out[1].id.length > 0 && out[2].id.length < 100);
  assert.deepEqual(sanitizeEndpoints(undefined), []);
  assert.deepEqual(sanitizeEndpoints({ not: 'a list' }), []);
  assert.equal(sanitizeEndpoints(Array.from({ length: 500 }, (_, i) => ({ name: `n${i}`, url: 'https://a.com/' }))).length, 100);
});

// ── reportMarkdown ─────────────────────────────────────────────────────────────────────────────────────────────
test('the report counts results, lists every endpoint and spells out problems; pipes cannot break the table', async () => {
  const good = ep({ id: 'a', name: 'Health | main' });
  const bad = ep({ id: 'b', name: 'Orders', url: 'https://api.example.com/orders' });
  const never = ep({ id: 'c', name: 'Not run yet' });
  const rows = [
    { endpoint: good, result: await run(good, json({ ok: 1 })) },
    { endpoint: bad, result: await run(bad, new Response('x', { status: 500 })) },
    { endpoint: never },
  ];
  const md = reportMarkdown(rows, new Date('2026-10-24T12:30:00Z'));
  assert.match(md, /^# API check report/);
  assert.match(md, /Run 2026-10-24 12:30 UTC\. 2 of 3 endpoints checked: 1 pass, 0 warn, 1 fail\./);
  assert.match(md, /\| Health \\\| main \| PASS \| 200 \| 100 ms \| 8 B \|/);
  assert.match(md, /\| Orders \| FAIL \| 500 \|/);
  assert.match(md, /\| Not run yet \| not run \| - \| - \| - \|/);
  assert.match(md, /### Orders\n\nGET https:\/\/api\.example\.com\/orders\n\n- Problem: Status 500, expected a 2xx\./);
});
