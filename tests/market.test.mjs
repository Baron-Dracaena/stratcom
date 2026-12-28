// market.test.mjs - market impact engine and panel (5 Dec 2026; scope and kind 6 Dec 2026).
//     node --test tests/*.test.mjs

// =============================================================================
// 1. SETUP: three gates in two regions, gate, region and global events
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMarketImpact } from '../js/market-engine.js';
import { renderMarketPanel, movedLine, FOOTER, NOTHING_MOVED } from '../js/market-panel.js';

const gates = (suez, hormuz, extra = 'open') => [
  { id: 'bab_el_mandeb', name: 'Bab el-Mandeb / Suez', shortName: 'SUEZ / BAB', state: suez, dailyFlow: '8.8M bbl/d' },
  { id: 'hormuz', name: 'Strait of Hormuz', shortName: 'HORMUZ', state: hormuz, dailyFlow: '20.9M bbl/d' },
  { id: 'danube', name: 'Danube', shortName: 'DANUBE', state: extra, dailyFlow: 'barges' }
];
const exposure = {
  bab_el_mandeb: { rank: 5, region: 'red_sea', sectors: ['tankers'], flows: {} },
  hormuz: { rank: 5, region: 'gulf', sectors: ['crude'], flows: {} },
  danube: { rank: 1, region: 'black_sea', sectors: [], flows: {}, note: 'no listed exposure' }
};
const row = (h, z, x = null) => ({ h, x, z, used: null, dropped: null, note: null });
const quietRow = row({ 1: 0.1, 5: 0.2, 20: 0.3 }, { 1: 0.1, 5: 0.2, 20: 0.3 });
const analogs = {
  generated: '2026-12-06T10:00Z',
  method: { windows: [1, 5, 20], z_threshold: 2 },
  sectors: [{ id: 'crude', label: 'Crude oil' }, { id: 'tankers', label: 'Tanker equities' }],
  series: [
    { id: 'brent', label: 'Brent crude', sector: 'crude', unit: 'pct' },
    { id: 'demo_fleet', label: 'Demo fleet (made-up numbers)', sector: 'tankers', unit: 'pct' },
    { id: 'ust10', label: '10Y Treasury yield', sector: 'rates', unit: 'bp' },
    { id: 'demo_index', label: 'Demo index (made-up numbers)', sector: 'volatility', unit: 'pt' }
  ],
  events: [
    { id: 'ever_given', label: 'Ever Given', scope: 'gate', kind: 'accident', gate: 'bab_el_mandeb', state: 'blockaded',
      durationExpectation: 'days', t0: '2021-03-23', confounds: 'lockdown news', sources: [],
      results: { brent: row({ 1: -6.15, 5: 0.27, 20: 0.2 }, { 1: -2.6, 5: 0.1, 20: 0 }),
                 demo_fleet: { ...row(null, null), note: 'No data keys' },
                 ust10: row({ 1: -6, 5: 4, 20: -8 }, { 1: -2, 5: 0.5, 20: -0.8 }),
                 demo_index: row({ 1: 3, 5: 2, 20: -1 }, { 1: 1, 5: 1, 20: 0 }) } },
    { id: 'red_sea', label: 'Red Sea', scope: 'gate', kind: 'attack', gate: 'bab_el_mandeb', state: 'contested',
      durationExpectation: 'months', t0: '2023-12-18', sources: [],
      results: { brent: row({ 1: 2.67, 5: 4.41, 20: 2.65 }, { 1: 1.3, 5: 1, 20: 0.3 }),
                 demo_fleet: row({ 1: 10, 5: 20, 20: 30 }, { 1: 2.5, 5: 3, 20: 1 }, { 1: 11, 5: 21, 20: 31 }),
                 ust10: row({ 1: 4, 5: -1, 20: 19 }, { 1: 0.4, 5: -0.1, 20: 0.7 }), demo_index: quietRow } },
    { id: 'strikes', label: 'US-UK strikes', scope: 'gate', kind: 'attack', gate: 'bab_el_mandeb', state: 'contested',
      durationExpectation: 'months', t0: '2024-01-12', sources: [],
      results: { brent: quietRow, demo_fleet: quietRow, ust10: quietRow, demo_index: quietRow } },
    { id: 'oman', label: 'Gulf of Oman', scope: 'gate', kind: 'attack', gate: 'hormuz', state: 'contested',
      durationExpectation: 'unknown', t0: '2019-06-13', sources: [], results: {} },
    { id: 'vote', label: 'Parliament vote', scope: 'gate', kind: 'rhetoric', gate: 'hormuz',
      durationExpectation: 'unknown', t0: '2025-06-22', sources: [], results: { brent: quietRow } },
    { id: 'abqaiq', label: 'Abqaiq', scope: 'region', kind: 'infrastructure', region: 'gulf',
      durationExpectation: 'days', t0: '2019-09-14', sources: ['https://en.wikipedia.org/wiki/X'],
      results: { brent: row({ 1: 14.6, 5: 8, 20: 2 }, { 1: 6.1, 5: 2.4, 20: 0.3 }) } },
    { id: 'liberation', label: 'Liberation Day', scope: 'global', kind: 'policy',
      durationExpectation: 'unknown', t0: '2025-04-03', sources: [],
      results: { demo_index: row({ 1: 40, 5: 50, 20: -10 }, { 1: 5, 5: 4, 20: -1 }) } }
  ],
  pending: [{ id: 'later', label: 'Later event' }]
};

