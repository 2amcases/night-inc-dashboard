// Tests for shared/shop-reviews-panel.js (the 2AM reviews panel's text). Run: node --test test/
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { orderLine, sortReviews } = require('../shared/shop-reviews-panel.js');

test('an order line says what was bought and where the review email stands', () => {
  const base = { createdAt: '2026-12-01T12:00:00Z', items: [{ id: '2am-the-virgil', name: 'The Virgil Zip-Up Hoodie' }], email: 'a@b.co' };
  assert.match(orderLine({ ...base, deliveredAt: null, followup: 'waiting' }), /The Virgil Zip-Up Hoodie · a@b\.co · not delivered yet$/);
  assert.match(orderLine({ ...base, deliveredAt: '2026-12-10T12:00:00Z', followup: 'waiting' }), /delivered .*, email ready /);
  assert.match(orderLine({ ...base, deliveredAt: '2026-12-10T12:00:00Z', followup: 'sent' }), /review email sent$/);
  assert.match(orderLine({ items: [], createdAt: null }), /\(no items\) · no email/);
});

test('product reviews split into to-check and decided; buying-experience stars stay separate', () => {
  const r = sortReviews([
    { id: 1, stage: 'week1', status: 'pending' },
    { id: 2, stage: 'week1', status: 'approved' },
    { id: 3, stage: 'checkout', status: 'pending' },
  ]);
  assert.deepEqual(r.pending.map((x) => x.id), [1]);
  assert.deepEqual(r.decided.map((x) => x.id), [2]);
  assert.deepEqual(r.checkout.map((x) => x.id), [3]);
  assert.deepEqual(sortReviews(undefined), { pending: [], decided: [], checkout: [] });
});
