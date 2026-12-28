// market-rungs.test.mjs - rung view engine and panel (6 Dec 2026).
//     node --test tests/*.test.mjs

// =============================================================================
// 1. SETUP: two disrupted gates sharing a region event, one global shock
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMarketImpact } from '../js/market-engine.js';
import { collectEvents, corridorFocus, evaluateRungs, readout } from '../js/market-rungs.js';
import { renderRungPanel } from '../js/market-rungs-panel.js';

const gates = [
  { id: 'hormuz', shortName: 'HORMUZ', state: 'contested' },
  { id: 'bab', shortName: 'BAB', state: 'contested' },
  { id: 'panama', shortName: 'PANAMA', state: 'open' }
];
const exposure = {
  hormuz: { rank: 5, region: 'gulf', sectors: ['crude'], flows: {} },
  bab: { rank: 5, region: 'gulf', sectors: ['tankers'], flows: {} },
  panama: { rank: 4, region: 'americas', sectors: [], flows: {} }
};
const r = (h1, h5, z5 = 0) => ({ h: { 1: h1, 5: h5, 20: null }, x: null, z: { 1: 0, 5: z5, 20: null }, note: null });
const analogs = {
  method: { windows: [1, 5, 20], z_threshold: 2 },
  series: [
    { id: 'brent', label: 'Brent crude', sector: 'crude', unit: 'pct' },
    { id: 'demo_fleet', label: 'Demo fleet', sector: 'tankers', unit: 'pct' },
    { id: 'ust10', label: '10Y yield', sector: 'rates', unit: 'bp' }
  ],
  rungs: [
    { id: 'cargo', label: 'Cargo', question: 'Price of what is carried?', series: ['brent'] },
    { id: 'carriers', label: 'Carriers', question: 'Shipowners?', series: ['demo_fleet'] },
    { id: 'macro', label: 'Macro backdrop', question: 'Money and fear', series: ['ust10'] }
  ],
  events: [
    { id: 'oman', label: 'Gulf of Oman', scope: 'gate', gate: 'hormuz', state: 'contested', t0: '2019-06-13',
      results: { brent: r(2.6, 1.9), demo_fleet: r(10, 20, 2.4), ust10: r(-3, -10) } },
    { id: 'redsea', label: 'Red Sea', scope: 'gate', gate: 'bab', state: 'contested', t0: '2023-12-18',
      results: { brent: r(2.7, 4.4), demo_fleet: r(11, 19), ust10: r(4, -1) } },
    { id: 'abqaiq', label: 'Abqaiq', scope: 'region', region: 'gulf', t0: '2019-09-14',
      results: { brent: r(11.7, 6, 3.1), demo_fleet: r(5, -2), ust10: r(5, 2) } },
    { id: 'tariffs', label: 'Tariffs', scope: 'global', t0: '2025-04-03',
      results: { brent: r(-6, -12, -4), demo_fleet: r(-5, -9), ust10: r(-10, 20) } }
  ]
};
const impact = evaluateMarketImpact(gates, analogs, exposure);

// =============================================================================
// 2. EVENTS
// =============================================================================
test('each event counts once; analogs win over related; global shocks never count', () => {
  const ev = collectEvents(impact);
  assert.deepEqual(ev.map(e => [e.ev.analog.id, e.match]), [['redsea', 'analog'], ['abqaiq', 'related'], ['oman', 'analog']]);
  assert.deepEqual(ev.find(e => e.ev.analog.id === 'abqaiq').gates.sort(), ['bab', 'hormuz']);
});

test('related events can be switched off, and the scope narrowed to some gates', () => {
  assert.deepEqual(collectEvents(impact, { related: false }).map(e => e.ev.analog.id), ['redsea', 'oman']);
  assert.deepEqual(collectEvents(impact, { gates: ['hormuz'] }).map(e => e.ev.analog.id), ['abqaiq', 'oman']);
});

// =============================================================================
// 3. RUNGS
// =============================================================================
test('each series keeps one point per event, with direction counts and no average', () => {
  const m = evaluateRungs(impact, analogs, { window: 5 });
  const tank = m.rungs.find(x => x.id === 'carriers').series[0];
  assert.deepEqual(tank.points.map(p => [p.eventId, p.value, p.notable, p.match]),
    [['redsea', 19, false, 'analog'], ['abqaiq', -2, false, 'related'], ['oman', 20, true, 'analog']]);
  assert.deepEqual([tank.n, tank.up, tank.down, tank.notable, tank.min, tank.max], [3, 2, 1, 1, -2, 20]);
  assert.ok(!('mean' in tank) && !('median' in tank));
});

test('the window changes which move is read; missing values are skipped, not zeroed', () => {
  const m = evaluateRungs(impact, analogs, { window: 20 });
  assert.equal(m.rungs[0].series[0].n, 0);
  assert.deepEqual(m.rungs[0].readout, ['Too few events with data to read a pattern.']);
});

test('the readout names the most consistent series from counts', () => {
  const m = evaluateRungs(impact, analogs, { window: 5 });
  assert.deepEqual(m.rungs.find(x => x.id === 'cargo').readout, ['Brent crude rose in 3 of 3 events at +5d (1 beyond the normal range).']);
  assert.deepEqual(readout([{ label: 'X', n: 2, up: 1, down: 1, notable: 0 }], 1), ['X split evenly: up in 1, down in 1 of 2 events at +1d.']);
  assert.deepEqual(readout([{ label: 'Y', n: 20, up: 9, down: 10, notable: 0 }], 5), ['Y fell in 10 of 20 events at +5d.']);
});