// =============================================================================
// 2. ENGINE: matching
// =============================================================================
test('analogs match on gate AND state, newest first', () => {
  const blk = evaluateMarketImpact(gates('blockaded', 'open'), analogs, exposure);
  assert.deepEqual(blk.cards[0].analogs.map(a => a.analog.id), ['ever_given']);
  const con = evaluateMarketImpact(gates('contested', 'open'), analogs, exposure);
  assert.deepEqual(con.cards[0].analogs.map(a => a.analog.id), ['strikes', 'red_sea']);
});

test('the same gate in its other state shows as related, never as the analog', () => {
  const con = evaluateMarketImpact(gates('contested', 'open'), analogs, exposure).cards[0];
  assert.deepEqual(con.related.map(r => [r.analog.id, r.relation]), [['ever_given', 'gate_other_state']]);
});

test('gate events without a state and region events are related, gate first', () => {
  const hz = evaluateMarketImpact(gates('open', 'contested'), analogs, exposure).cards[0];
  assert.deepEqual(hz.analogs.map(a => a.analog.id), ['oman']);
  assert.deepEqual(hz.related.map(r => [r.analog.id, r.relation]), [['vote', 'gate'], ['abqaiq', 'region']]);
});

test('a gate with no exact analog still gets a card with its related events', () => {
  const hz = evaluateMarketImpact(gates('open', 'blockaded'), analogs, exposure);
  assert.deepEqual(hz.cards[0].analogs, []);
  assert.deepEqual(hz.cards[0].related.map(r => [r.analog.id, r.relation]),
    [['oman', 'gate_other_state'], ['vote', 'gate'], ['abqaiq', 'region']]);
});

test('region events never cross regions; a gate with nothing is quiet', () => {
  const m = evaluateMarketImpact(gates('contested', 'open', 'blockaded'), analogs, exposure);
  assert.ok(!m.cards[0].related.some(r => r.analog.id === 'abqaiq'));
  assert.deepEqual(m.quiet.map(q => q.gate.id), ['danube']);
});

test('global events are reference shocks, shown only when a gate is disrupted', () => {
  assert.deepEqual(evaluateMarketImpact(gates('contested', 'open'), analogs, exposure).reference.map(r => r.analog.id), ['liberation']);
  assert.deepEqual(evaluateMarketImpact(gates('open', 'open'), analogs, exposure).reference, []);
});

test('blockaded gates come first, then by exposure rank', () => {
  const m = evaluateMarketImpact(gates('contested', 'blockaded'), analogs, exposure);
  assert.deepEqual(m.cards.map(c => c.gate.id), ['hormuz', 'bab_el_mandeb']);
});

// =============================================================================
// 3. ENGINE: rows and summary
// =============================================================================
test('exposed sectors come first; notable flags follow the z threshold', () => {
  const ev = evaluateMarketImpact(gates('contested', 'open'), analogs, exposure).cards[0].analogs[1];
  assert.equal(ev.analog.id, 'red_sea');
  assert.deepEqual(ev.rows.map(r => [r.id, r.exposed]), [['demo_fleet', true], ['brent', false], ['ust10', false], ['demo_index', false]]);
  assert.deepEqual(ev.rows[0].notable, { 1: true, 5: true, 20: false });
  assert.equal(ev.rows[0].x[5], 21);
});

