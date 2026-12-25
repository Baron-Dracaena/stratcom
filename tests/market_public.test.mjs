// market_public.test.mjs - rows left out of the public version say so (25 Dec 2026).
//     node --test tests/*.test.mjs
// Runs on the data file that ships, with every gate disrupted, so every event and row is drawn.

// =============================================================================
// 1. SETUP
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHOKEPOINTS } from '../data/intel-store.js';
import { MARKET_EXPOSURE } from '../data/market-exposure.js';
import { evaluateMarketImpact } from '../js/market-engine.js';
import { renderMarketPanel } from '../js/market-panel.js';
import { evaluateRungs } from '../js/market-rungs.js';
import { renderRungPanel } from '../js/market-rungs-panel.js';
import { escapeHtml } from '../js/tooltips.js';

const NOTE = 'not included in public version';
const analogs = JSON.parse(readFileSync(new URL('../data/market-analogs.json', import.meta.url), 'utf8'));
const withheld = analogs.series.filter(s => s.withheld);
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const rowsFor = (html, label) => (html.match(/<tr>[\s\S]*?<\/tr>/g) || []).filter(r => r.includes(`>${escapeHtml(label)}<`) || r.includes(`>${escapeHtml(label)} <span`));

const impactFor = state => evaluateMarketImpact(CHOKEPOINTS.map(c => ({ ...c, state })), analogs, MARKET_EXPOSURE);
const rungView = (window, compare = []) => {
  const view = { mode: 'rung', window, scope: 'all', related: true, compare };
  return renderRungPanel(evaluateRungs(impactFor('contested'), analogs, { window }), analogs, view, null);
};

test('the file names what was left out, the VIX and the equity benchmark included', () => {
  assert.ok(withheld.length > 0);
  for (const id of ['vix', 'market']) assert.ok(withheld.some(s => s.id === id), id);
});

// =============================================================================
// 2. BY GATE
// =============================================================================
for (const state of ['contested', 'blockaded']) {
  test(`by gate, ${state}: every left-out row says so and shows no number, dash or gap`, () => {
    const html = renderMarketPanel(impactFor(state), analogs);
    for (const s of withheld) {
      const rows = rowsFor(html, s.label);
      assert.ok(rows.length > 0, `${s.id} has no row`);
      for (const r of rows) {
        const cells = r.match(/<td[\s\S]*?<\/td>/g).map(text);
        assert.deepEqual(cells, [NOTE], s.id);
      }
    }
  });
}

test('by gate: no "vs SPY" column, since every figure in it is left out', () => {
  assert.ok(!renderMarketPanel(impactFor('contested'), analogs).includes('vs SPY'));
});

test('by gate: the status line says what is missing', () => {
  assert.match(text(renderMarketPanel(impactFor('contested'), analogs)), new RegExp(`Equities, ETFs and VIX: ${NOTE}`));
});

test('by gate: FRED rows still show their numbers', () => {
  const rows = rowsFor(renderMarketPanel(impactFor('blockaded'), analogs), 'Brent crude');
  assert.ok(rows.some(r => /[+−]\d+\.\d\d%/.test(r)));
});

// =============================================================================
// 3. BY RUNG AND COMPARE
// =============================================================================
for (const window of [1, 5, 20]) {
  test(`by rung, +${window}d: every left-out series says so, with no dots, dash or pin`, () => {
    const html = rungView(window);
    for (const s of withheld) {
      const rows = rowsFor(html, s.label);
      assert.equal(rows.length, 1, s.id);
      assert.deepEqual(rows[0].match(/<td[\s\S]*?<\/td>/g).map(text), [NOTE], s.id);
    }
  });
}

test('by rung: a rung with nothing left says so instead of "too few events"', () => {
  const html = text(rungView(5));
  assert.ok(!html.includes('Too few events with data'));
  const freight = evaluateRungs(impactFor('contested'), analogs, { window: 5 }).rungs.find(r => r.id === 'freight');
  assert.deepEqual(freight.readout, [NOTE]);
});

test('compare: a series pinned before it was left out says so in every row and can be unpinned', () => {
  const html = rungView(5, ['vix', 'brent']);
  const cmp = html.slice(html.indexOf('mkt-compare'), html.indexOf('</table>', html.indexOf('mkt-compare')));
  const rows = cmp.match(/<tr class="mkt-cmp-row[\s\S]*?<\/tr>/g);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.equal(text(r.match(/<td[\s\S]*?<\/td>/g)[0]), NOTE);
  assert.match(cmp, /data-mkt-pin="vix"/);
});