test('corridor focus lists only disrupted gates on the route and the corridor costs', () => {
  const chem = { origin: { name: 'Qatar' }, dest: { name: 'Japan' }, isDiverted: true,
    baselineRoute: { transitedGates: ['hormuz', 'panama'] }, activeRoute: { reachable: true, transitedGates: ['hormuz'] },
    telemetry: { deltaDays: 4.2, deltaFreightPerTonneUSD: 3.1, warRiskBps: 77 } };
  const f = corridorFocus(chem, gates);
  assert.deepEqual([f.origin, f.dest, f.gates, f.deltaDays, f.warRiskBps], ['Qatar', 'Japan', ['hormuz'], 4.2, 77]);
  assert.equal(corridorFocus(null, gates), null);
});

// =============================================================================
// 4. PANEL
// =============================================================================
const view = { mode: 'rung', window: 5, scope: 'all', related: true, compare: ['brent', 'demo_fleet'] };

test('panel draws a dot per event, solid for notable, and the up count', () => {
  const html = renderRungPanel(evaluateRungs(impact, analogs, { window: 5 }), analogs, view, null);
  const strip = html.slice(html.lastIndexOf('<tr>', html.lastIndexOf('Demo fleet')));
  assert.equal((strip.slice(0, strip.indexOf('</tr>')).match(/<circle/g) || []).length, 3);
  assert.match(html, /class="mkt-dot mkt-dot-notable/);
  assert.match(html, /up in 2 of 3/);
  assert.match(html, /Brent crude rose in 3 of 3 events/);
});

test('pinned series appear side by side in the compare card, one row per event', () => {
  const html = renderRungPanel(evaluateRungs(impact, analogs, { window: 5 }), analogs, view, null);
  const cmp = html.slice(html.indexOf('mkt-compare'), html.indexOf('</table>', html.indexOf('mkt-compare')));
  assert.equal((cmp.match(/<tr class="mkt-cmp-row/g) || []).length, 3);
  assert.match(cmp, /\+20\.00%/);
});

test('panel shows the corridor effect and escapes event labels', () => {
  const bad = { ...analogs, events: analogs.events.map(e => e.id === 'oman' ? { ...e, label: '<b onmouseover=x>' } : e) };
  const imp = evaluateMarketImpact(gates, bad, exposure);
  const focus = { origin: 'Qatar', dest: 'Japan', gates: ['hormuz'], reachable: true, diverted: true, deltaDays: 4.2, deltaFreightPerTonneUSD: 3.1, warRiskBps: 77 };
  const html = renderRungPanel(evaluateRungs(imp, bad, { window: 5 }), bad, view, focus);
  assert.match(html, /Qatar → Japan/);
  assert.match(html, /\+4\.2 days/);
  assert.ok(!html.includes('<b onmouseover'));
});

test('panel with no disrupted gate says so', () => {
  const quiet = evaluateMarketImpact(gates.map(g => ({ ...g, state: 'open' })), analogs, exposure);
  const html = renderRungPanel(evaluateRungs(quiet, analogs, { window: 5 }), analogs, view, null);
  assert.match(html, /No past events to read/);
});

// =============================================================================
// 5. WATCHLIST
// =============================================================================
import { mergeWatchlist } from '../js/market-rungs.js';

test('the watchlist becomes the top rung and its results join each event', () => {
  const watch = { generated: '2026-12-06T12:00Z', rung: { id: 'watchlist', label: 'Your watchlist', question: 'Yours?' },
    series: [{ id: 'w_demo', label: 'Demo fund', sector: 'watchlist', unit: 'pct', source: 'fred', symbols: ['DEMO'], watch: true }],
    results: { oman: { w_demo: r(1, 30, 2.5) }, redsea: { w_demo: r(0.5, -10) } }, errors: [] };
  const merged = mergeWatchlist(analogs, watch);
  assert.equal(merged.rungs[0].id, 'watchlist');
  assert.equal(merged.watchlist.count, 1);
  assert.ok(!('symbols' in merged.series.at(-1)));
  const m = evaluateRungs(evaluateMarketImpact(gates, merged, exposure), merged, { window: 5 });
  const xop = m.rungs[0].series[0];
  assert.deepEqual(xop.points.map(p => [p.eventId, p.value, p.notable]), [['redsea', -10, false], ['oman', 30, true]]);
  assert.equal(analogs.rungs[0].id, 'cargo', 'the committed analogs object is not changed');
});

test('no watchlist, or an empty one, leaves the analogs as they are', () => {
  assert.equal(mergeWatchlist(analogs, null), analogs);
  assert.equal(mergeWatchlist(analogs, { series: [], results: {} }), analogs);
  assert.equal(mergeWatchlist(null, { series: [{ id: 'x' }] }), null);
});

test('coincident event moves retain their x value and occupy separate rows', () => {
  const model = evaluateRungs(impact, analogs, { window: 5 });
  const series = model.rungs[0].series[0];
  series.min = series.max = 0;
  series.points.forEach(point => { point.value = 0; });
  const html = renderRungPanel(model, analogs, view, null);
  const strip = html.match(/<svg class="mkt-strip"[\s\S]+?<\/svg>/)[0];
  const dots = [...strip.matchAll(/cx="([^"]+)" cy="([^"]+)"/g)];
  assert.equal(dots.length, series.n);
  assert.equal(new Set(dots.map(dot => dot[1])).size, 1);
  assert.equal(new Set(dots.map(dot => dot[2])).size, series.n);
});
