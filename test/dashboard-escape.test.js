// The live dashboard must show outside text as text. Run: node --test test/
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../shared/dashboard.js'), 'utf8');
const page = readFileSync(join(__dirname, '../live.html'), 'utf8');
const EVIL = `<img src=x onerror=alert(1)>"'\``;

// Runs dashboard.js with a fake page and a backend whose every text value is an attack.
function open(reply) {
  const panels = {};
  const context = vm.createContext({
    window: { addEventListener() {}, dispatchEvent() {} }, Event: class {}, console, Intl, Date, setInterval() {},
    sessionStorage: { getItem: () => 'token', setItem() {}, removeItem() {} },
    document: { addEventListener() {}, querySelector: () => null, getElementById: (id) => (panels[id] ??= { style: {}, addEventListener() {}, innerHTML: '' }) },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => reply(String(url)) }),
  });
  vm.runInContext(source, context);
  return { context, panels };
}

const e = EVIL;
const day = [{ cents: 1, count: 1 }, { cents: 2, count: 2 }];
const everything = {
  source: 'live', note: e, insight: e, generatedWith: e, services: [{ status: e, name: e, detail: e }], connections: [{ status: e, name: e, detail: e }],
  dailyTrend: day, apps: [{ app: e, dailyTrend: day, latestBuild: { version: e, processingState: e, uploadedDate: e } }, { app: e, error: e }],
  tiers: [{ tier: e, accounts: e }], by_tier: [{ tier: e, accounts: e }], byChannel: [{ channel: e, count: e }], byTemplate: [{ template: e, count: e }], recent: [{ channel: e, template: e, recipient: e, status: e, created_at: e }],
  entries: [{ rank: e, handle: e, spots: e, xp: e }], winners: [{ rank: e, winnerHandle: e, metricValue: e, code: e, message: e, month: e }],
  history: [{ rank: e, winnerHandle: e, code: e, month: e }], month: e, metricLabel: e, leaderboardSource: e, leaderboardPeriod: e,
  modules: [{ module: e, metric: e, last30Days: e }], coupons: [{ code: e, description: e, discount_type: 'fixed', discount_value: e, expires_at: e }],
};

test('no panel turns text from the backend into markup', async () => {
  const { context, panels } = open(() => everything);
  const loaders = [...source.matchAll(/^async function (load\w+)\(/gm)].map((m) => m[1]);
  assert.ok(loaders.length >= 11);
  for (const name of loaders) await context[name]();
  const html = Object.values(panels).map((p) => p.innerHTML).join('\n');
  assert.ok(html.includes('&#60;img'), 'the attack text reached the page');
  assert.doesNotMatch(html, /<img/);
});

test('every backend value in a template is escaped, a number or our own markup', () => {
  const templates = source.slice(source.indexOf('async function load'), source.indexOf('async function createCoupon'));
  const raw = [...templates.matchAll(/\$\{([a-z]+\.[\w.]+)\}/g)].map((m) => m[1]).filter((x) => x !== 'CONFIG.BACKEND_URL' && !/\.length$/.test(x));
  // These four are written with textContent, or are an HTTP status number.
  assert.deepEqual([...new Set(raw)].sort(), ['c.discount_value', 'd.period', 'd.winner', 'res.status']);
});

test('the page only runs its own script files', () => {
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(inline.length, 1);
  const hash = createHash('sha256').update(inline[0][1]).digest('base64');
  assert.ok(page.includes(`script-src 'self' 'sha256-${hash}'`), `put this hash in live.html: sha256-${hash}`);
  assert.doesNotMatch(page, /\son\w+=/);
});
