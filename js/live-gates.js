// ============================================================================
// LAYER 4G: LIVE GATE STATES (pure functions, no DOM)
// ============================================================================
// What a gate's live state is and why. Counted ships come first, then headlines for gates with
// no ship counts, then the hand-set baseline. "Blockaded" is never set from data: that stays a
// person's call. A scenario the user is running is never touched (js/main.js, section 7).
// ============================================================================
export const TRAFFIC_CONTESTED_PCT = -40;       // against the normal level
export const TRAFFIC_MAX_AGE_DAYS = 30;         // older counts are ignored
export const HEADLINES_CONTESTED = 3;
const HEADLINE_MAX_AGE_S = 72 * 3600;
const INCIDENT = /\b(attack\w*|str(?:ike|ikes|uck)|seiz\w*|block(?:ad\w*|ed|s)?|clos(?:e|es|ed|ure)|mines?|missiles?|drones?|hit|explo\w*|suspend\w*|halt\w*|hijack\w*|pirates?|fire[ds]?|cut|sever\w*|shut\w*)\b/i;

/** Headlines tied to a gate that are recent and describe an incident, not just the place. */
export function incidentHeadlines(gateId, news, nowS = Date.now() / 1000) {
  return (news || []).filter(n => n.gate === gateId && n.published && nowS - n.published < HEADLINE_MAX_AGE_S && INCIDENT.test(n.title));
}

export function liveGate(gateId, baseline, { traffic = [], news = [], nowS = Date.now() / 1000 } = {}) {
  const counts = traffic.filter(p => p.gate === gateId && p.vs_normal != null
    && nowS - Date.parse(`${p.through}T00:00:00Z`) / 1000 < TRAFFIC_MAX_AGE_DAYS * 86400);
  if (counts.length) {
    const low = counts.reduce((a, b) => (b.vs_normal < a.vs_normal ? b : a));
    const contested = low.vs_normal <= TRAFFIC_CONTESTED_PCT;
    const pct = Math.round(Math.abs(low.vs_normal));
    return { state: contested ? 'contested' : 'open', basis: 'traffic',
             why: `${counts.length > 1 ? `${low.name}: ` : ''}ship traffic ${pct}% ${low.vs_normal < 0 ? 'below' : 'above'} normal, week to ${low.through}` };
  }
  const hits = incidentHeadlines(gateId, news, nowS);
  if (baseline === 'open' && hits.length >= HEADLINES_CONTESTED) {
    return { state: 'contested', basis: 'news', why: `${hits.length} incident headlines in 3 days` };
  }
  return { state: baseline, basis: 'baseline', why: 'set by hand, not live' };
}
