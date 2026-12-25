// market_data.test.mjs - market catalog and exposure map stay consistent with the war game (5 Dec 2026).
//     node --test tests/*.test.mjs

// =============================================================================
// 1. SETUP
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHOKEPOINTS } from '../data/intel-store.js';
import { MARKET_EXPOSURE } from '../data/market-exposure.js';

const catalog = JSON.parse(readFileSync(new URL('../data/market-catalog.json', import.meta.url), 'utf8'));
const sectorIds = new Set(catalog.sectors.map(s => s.id));
const gateIds = new Set(CHOKEPOINTS.map(c => c.id));

// =============================================================================
// 2. EXPOSURE MAP
// =============================================================================
test('every war-game gate has an exposure entry, and no entry names a missing gate', () => {
  assert.deepEqual([...gateIds].filter(id => !MARKET_EXPOSURE[id]), []);
  assert.deepEqual(Object.keys(MARKET_EXPOSURE).filter(id => !gateIds.has(id)), []);
});

test('exposure sectors, regions and ranks are valid', () => {
  for (const [id, e] of Object.entries(MARKET_EXPOSURE)) {
    assert.ok(Number.isInteger(e.rank) && e.rank >= 1 && e.rank <= 5, id);
    assert.ok(e.region in catalog.regions, `${id}: region ${e.region}`);
    for (const s of e.sectors) assert.ok(sectorIds.has(s), `${id}: ${s}`);
  }
});

// =============================================================================
// 3. CATALOG
// =============================================================================
test('series have unique ids, known sectors, units and sources', () => {
  const ids = catalog.series.map(s => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of catalog.series) {
    assert.ok(sectorIds.has(s.sector), s.id);
    assert.ok(['pct', 'bp', 'pt'].includes(s.unit), s.id);
    if (s.withheld) { assert.ok(!('source' in s) && !('symbols' in s), s.id); continue; }   // left out of the public version
    assert.equal(s.source, 'fred', s.id);
    assert.ok(s.symbols.length >= 1, s.id);
  }
  assert.equal(catalog.series.find(s => s.id === 'market').withheld, true);
});

test('events have a valid scope, kind, status, t0 and its basis', () => {
  const ids = catalog.events.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const kinds = ['accident', 'attack', 'threat', 'infrastructure', 'political', 'policy', 'rhetoric', 'de-escalation'];
  for (const e of catalog.events) {
    assert.ok(['proposed', 'approved'].includes(e.status), e.id);
    assert.ok(kinds.includes(e.kind), e.id);
    assert.match(e.t0, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(e.t0_basis, e.id);
    assert.ok(['days', 'months', 'unknown'].includes(e.durationExpectation), e.id);
    assert.ok(e.sources.length >= 1 && e.sources.every(u => u.startsWith('https://')), e.id);
    if (e.scope === 'gate') {
      assert.ok(gateIds.has(e.gate), e.id);
      assert.ok(e.state === undefined || ['contested', 'blockaded'].includes(e.state), e.id);
    } else if (e.scope === 'region') {
      assert.ok(e.region in catalog.regions && !e.gate && !e.state, e.id);
    } else {
      assert.equal(e.scope, 'global', e.id);
      assert.ok(!e.gate && !e.region && !e.state, e.id);
    }
  }
});

test('every region in the catalog has at least one gate', () => {
  const used = new Set(Object.values(MARKET_EXPOSURE).map(e => e.region));
  assert.deepEqual(Object.keys(catalog.regions).filter(r => !used.has(r)), []);
});

test('every series sits in exactly one rung, and rungs name only real series', () => {
  const ids = new Set(catalog.series.map(s => s.id));
  const placed = catalog.rungs.flatMap(r => r.series);
  assert.equal(new Set(placed).size, placed.length, 'a series is in two rungs');
  assert.deepEqual(placed.filter(id => !ids.has(id)), []);
  assert.deepEqual([...ids].filter(id => !placed.includes(id)), []);
  for (const r of catalog.rungs) assert.ok(r.id && r.label && r.question, r.id);
});
