// ============================================================================
// LAYER 4F: FLASHPOINTS FROM LIVE REPORTS (pure functions, no DOM)
// ============================================================================
// Decides what the Flashpoints tab calls active. A theatre is active only if the last 24 h of
// GDELT events or recent headlines say so. The hand-written theatre notes are background.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. SETTINGS
// ----------------------------------------------------------------------------
const VIOLENT = new Set(['FIGHT', 'MASS VIOLENCE', 'ASSAULT']);
export const NEW_MIN_OUTLETS = 3;        // a place outside every known theatre needs this many outlets
export const NEW_MIN_MENTIONS = 40;      // ...and this many mentions, so one odd geocode can't make a flashpoint
export const HEADLINE_MAX_AGE_S = 24 * 3600;
export const EVENT_MAX_AGE_S = 24 * 3600;     // a feed that stops must empty the list, not freeze it
const MERGE_KM = 260;
/** How far around a theatre's centre a report still belongs to it, where that is wider than its map circle. */
const WATCH_KM = { ukr_blk: 1000, hormuz_gulf: 700, sahel_belt: 800 };
/** GDELT files some politics and disease stories under fighting. A headline has to read like violence. */
const VIOLENCE = /\b(air ?strikes?|strikes?|struck|attack\w*|missiles?|drones?|bomb\w*|shell(?:ing|ed)|kill\w*|dead|deadly|clash\w*|troops|militar\w*|raids?|explo\w*|blasts?|gun(?:men|fire|man)|fighting|offensive|invasion|shoot\w*|shot|wounded|hostages?|ceasefire|war|warship|rebels?|militants?|insurgents?|seiz\w*)\b/i;

/** Words that tie a headline to a hand-written theatre. */
export const THEATRE_WORDS = {
  ukr_blk: /\b(ukrain\w*|kyiv|kharkiv|crimea|black sea|novorossiysk|odes+a|donetsk|zelensky\w*)\b/i,
  red_sea: /\b(houthis?|red sea|bab el-mandeb|yemen\w*|suez)\b/i,
  levant: /\b(israel\w*|gaza|lebanon|lebanese|beirut|hezbollah|syria\w*|west bank)\b/i,
  taiwan_adiz: /\b(taiwan\w*|taipei|kinmen)\b/i,
  scs_reefs: /\b(south china sea|spratl\w*|scarborough|second thomas|sabina)\b/i,
  hormuz_gulf: /\b(hormuz|iran\w*|tehran|persian gulf|gulf of oman|irgc|fujairah)\b/i,
  sahel_belt: /\b(sahel|mali|bamako|burkina faso|niger|jnim)\b/i,
  drc_east: /\b(congo\w*|drc|goma|bukavu|m23)\b/i,
  baltic_grey: /\b(baltic|shadow fleet|undersea cable|subsea cable)\b/i,
  sudan_war: /\b(sudan\w*|khartoum|darfur|el fasher|kordofan|rsf)\b/i,
  cabo_delgado: /\b(cabo delgado|mozambi\w*)\b/i,
  somalia: /\b(somali\w*|al-?shabaab|mogadishu|gulf of aden)\b/i,
  cuba_crisis: /\b(cuba|cubans?|havana|guantanamo)\b/i,
  ecu_ports: /\b(ecuador\w*|guayaquil)\b/i,
};

