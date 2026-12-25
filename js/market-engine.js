// ============================================================================
// MARKET IMPACT ENGINE (5 Dec 2026; scope and kind 6 Dec 2026)
//    Gate states in, historical reactions out. Pure: no DOM, no fetch.
//    For each disrupted gate:
//      analogs - events at the same gate AND state (the only true analogs);
//      related - other events at the gate, then events in the gate's region,
//                each labelled as not being a closure of this gate.
//    Global events become reference shocks, shown once for scale. Events are
//    never averaged, and a gate with nothing to show is listed as quiet.
//    Output feeds js/market-panel.js. Tested by tests/market.test.mjs.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. ORDERING
// ----------------------------------------------------------------------------
const STATE_ORDER = { blockaded: 0, contested: 1 };
const byPriority = (a, b) =>
  (STATE_ORDER[a.gate.state] - STATE_ORDER[b.gate.state]) || ((b.exposure?.rank || 0) - (a.exposure?.rank || 0));
const newestFirst = (a, b) => (b.analog.t0 || '').localeCompare(a.analog.t0 || '');
const RELATION_ORDER = { gate_other_state: 0, gate: 1, region: 2 };

// ----------------------------------------------------------------------------
// 2. ONE EVENT: rows (exposed sectors first) and a plain summary of what moved
// ----------------------------------------------------------------------------
// Series flagged "withheld" in the data file keep their row but carry no numbers.
export const WITHHELD_NOTE = 'not included in public version';

function buildRows(event, analogs, exposedSectors) {
  const windows = analogs.method?.windows || [1, 5, 20];
  const threshold = analogs.method?.z_threshold ?? 2;
  const rows = analogs.series.map(s => {
    const r = (s.withheld && { h: null, x: null, z: null, note: WITHHELD_NOTE }) || event.results?.[s.id] || { h: null, x: null, z: null, note: 'Not measured for this event.' };
    const notable = Object.fromEntries(windows.map(w => [w, r.z?.[w] != null && Math.abs(r.z[w]) >= threshold]));
    return { id: s.id, label: s.label, sector: s.sector, unit: s.unit, proxy: !!s.proxy, withheld: !!s.withheld,
             exposed: exposedSectors ? exposedSectors.includes(s.sector) : null,
             h: r.h, x: r.x, z: r.z, notable, note: r.note || null };
  });
  if (!exposedSectors) return rows;
  return [...rows.filter(r => r.exposed), ...rows.filter(r => !r.exposed)];
}

function summarize(rows, windows) {
  const measured = rows.filter(r => r.h && Object.values(r.h).some(v => v != null));
  const moves = [];
  for (const r of measured) {
    for (const w of windows) if (r.notable[w]) moves.push({ label: r.label, unit: r.unit, w, value: r.h[w], z: r.z[w] });
  }
  const movedRows = new Set(moves.map(m => m.label));
  moves.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
  const top = [];
  for (const m of moves) if (!top.some(t => t.label === m.label) && top.length < 3) top.push(m);
  return { measured: measured.length, moved: movedRows.size, top };
}

function eventModel(event, analogs, exposedSectors, relation = null) {
  const { results, ...meta } = event;
  const rows = buildRows(event, analogs, exposedSectors);
  return { analog: meta, relation, rows, summary: summarize(rows, analogs.method?.windows || [1, 5, 20]) };
}

// ----------------------------------------------------------------------------
// 3. EVALUATE
// ----------------------------------------------------------------------------
export function evaluateMarketImpact(chokepoints, analogs, exposure) {
  const cards = [], quiet = [];
  const events = analogs?.events || [];
  for (const cp of chokepoints) {
    if (!(cp.state in STATE_ORDER)) continue;                    // open gates have nothing to show
    const gate = { id: cp.id, name: cp.name, shortName: cp.shortName || cp.name, state: cp.state, dailyFlow: cp.dailyFlow || '' };
    const exp = exposure[cp.id] || { rank: 0, sectors: [], flows: {} };
    const scopeOf = e => e.scope || 'gate';

    const exact = events.filter(e => scopeOf(e) === 'gate' && e.gate === cp.id && e.state === cp.state);
    const related = [];
    for (const e of events) {
      if (scopeOf(e) === 'gate' && e.gate === cp.id && e.state !== cp.state) {
        related.push({ e, rel: e.state ? 'gate_other_state' : 'gate' });
      } else if (scopeOf(e) === 'region' && exp.region && e.region === exp.region) {
        related.push({ e, rel: 'region' });
      }
    }
    if (!exact.length && !related.length) { quiet.push({ gate, exposure: exp }); continue; }
    cards.push({
      gate, exposure: exp,
      analogs: exact.map(e => eventModel(e, analogs, exp.sectors)).sort(newestFirst),
      related: related.map(({ e, rel }) => eventModel(e, analogs, exp.sectors, rel))
        .sort((a, b) => (RELATION_ORDER[a.relation] - RELATION_ORDER[b.relation]) || newestFirst(a, b))
    });
  }
  const anyDisrupted = cards.length + quiet.length > 0;
  const reference = anyDisrupted
    ? events.filter(e => e.scope === 'global').map(e => eventModel(e, analogs, null)).sort(newestFirst)
    : [];
  return { cards: cards.sort(byPriority), quiet: quiet.sort(byPriority), reference,
           pending: analogs?.pending || [], analogsMissing: !analogs };
}
