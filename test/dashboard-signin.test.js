// Signing in, expiring and signing in again. Run: node --test test/
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../shared/dashboard.js'), 'utf8');

function open(stored) {
  const store = new Map(stored ? [['nighthq_dash_token', stored]] : []);
  const items = {}; const timers = []; let ready;
  const item = () => { const on = {}; return { style: {}, value: '', innerHTML: '', on, addEventListener: (n, f) => (on[n] ??= []).push(f) }; };
  const context = vm.createContext({
    window: { addEventListener() {}, dispatchEvent() {} }, Event: class {}, console, Intl, Date, setInterval: (f) => timers.push(f),
    sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    document: { addEventListener: (_n, f) => { ready = f; }, querySelector: () => null, getElementById: (id) => (items[id] ??= item()) },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => (String(url).endsWith('/login') ? { success: true, token: 'new' } : { valid: true }) }),
  });
  vm.runInContext(source, context);
  return { start: () => ready(), items, timers, store, context };
}
const signIn = async (page) => { page.items['auth-input'].value = 'x'; await page.items['auth-submit'].on.click[0](); };

test('after an expired login you can sign in again without a reload', async () => {
  const page = open('old');
  await page.start();
  assert.equal(page.items['dashboard-content'].style.display, 'block');
  vm.runInContext('showAuthGate()', page.context);
  await signIn(page);
  assert.equal(page.store.get('nighthq_dash_token'), 'new');
  assert.equal(page.items['auth-input'].value, '');
});

test('signing in twice leaves one action per button and one timer', async () => {
  const page = open();
  await page.start();
  await signIn(page); await signIn(page); await signIn(page);
  assert.equal(page.items['cpn-create-btn'].on.click.length, 1);
  assert.equal(page.items['close-month-btn'].on.click.length, 1);
  assert.equal(page.timers.length, 1);
});

test('no personal email on the public pages', () => {
  for (const file of ['live.html', 'index.html']) assert.doesNotMatch(readFileSync(join(__dirname, '..', file), 'utf8'), /@gmail\.com/);
});
