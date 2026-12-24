// Tests for shared/veynor-downloads-panel.js (Veynor OS download counts). Run: node --test test/
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { downloadRows, downloadSummary } = require('../shared/veynor-downloads-panel.js');

const asset = (name, download_count) => ({ name, download_count });
const releases = [
  { tag_name: 'v0.2.0', published_at: '2026-12-23T00:49:19Z', assets: [asset('veynor-os-0.2.0.tar.gz', 13)] },
  { tag_name: 'v0.2.1', published_at: '2026-12-23T19:05:44Z', assets: [asset('veynor-os-0.2.1.tar.gz', 9), asset('veynor-os-0.2.1.tar.gz.sha256', 50)] },
  { tag_name: 'v0.3.0', draft: true, assets: [asset('veynor-os-0.3.0.tar.gz', 5)] },
];

test('newest release first, installers only, drafts left out', () => {
  assert.deepEqual(downloadRows(releases).map((r) => [r.version, r.count]), [['0.2.1', 9], ['0.2.0', 13]]);
  assert.deepEqual(downloadRows({ message: 'rate limited' }), []);
});

test('new downloads count from the last time they were marked as seen', () => {
  const rows = downloadRows(releases);
  assert.deepEqual(downloadSummary(rows, null), { total: 22, fresh: null, since: null });
  assert.deepEqual(downloadSummary(rows, { total: 20, at: '2026-12-24T12:00:00Z' }), { total: 22, fresh: 2, since: '2026-12-24' });
  assert.equal(downloadSummary(rows, { total: 30, at: '2026-12-24T12:00:00Z' }).fresh, 0);
  assert.equal(downloadSummary(rows, 'broken').fresh, null);
});
