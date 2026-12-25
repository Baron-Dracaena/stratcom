// main_sinks.test.mjs - main.js must escape site names/ids before building HTML (24 Nov 2026).
// main.js is a browser-only module, so this checks its source for the unsafe patterns the
// 24 Nov review found. GRAPH_NODES names include user-entered sovereign-site names.
//     node --test tests/*.test.mjs

// =============================================================================
// 1. SETUP
// =============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
const lines = re => src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => re.test(l)).map(([n, l]) => `${n}: ${l.trim()}`);

// =============================================================================
// 2. UNSAFE PATTERNS
// =============================================================================
test('no graph-node name is interpolated unescaped', () => {
  assert.deepEqual(lines(/\$\{GRAPH_NODES\[[^\]]+\]\.name\}/), []);
});

test('route and port name helpers escape', () => {
  assert.deepEqual(lines(/=\s*id\s*=>\s*(`<b>\$\{)?GRAPH_NODES\[id\]\.name/), []);
});

test('route chain escapes its first node name', () => {
  assert.deepEqual(lines(/^\s*res\.activeRoute\.nodeNames\[0\],?\s*$/), []);
});

test('site ids in data attributes are escaped', () => {
  assert.deepEqual(lines(/data-site-id="\$\{(?!escapeHtml\()/), []);
});

test('option values and labels are escaped', () => {
  assert.deepEqual(lines(/<option value="\$\{(?!escapeHtml\()/), []);
  assert.deepEqual(lines(/\] \$\{n\.name\} \(/), []);
});
