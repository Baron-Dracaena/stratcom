// tiers.test.mjs - the shared confidence grammar (24 Nov 2026).
//     node --test tests/*.test.mjs
//
// =============================================================================
// 1. SETUP
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TIERS, weakest, tierMark, macroTier } from '../js/tiers.js';

// =============================================================================
// 2. THE FOUR TIERS, STRONGEST FIRST
// =============================================================================
test('tiers run strongest to weakest', () => {
  assert.deepEqual(TIERS, ['measured', 'cross_validated', 'modelled', 'placeholder']);
});

test('a combined number takes its weakest input', () => {
  assert.equal(weakest('measured', 'modelled'), 'modelled');
  assert.equal(weakest('measured', 'placeholder', 'cross_validated'), 'placeholder');
  assert.equal(weakest('measured'), 'measured');
});

test('an unknown or missing input makes the result unknown, not stronger', () => {
  assert.equal(weakest('measured', null), null);
  assert.equal(weakest('measured', 'guess'), null);
});

// =============================================================================
// 3. THE MARK: shape carries the tier, the label says it in words
// =============================================================================
test('each tier renders its own shape class and a spoken label', () => {
  for (const t of TIERS) {
    const html = tierMark(t, 'why');
    assert.match(html, new RegExp(`class="tier-mark t-${t}"`));
    assert.match(html, /role="img"/);
    assert.match(html, /aria-label="[A-Z][a-z]/);
  }
  assert.match(tierMark('cross_validated'), /aria-label="Cross-validated/);
});

test('the reason text is escaped', () => {
  const html = tierMark('modelled', '<img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('&lt;img'), html);
});

test('an unknown tier renders nothing rather than a wrong mark', () => {
  assert.equal(tierMark('guess'), '');
  assert.equal(tierMark(null), '');
});

// =============================================================================
// 4. STRATCOM'S OWN PROVENANCE TAGS -> TIERS
// =============================================================================
test('World Bank figures are measured, hand-entered ones placeholder, missing unknown', () => {
  assert.equal(macroTier('WB 2024'), 'measured');
  assert.equal(macroTier('est.'), 'placeholder');
  assert.equal(macroTier(null), null);
  assert.equal(macroTier(undefined), null);
});
