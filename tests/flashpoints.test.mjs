// Flashpoints and live gates: what counts as active, and what may move a gate. No network.
import { checkEventsFile } from '../js/live-layers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlashpoints, headlineFromUrl, km } from '../js/flashpoints.js';
import { liveGate } from '../js/live-gates.js';
import { CONFLICTS, CHOKEPOINTS } from '../data/intel-store.js';

const NOW = Date.UTC(2026, 11, 28, 9, 0) / 1000;
const art = (host, hhmm, slug = 'us-launches-precision-strike-cuba-trump') => ({ title: `${host} (2026-12-28 ${hhmm} UTC)`, url: `https://${host}/world/${slug}` });
const point = (lat, lng, name, mentions, articles, label = 'FIGHT') => ({ lat, lng, name, label, count: articles.length, mentions, articles, last: '20261228081500' });

test('a strike on Havana makes Cuba active, with the headline and time', () => {
  const { active, quiet } = buildFlashpoints(CONFLICTS, [point(23.13, -82.36, 'Havana, Cuba', 91, [art('abcnews.com', '08:15')])], [], NOW);
  assert.equal(active[0].id, 'cuba_crisis');
  assert.match(active[0].links[0].headline, /^US launches precision strike cuba trump$/);
  assert.equal(Math.round((NOW - active[0].last) / 60), 45);
  assert.ok(!quiet.some(t => t.id === 'cuba_crisis'));
});
test('a new place needs several outlets and enough mentions', () => {
  const far = [-20, 60];
  const one = [point(...far, 'Nowhere', 500, [art('a.com', '08:00')])];
  assert.equal(buildFlashpoints(CONFLICTS, one, [], NOW).active.length, 0);
  const three = [point(...far, 'Somewhere', 60, [art('a.com', '08:00'), art('b.com', '08:00'), art('c.com', '08:00')])];
  const { active } = buildFlashpoints(CONFLICTS, three, [], NOW);
  assert.equal(active.length, 1); assert.equal(active[0].isNew, true);
});
test('politics filed under fighting is not a flashpoint', () => {
  const s = 'ousted-prime-minister-vows-return-despite-sentence';
  const pts = [point(23.17, 89.5, 'Narail, Bangladesh (general), Bangladesh', 254, [art('a.com', '08:00', s), art('b.com', '08:00', s), art('c.com', '08:00', s)]),
    point(-1.6, 29.1, 'Goma, Congo', 30, [art('d.com', '08:00', 'dr-congo-ebola-outbreak-becomes-second-deadliest-on-record')])];
  assert.equal(buildFlashpoints(CONFLICTS, pts, [], NOW).active.length, 0);
});
test('Kyiv and Bryansk belong to the Ukraine war', () => {
  const pts = [point(50.45, 30.52, 'Kyiv, Ukraine', 100, [art('a.com', '08:00', 'russian-attacks-kill-10-in-ukraine')]), point(53.25, 34.37, 'Bryansk, Russia', 200, [art('b.com', '08:00', 'drone-attack-on-bryansk-kills-two')])];
  assert.deepEqual(buildFlashpoints(CONFLICTS, pts, [], NOW).active.map(a => a.id), ['ukr_blk']);
});
test('events from a feed that stopped a day ago are not shown as happening now', () => {
  const pts = [{ ...point(23.1, -82.3, 'Havana, Cuba', 200, [art('a.com', '08:00', 'us-airstrikes-hit-havana-harbor'), art('b.com', '08:00', 'us-airstrikes-hit-havana-harbor')]), last: '20261228080000' }];
  const at = h => Date.UTC(2026, 11, 28, 8 + h) / 1000;
  assert.deepEqual(buildFlashpoints(CONFLICTS, pts, [], at(1)).active.map(a => a.id), ['cuba_crisis']);
  assert.equal(buildFlashpoints(CONFLICTS, pts, [], at(26)).active.length, 0);
});
test('an old event file is emptied and marked out of date', () => {
  const d = { status: 'ok', fetched_at: 1000, points: [1] };
  assert.equal(checkEventsFile(d, 5000).status, 'ok');
  assert.deepEqual([checkEventsFile(d, 1000 + 86400).status, checkEventsFile(d, 1000 + 86400).points.length], ['out of date', 0]);
  assert.equal(checkEventsFile({}, 5000).points.length, 0);
});
test('arrests and protests are not flashpoints; old and undated headlines do not count', () => {
  const pts = [point(23.13, -82.36, 'Havana', 90, [art('a.com', '08:00')], 'PROTEST')];
  const news = [{ title: 'Cuba strike', published: NOW - 5 * 86400 }, { title: 'Cuba strike', published: null }];
  assert.equal(buildFlashpoints(CONFLICTS, pts, news, NOW).active.length, 0);
});
test('headlines are read from links only when the link spells one out', () => {
  assert.equal(headlineFromUrl('https://x.com/story?id=139204908'), '');
  assert.equal(headlineFromUrl('https://x.com/world/israel-launches-wave-of-strikes-20261228-p61oxw.html'), 'Israel launches wave of strikes');
  assert.equal(headlineFromUrl('https://x.com/news/26848682.russian-attacks-kill-12-ukraine/'), 'Russian attacks kill 12 ukraine');
  assert.equal(headlineFromUrl('https://x.com/2026-12-28-breaking-trump-announces-us-military-strike/'), 'Breaking trump announces US military strike');
  assert.equal(headlineFromUrl('https://x.com/2026/12/27/world-news/china-warns-us-against-attacking-cuba/'), 'China warns US against attacking cuba');
  assert.ok(Math.abs(km(23.1, -82.4, 25.8, -80.2) - 370) < 15);
});
const traffic = (gate, vs_normal, through = '2026-12-13', name = gate) => ({ gate, vs_normal, through, name });
test('ship counts move a gate both ways and never blockade it', () => {
  assert.equal(liveGate('hormuz', 'open', { traffic: [traffic('hormuz', -95)], nowS: NOW }).state, 'contested');
  assert.equal(liveGate('hormuz', 'contested', { traffic: [traffic('hormuz', -10)], nowS: NOW }).state, 'open');
  const two = liveGate('bab_el_mandeb', 'open', { traffic: [traffic('bab_el_mandeb', -26, undefined, 'Suez Canal'), traffic('bab_el_mandeb', -55, undefined, 'Bab el-Mandeb')], nowS: NOW });
  assert.equal(two.state, 'contested'); assert.match(two.why, /^Bab el-Mandeb: ship traffic 55% below normal/);
});
test('stale counts are ignored and the baseline stands', () => {
  assert.equal(liveGate('hormuz', 'contested', { traffic: [traffic('hormuz', 5, '2026-10-01')], nowS: NOW }).basis, 'baseline');
});
test('news can raise an open gate, but only recent incident headlines count', () => {
  const n = (title, h = 5) => ({ gate: 'kamba', title, published: NOW - h * 3600 });
  const real = [n('Bridge blocked at Kamba'), n('Trucks attacked near Kamba'), n('Kamba crossing closed')];
  assert.equal(liveGate('kamba', 'open', { news: real, nowS: NOW }).state, 'contested');
  assert.equal(liveGate('kamba', 'open', { news: [n('Kamba farmers celebrate'), n('Kamba market grows'), n('Kamba weather')], nowS: NOW }).state, 'open');
  assert.equal(liveGate('kamba', 'open', { news: real.map(x => ({ ...x, published: NOW - 5 * 86400 })), nowS: NOW }).state, 'open');
});
test('Hormuz is not open by default', () => assert.equal(CHOKEPOINTS.find(c => c.id === 'hormuz').state, 'contested'));
