// Tests for shared/shop-funnel-panel.js (the 2AM shop funnel panel's text). Run: node --test test/
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { funnelRows, biggestDrop } = require('../shared/shop-funnel-panel.js');

const drop = (m, d, t) => ({ mobile: m, desktop: d, total: t });
const steps = [
  { label: 'Saw products', mobile: 40, desktop: 10, total: 50, drop: null },
  { label: 'Added to bag', mobile: 8, desktop: 4, total: 12, drop: drop({ people: 32, pct: 80 }, { people: 6, pct: 60 }, { people: 38, pct: 76 }) },
  { label: 'Order paid', mobile: 2, desktop: 2, total: 4, drop: drop({ people: 6, pct: 75 }, { people: 2, pct: 50 }, { people: 8, pct: 66.7 }) },
];

test('each step shows phone, computer, how many left before it, and the total', () => {
  assert.deepEqual(funnelRows(steps), [
    ['Saw products', '40', '', '10', '', '50'],
    ['Added to bag', '8', '−32 (80%)', '4', '−6 (60%)', '12'],
    ['Order paid', '2', '−6 (75%)', '2', '−2 (50%)', '4'],
  ]);
});

test('the summary line names the step where most people leave', () => {
  assert.equal(biggestDrop(steps), 'Most people leave before "Added to bag": 38 (76%).');
  assert.equal(biggestDrop([]), 'Not enough data yet to see where people leave.');
  assert.deepEqual(funnelRows(undefined), []);
});