test('the summary counts moved series and lists the largest by z', () => {
  const ev = evaluateMarketImpact(gates('blockaded', 'open'), analogs, exposure).cards[0].analogs[0];
  assert.deepEqual([ev.summary.measured, ev.summary.moved], [3, 2]);
  assert.deepEqual(ev.summary.top.map(t => [t.label, t.w]), [['Brent crude', 1], ['10Y Treasury yield', 1]]);
  assert.equal(movedLine(ev.summary), '2 of 3 series moved beyond the normal range: Brent crude −6.15% (+1d), 10Y Treasury yield −6bp (+1d).');
});

test('an event where nothing moved says so', () => {
  const ev = evaluateMarketImpact(gates('contested', 'open'), analogs, exposure).cards[0].analogs[0];
  assert.equal(ev.analog.id, 'strikes');
  assert.equal(movedLine(ev.summary), NOTHING_MOVED);
});

test('all gates open gives nothing to show', () => {
  const m = evaluateMarketImpact(gates('open', 'open'), analogs, exposure);
  assert.deepEqual([m.cards, m.quiet, m.analogsMissing], [[], [], false]);
});

test('analogs not built: every disrupted gate is quiet, flagged missing', () => {
  const m = evaluateMarketImpact(gates('blockaded', 'contested'), null, exposure);
  assert.equal(m.analogsMissing, true);
  assert.deepEqual(m.quiet.map(q => q.gate.id), ['bab_el_mandeb', 'hormuz']);
});

// =============================================================================
// 4. PANEL
// =============================================================================
test('panel shows numbers, dashes for missing data, grey for normal moves, points, and the footer', () => {
  const html = renderMarketPanel(evaluateMarketImpact(gates('blockaded', 'open'), analogs, exposure), analogs);
  assert.match(html, /−6\.15%/);
  assert.match(html, /−6bp/);
  assert.match(html, /\+3\.0pt/);
  assert.match(html, /class="mkt-cell mkt-dim"[^>]*>\+0\.27%/);
  assert.match(html, /class="mkt-cell"[^>]*>−6\.15%/);
  assert.match(html, /title="No data keys"/);
  assert.match(html, /lockdown news/);
  assert.ok(html.includes(FOOTER));
});

test('panel puts other series below a divider and labels related events', () => {
  const html = renderMarketPanel(evaluateMarketImpact(gates('contested', 'contested'), analogs, exposure), analogs);
  assert.match(html, /<tr class="mkt-divider"><th colspan="5">Other series<\/th><\/tr>/);
  assert.match(html, /same gate, when blockaded/);
  assert.match(html, /same gate, not a closure/);
  assert.match(html, /same region, not a closure/);
  assert.match(html, /Reference shocks/);
  assert.ok(html.includes(NOTHING_MOVED));
  assert.match(html, /<details class="mkt-related">/);
});

test('panel says how many events await sign-off', () => {
  const html = renderMarketPanel(evaluateMarketImpact(gates('contested', 'open'), analogs, exposure), analogs);
  assert.match(html, /1 proposed events await sign-off/);
});

test('panel escapes gate names and event labels', () => {
  const g = gates('blockaded', 'open');
  g[0].shortName = '<script>x</script>';
  const bad = { ...analogs, events: analogs.events.map(ev => ev.id === 'ever_given' ? { ...ev, label: '<img src=x>' } : ev) };
  const html = renderMarketPanel(evaluateMarketImpact(g, bad, exposure), bad);
  assert.ok(!html.includes('<script>') && !html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('panel offers retry and avoids claiming missing history on download failure', () => {
  const html = renderMarketPanel(evaluateMarketImpact(gates('blockaded', 'open'), null, exposure), null);
  assert.match(html, /data-retry="market"/);
  assert.doesNotMatch(html, /python|No historical analog/);
  assert.match(html, /SUEZ \/ BAB/);
});

test('panel with every gate open points to the war-game list', () => {
  const html = renderMarketPanel(evaluateMarketImpact(gates('open', 'open'), analogs, exposure), analogs);
  assert.match(html, /No gate is contested or blockaded/);
});