// ----------------------------------------------------------------------------
// 2. HELPERS
// ----------------------------------------------------------------------------
export function km(aLat, aLng, bLat, bLng) {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const stampToS = s => {      // "20261228081500" (UTC) -> epoch seconds
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/.exec(s || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 1000 : 0;
};
const titleToS = t => {      // "abcnews.com (2026-12-28 08:15 UTC)"
  const m = /\((\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d) UTC\)/.exec(t || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 1000 : 0;
};

/** GDELT gives links, not headlines. Most links spell the headline out; use it when it does. */
export function headlineFromUrl(url) {
  let path = '';
  try { path = new URL(url).pathname; } catch (_) { return ''; }
  const best = path.split('/').map(p => p.replace(/\.\w{2,5}$/, '')).sort((a, b) => b.split('-').length - a.split('-').length)[0] || '';
  const words = best.replace(/^\d+\./, '').split('-').filter(w => w && !/^\d{4,}$/.test(w) && !/^(?=.*\d)[a-f0-9]{8,}$/i.test(w));
  while (words.length && /^\d{1,2}$/.test(words[0]) && /^\d{1,2}$|^breaking$/i.test(words[1] || '')) words.shift();     // a leading date
  if (/^\d{1,2}$/.test(words[0] || '')) words.shift();
  if (/^(?=.*\d)(?=.*[a-z])[a-z\d]{6,}$/i.test(words[words.length - 1] || '')) words.pop();                                   // a trailing article id
  if (words.length < 4) return '';
  const s = words.join(' ').replace(/\bu s\b/gi, 'US').replace(/\bus\b/g, 'US').slice(0, 120);
  return s[0].toUpperCase() + s.slice(1);
}

/** "Narail, Bangladesh (general), Bangladesh" -> "Narail, Bangladesh" */
const placeName = n => { const p = (n || '').split(',').map(x => x.trim()); return p.length > 1 && p[0] !== p[p.length - 1] ? `${p[0]}, ${p[p.length - 1]}` : p[0]; };

// Apply the same rolling window to map points and their individual source links.
export function recentPoints(points, nowS = Date.now() / 1000) {
  const recent = t => t > nowS - EVENT_MAX_AGE_S && t <= nowS;
  return (points || []).flatMap(p => {
    const articles = (p.articles || []).filter(a => recent(titleToS(a.title)));
    return (p.last ? recent(stampToS(p.last)) : articles.length) ? [{ ...p, articles }] : [];
  });
}

function digest(points, theatre, review) {
  const outlets = new Set(), links = [];
  let mentions = 0, events = 0, last = 0;
  points.forEach(p => {
    let accepted = 0;
    (p.articles || []).forEach(a => {
      const host = (a.title || '').split(' ')[0], t = titleToS(a.title);
      const headline = headlineFromUrl(a.url);
      const item = { url: a.url, host, t, headline, place: placeName(p.name) };
      // Never reassign an event based on URL text alone. Keep possible conflicts for review.
      if (theatre && THEATRE_WORDS[theatre.id] && !THEATRE_WORDS[theatre.id].test(headline)
          && Object.values(THEATRE_WORDS).some(words => words.test(headline))) {
        review.push(item);
        return;
      }
      accepted++;
      outlets.add(host);
      links.push(item);
    });
    if (!accepted) return;
    mentions += p.mentions || 0;
    events += p.count || 0;
    last = Math.max(last, ...links.map(l => l.t));
  });
  links.forEach(l => { l.violent = VIOLENCE.test(l.headline); });
  links.sort((a, b) => (b.violent - a.violent) || (!!b.headline - !!a.headline) || b.t - a.t);
  const said = new Set();                 // the same story at two addresses is shown once
  const shown = links.filter(l => { const k = l.headline && `${l.host}|${l.headline}`; if (k && said.has(k)) return false; said.add(k); return true; });
  return { mentions, events, outlets: outlets.size, last, links: shown, violent: new Set(links.filter(l => l.violent).map(l => l.host)).size };
}

// ----------------------------------------------------------------------------
// 3. BUILD
// ----------------------------------------------------------------------------
/**
 * theatres: CONFLICTS · points: /api/gdelt/live points · news: /api/osint/live events
 * -> { active: [...], quiet: [...theatres] }, active sorted by newest report, then mentions
 */
export function buildFlashpoints(theatres, points, news, nowS = Date.now() / 1000) {
  const pts = recentPoints(points, nowS).filter(p => VIOLENT.has(p.label));
  const fresh = (news || []).filter(n => n.published && n.published <= nowS && nowS - n.published < HEADLINE_MAX_AGE_S);
  const review = [];
  const used = new Set(), active = [], quiet = [];

  theatres.forEach(t => {
    const near = pts.filter(p => !used.has(p) && km(t.lat, t.lng, p.lat, p.lng) <= (WATCH_KM[t.id] || t.radiusKm));
    const heads = THEATRE_WORDS[t.id] ? fresh.filter(n => THEATRE_WORDS[t.id].test(n.title) && VIOLENCE.test(n.title)) : [];
    near.forEach(p => used.add(p));
    const d = digest(near, t, review);
    if (!d.violent && !heads.length) { quiet.push(t); return; }
    active.push({ id: t.id, name: t.name, lat: t.lat, lng: t.lng, theatre: t, isNew: false, ...d, heads,
                  last: Math.max(d.last, ...heads.map(h => h.published)) });
  });

  const rest = pts.filter(p => !used.has(p)).sort((a, b) => b.mentions - a.mentions);
  while (rest.length) {
    const seed = rest.shift(), group = [seed];
    for (let i = rest.length - 1; i >= 0; i--) {
      if (km(seed.lat, seed.lng, rest[i].lat, rest[i].lng) <= MERGE_KM) group.push(rest.splice(i, 1)[0]);
    }
    const d = digest(group);
    if (d.outlets >= NEW_MIN_OUTLETS && d.violent >= 2 && d.mentions >= NEW_MIN_MENTIONS) {
      active.push({ id: `new-${seed.lat}-${seed.lng}`, name: placeName(seed.name), lat: seed.lat, lng: seed.lng, theatre: null, isNew: true, heads: [], ...d });
    }
  }
  const hour = f => Math.floor((nowS - f.last) / 7200);           // two-hour bands, so one stray link doesn't reorder the list
  active.sort((a, b) => hour(a) - hour(b) || b.mentions - a.mentions || b.heads.length - a.heads.length);
  return { active, quiet, review };
}
