// tooltips.test.mjs - globe tooltip escaping (24 Nov 2026).
//     node --test tests/*.test.mjs
//
// =============================================================================
// 1. SETUP
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { escapeHtml, nationTip, flashTip, dispatchTip, gateTip, siteTip } from '../js/tooltips.js';

const EVIL = '<img src=x onerror=alert(1)>';
const C = { cyan: '#0ff', emerald: '#0f0', amber: '#fa0', crimson: '#f00' };
const safe = html => {
  assert.ok(!html.includes('<img'), `raw markup leaked: ${html}`);
  assert.ok(html.includes('&lt;img'), `text was dropped instead of escaped: ${html}`);
};

// =============================================================================
// 2. ESCAPING
// =============================================================================
test('escapeHtml escapes all five HTML metacharacters', () => {
  assert.equal(escapeHtml(`<a href="x" title='y'>&</a>`),
    '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
});

// =============================================================================
// 3. EVERY GLOBE TOOLTIP ESCAPES REMOTE OR USER TEXT
// =============================================================================
test('RSS dispatch: title, source and theater are escaped', () => {
  for (const k of ['title', 'source', 'theater']) {
    safe(dispatchTip({ title: 'Headline', source: 'BBC', theater: 'Red Sea', [k]: EVIL }, C));
  }
});

test('RSS dispatch: long titles still truncate at 78 characters', () => {
  assert.ok(dispatchTip({ title: 'x'.repeat(100), source: 's', theater: 't' }, C).includes('x'.repeat(78) + '…'));
});

test('sovereign/saved site name is escaped', () => {
  safe(siteTip({ name: EVIL, sovereign: true }, { coarse: false }));
});

test('flashpoint name and intensity are escaped', () => {
  safe(flashTip({ name: EVIL, severity: 3, intensity: 'x' }, C));
  safe(flashTip({ name: 'x', severity: 3, intensity: EVIL }, C));
});

test('gate name and flow are escaped', () => {
  safe(gateTip({ name: EVIL, state: 'open', dailyFlow: '1 Mb/d' }, { isBorder: false, stateColor: '#0f0', coarse: false }, C));
});

test('nation id, name and region are escaped', () => {
  safe(nationTip({ id: 'X', name: EVIL, region: 'r' }, { gdpStr: '$1T', epLabel: null }, C));
  safe(nationTip({ id: 'X', name: 'n', region: EVIL }, { gdpStr: '$1T', epLabel: 'ORIGIN' }, C));
});

// =============================================================================
// 4. REGRESSION GUARD: no tooltip HTML is hand-built inside globe-3d.js again
// =============================================================================
test('globe-3d.js builds no inline tooltip HTML', () => {
  const src = readFileSync(new URL('../js/globe-3d.js', import.meta.url), 'utf8');
  assert.ok(!/html:\s*`/.test(src), 'globe-3d.js has an inline html template; use js/tooltips.js');
});
