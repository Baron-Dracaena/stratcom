import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlashpoints, recentPoints } from '../js/flashpoints.js';
import { feedSummary } from '../js/live-layers.js';
import { parsePoints, coordinate } from '../js/import-points.js';
import { buildSparklineSVG, fetchWorldBankTelemetry } from '../js/api-worldbank.js';
import { CONFLICTS } from '../data/intel-store.js';

const now = Date.UTC(2026, 11, 28, 12) / 1000;
const item = { title: 'example.org (2026-12-28 11:30 UTC)', url: 'https://example.org/strike-reported-in-havana-cuba' };
const point = { label: 'FIGHT', last: '20261228113000', lat: 55.75, lng: 37.62, name: 'Moscow, Russia', articles: [item] };
test('a conflicting URL location is held for review and cannot activate a theatre', () => {
  const { active, review } = buildFlashpoints(CONFLICTS, [point], [], now);
  assert.equal(active.length, 0);
  assert.equal(review[0].place, 'Moscow, Russia');
});
test('event, link and headline ages each obey the 24 hour limit', () => {
  const news = [{ title: 'Attack in Cuba', published: now - 86400 }];
  assert.equal(buildFlashpoints(CONFLICTS, [], news, now).active.length, 0);
  assert.equal(buildFlashpoints(CONFLICTS, [], news, now - 1).active.length, 1);
  assert.equal(recentPoints([point], now + 86400).length, 0);
  assert.equal(recentPoints([{ ...point, last: '20261229113000' }], now + 86400)[0].articles.length, 0);
});
test('stale, empty and failed feeds have different visible states', () => {
  const gdelt = { fetched_at: now, status: 'ok', points: [] };
  assert.match(feedSummary({ gdelt }, now).events, /No reports/);
  assert.match(feedSummary({ gdelt }, now + 86400).events, /Expired/);
  const failed = feedSummary({ gdelt: { ...gdelt, error: 'offline' }, osintAt: now, newsFailed: true }, now);
  assert.match(failed.events, /failed/);
  assert.equal(failed.newsWarn, true);
  assert.match(failed.news, /failed/);
});
test('quoted CSV, escaped quotes, embedded newlines, invalid coordinates and valid zero', () => {
  const data = 'lat,lng,title,category\r\n0,0,"Port, ""West""\nDock",Shipping\r\n,30,missing,data\r\n5,999,invalid,data';
  const { points, invalid } = parsePoints('points.CSV', data);
  assert.deepEqual(invalid,[3,4]);
  assert.equal(points[0].title, 'Port, "West"\nDock');
  assert.equal(points[0].source, 'Shipping');
  assert.equal(coordinate('0', 90), 0);
  assert.throws(() => parsePoints('points.csv','lat,lng,title\n3,4,"broken'), /quoted/);
});
test('GeoJSON accepts points only, with longitude first', () => {
  const { points, invalid } = parsePoints('a.geojson','',{ features: [
    {geometry:{type:'Point',coordinates:[135,0]}}, {geometry:{type:'Polygon',coordinates:[]}}, null
  ] });
  assert.deepEqual([points[0].lat, points[0].lng], [0,135]);
  assert.deepEqual(invalid, [2,3]);
});
test('small GDP values survive plotting and sparse data is distinguished from failure', async t => {
  let data = [2025, 2024, 2023].map((date, i) => ({ date, value: 2590000000 - i * 140000000 }));
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => [{}, data] }));
  const { series } = await fetchWorldBankTelemetry('GMB');
  assert.equal(series[2].val, 0.00259);
  assert.match(buildSparklineSVG(series, '#fff'), /\$2\.59B/);
  data = data.slice(0,1);
  assert.equal((await fetchWorldBankTelemetry('GMB',true)).unavailable, 'insufficient');
});

import { fmt } from '../js/nation-macro.js';
test('small dollar amounts retain units and match the GDP chart', () => {
  assert.equal(fmt.trillions(0.00259), '$2.59B');
  assert.equal(fmt.billions(0.015), '$15M');
  assert.equal(fmt.billions(null), '—');
  const svg = buildSparklineSVG([{year:'2024',val:0.00057},{year:'2025',val:0.00259}], '#fff');
  assert.ok(svg.includes('$570M') && svg.includes('$2.59B'));
});
