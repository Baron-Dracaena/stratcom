// ============================================================================
// MARKET RUNGS ENGINE (6 Dec 2026)
//    Reads the whole disruption picture as a maritime value chain: cargo,
//    freight, carriers, risk, producers, end markets, macro. Pure: no DOM.
//    Input is evaluateMarketImpact() output, so the events are exactly the
//    ones the By gate view shows. Every event stays its own point: there is
//    no mean or median (design section 13.2). Tested by tests/market-rungs.test.mjs.
// ============================================================================

import { WITHHELD_NOTE } from './market-engine.js';

// ----------------------------------------------------------------------------
// 1. WHICH EVENTS COUNT
// ----------------------------------------------------------------------------
// Each event once. An event that is a true analog for any counted gate is an
// analog; otherwise it is related. Reference (global) shocks never count.
export function collectEvents(impact, { gates = null, related = true } = {}) {
  const byId = new Map();
  for (const card of impact.cards) {
    if (gates && !gates.includes(card.gate.id)) continue;
    const add = (ev, match) => {
      const id = ev.analog.id;
      const have = byId.get(id);
      if (!have) byId.set(id, { ev, match, gates: [card.gate.id] });
      else {
        if (!have.gates.includes(card.gate.id)) have.gates.push(card.gate.id);
        if (match === 'analog') have.match = 'analog';
      }
    };
    card.analogs.forEach(ev => add(ev, 'analog'));
    if (related) card.related.forEach(ev => add(ev, 'related'));
  }
  return [...byId.values()].sort((a, b) => (b.ev.analog.t0 || '').localeCompare(a.ev.analog.t0 || ''));
}

// ----------------------------------------------------------------------------
// 2. THE CORRIDOR EFFECT (X): which disrupted gates lie on the selected route
// ----------------------------------------------------------------------------
export function corridorFocus(chem, chokepoints) {
  if (!chem) return null;
  const state = Object.fromEntries(chokepoints.map(c => [c.id, c.state]));
  const onRoute = new Set([...(chem.baselineRoute?.transitedGates || []), ...(chem.activeRoute?.transitedGates || [])]);
  const t = chem.telemetry || {};
  const gates = [...onRoute].filter(g => state[g] && state[g] !== 'open');
  const nameOf = Object.fromEntries(chokepoints.map(c => [c.id, c.shortName || c.name || c.id]));
  return {
    origin: chem.origin?.name || chem.origin?.id || '',
    dest: chem.dest?.name || chem.dest?.id || '',
    gates,
    gateNames: gates.map(g => nameOf[g]),
    reachable: chem.activeRoute?.reachable !== false,
    diverted: !!chem.isDiverted,
    deltaDays: t.deltaDays ?? 0,
    deltaFreightPerTonneUSD: t.deltaFreightPerTonneUSD ?? 0,
    warRiskBps: t.warRiskBps ?? 0
  };
}

// ----------------------------------------------------------------------------
// 3. ONE SERIES: a point per event, plus direction counts
// ----------------------------------------------------------------------------
function seriesModel(def, events, window) {
  const points = [];
  for (const { ev, match } of events) {
    const row = ev.rows.find(r => r.id === def.id);
    const value = row?.h?.[window];
    if (value == null) continue;
    points.push({ eventId: ev.analog.id, label: ev.analog.label, t0: ev.analog.t0, match,
                  value, z: row.z?.[window] ?? null, notable: !!row.notable?.[window] });
  }
  const up = points.filter(p => p.value > 0).length;
  const down = points.filter(p => p.value < 0).length;
  const values = points.map(p => p.value);
  return { id: def.id, label: def.label, unit: def.unit, proxy: !!def.proxy, withheld: !!def.withheld, points,
           n: points.length, up, down, notable: points.filter(p => p.notable).length,
           min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null };
}

// ----------------------------------------------------------------------------
// 4. READOUT: up to two plain lines per rung, from counts only
// ----------------------------------------------------------------------------
export function readout(series, window) {
  if (series.length && series.every(s => s.withheld)) return [WITHHELD_NOTE];
  const usable = series.filter(s => s.n >= 2);
  if (!usable.length) return ['Too few events with data to read a pattern.'];
  const consistency = s => Math.max(s.up, s.down) / s.n;
  const ranked = [...usable].sort((a, b) =>
    (consistency(b) - consistency(a)) || (b.n - a.n) || (b.notable - a.notable));
  return ranked.slice(0, 2).map(s => {
    const rose = s.up >= s.down;
    const k = rose ? s.up : s.down;
    const beyond = s.notable ? ` (${s.notable} beyond the normal range)` : '';
    if (s.up === s.down) return `${s.label} split evenly: up in ${s.up}, down in ${s.down} of ${s.n} events at +${window}d.`;
    return `${s.label} ${rose ? 'rose' : 'fell'} in ${k} of ${s.n} events at +${window}d${beyond}.`;
  });
}

// ----------------------------------------------------------------------------
// 5. EVALUATE
// ----------------------------------------------------------------------------
export function evaluateRungs(impact, analogs, { window = 5, gates = null, related = true } = {}) {
  const events = collectEvents(impact, { gates, related });
  const seriesById = Object.fromEntries((analogs?.series || []).map(s => [s.id, s]));
  const rungs = (analogs?.rungs || []).map(r => {
    const series = r.series.filter(id => seriesById[id]).map(id => seriesModel(seriesById[id], events, window));
    return { id: r.id, label: r.label, question: r.question, series, readout: readout(series, window) };
  });
  return {
    window,
    events: events.map(({ ev, match, gates: g }) => ({ id: ev.analog.id, label: ev.analog.label, t0: ev.analog.t0, match, gates: g })),
    rungs
  };
}

// ----------------------------------------------------------------------------
// 6. WATCHLIST: the owner's own funds (data/market-watchlist.local.json, gitignored)
// ----------------------------------------------------------------------------
// Adds them as series, as a "Your watchlist" rung at the top, and into each
// event's results, so both views show them like any other row.
export function mergeWatchlist(analogs, watch) {
  if (!analogs || !watch?.series?.length) return analogs;
  const ids = new Set(analogs.series.map(s => s.id));
  const extra = watch.series.filter(s => !ids.has(s.id)).map(({ symbols, ...s }) => s);
  const rung = { id: 'watchlist', label: watch.rung?.label || 'Your watchlist',
                 question: watch.rung?.question || 'How did your own funds react?', series: extra.map(s => s.id) };
  return {
    ...analogs,
    sectors: [...(analogs.sectors || []), { id: 'watchlist', label: rung.label }],
    series: [...analogs.series, ...extra],
    rungs: [rung, ...(analogs.rungs || []).filter(r => r.id !== 'watchlist')],
    events: analogs.events.map(ev => ({ ...ev, results: { ...ev.results, ...(watch.results?.[ev.id] || {}) } })),
    watchlist: { count: extra.length, generated: watch.generated || null, errors: watch.errors || [] }
  };
}
