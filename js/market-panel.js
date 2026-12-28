// ============================================================================
// MARKET IMPACT PANEL (5 Dec 2026; related events and reference shocks 6 Dec 2026)
//    Renders evaluateMarketImpact() output as HTML for the Market impact tab.
//    Every value is escaped here. Tested by tests/market.test.mjs.
// ============================================================================

import { escapeHtml as e } from './tooltips.js';
import { WITHHELD_NOTE } from './market-engine.js';

// ----------------------------------------------------------------------------
// 1. COPY AND FORMATTING
// ----------------------------------------------------------------------------
export const FOOTER = 'Historical reaction, not a forecast. Basilisk outputs scenarios only.';
export const NOTHING_MOVED = 'No series moved outside its normal range.';
const WINDOWS = [1, 5, 20];
const MINUS = '−';
const RELATION_LABEL = {
  gate_other_state: state => `same gate, when ${state}`,
  gate: () => 'same gate, not a closure',
  region: () => 'same region, not a closure'
};

function fmtMove(v, unit) {
  if (v == null) return null;
  const sign = v > 0 ? '+' : v < 0 ? MINUS : '';
  if (unit === 'bp') return `${sign}${Math.abs(Math.round(v))}bp`;
  if (unit === 'pt') return `${sign}${Math.abs(v).toFixed(1)}pt`;
  return `${sign}${Math.abs(v).toFixed(2)}%`;
}

function safeHref(u) {
  try { const url = new URL(u); return url.protocol === 'https:' ? url.href : null; } catch (_) { return null; }
}

const sectorLabel = (analogs, id) =>
  (analogs?.sectors || []).find(s => s.id === id)?.label || id.replace(/_/g, ' ');

// ----------------------------------------------------------------------------
// 2. TABLE CELLS AND ROWS
// ----------------------------------------------------------------------------
function cell(row, w) {
  const v = fmtMove(row.h?.[w], row.unit);
  if (v == null) {
    const why = row.h ? (row.note || 'No data for this window.') : (row.note || 'No data.');
    return `<td class="mkt-cell mkt-na" title="${e(why)}">—</td>`;
  }
  const z = row.z?.[w];
  const tip = z == null ? 'Not enough history to judge normal range.' : `z = ${z.toFixed(1)} vs normal moves`;
  return `<td class="mkt-cell${row.notable[w] ? '' : ' mkt-dim'}" title="${e(tip)}">${e(v)}</td>`;
}

function excessCell(row) {
  const v = fmtMove(row.x?.[5], row.unit);
  return v == null ? '<td class="mkt-cell mkt-na">·</td>'
    : `<td class="mkt-cell mkt-excess" title="5-day move minus SPY">${e(v)}</td>`;
}

function rowHtml(row, showExcess) {
  const label = `${e(row.label)}${row.proxy ? ' <span class="mkt-proxy">proxy</span>' : ''}`;
  if (row.withheld) {
    return `<tr><th class="mkt-series">${label}</th><td class="mkt-cell mkt-withheld" colspan="${WINDOWS.length + (showExcess ? 1 : 0)}">${e(WITHHELD_NOTE)}</td></tr>`;
  }
  const note = row.note && row.h ? ` title="${e(row.note)}"` : '';
  return `<tr><th class="mkt-series"${note}>${label}</th>${WINDOWS.map(w => cell(row, w)).join('')}${showExcess ? excessCell(row) : ''}</tr>`;
}

function tableHtml(rows) {
  const exposed = rows.filter(r => r.exposed === true);
  const showExcess = !rows.some(r => r.id === 'market' && r.withheld);   // no benchmark, no "vs SPY" column
  const draw = r => rowHtml(r, showExcess);
  const body = exposed.length && exposed.length < rows.length
    ? exposed.map(draw).join('') + `<tr class="mkt-divider"><th colspan="${showExcess ? 5 : 4}">Other series</th></tr>`
      + rows.filter(r => r.exposed !== true).map(draw).join('')
    : rows.map(draw).join('');
  return `<table class="mkt-table">
      <thead><tr><th></th><th>+1d</th><th>+5d</th><th>+20d</th>${showExcess ? '<th title="5-day move minus SPY">vs SPY</th>' : ''}</tr></thead>
      <tbody>${body}</tbody>
    </table>`;
}

// ----------------------------------------------------------------------------
// 3. ONE EVENT: plain summary line, then the details and the full table
// ----------------------------------------------------------------------------
export function movedLine(summary) {
  if (!summary.measured) return 'No data measured for this event.';
  if (!summary.moved) return NOTHING_MOVED;
  const top = summary.top.map(m => `${m.label} ${fmtMove(m.value, m.unit)} (+${m.w}d)`).join(', ');
  return `${summary.moved} of ${summary.measured} series moved beyond the normal range: ${top}.`;
}

function eventDetails(ev) {
  const a = ev.analog;
  const links = (a.sources || []).map(safeHref).filter(Boolean)
    .map(h => `<a href="${e(h)}" target="_blank" rel="noopener noreferrer">source</a>`).join(' · ');
  return `
    <div class="mkt-analog">${a.kind ? `<span class="mkt-chip">${e(a.kind)}</span>` : ''}<span class="mkt-chip">expected to last: ${e(a.durationExpectation || 'unknown')}</span>
      <span class="mkt-t0">t0 ${e(a.t0)}${a.t0_basis ? ` · ${e(a.t0_basis)}` : ''}</span></div>
    ${a.summary ? `<div class="mkt-summary">${e(a.summary)}</div>` : ''}
    ${a.confounds ? `<div class="mkt-confound"><b>Same-time news:</b> ${e(a.confounds)}</div>` : ''}
    ${tableHtml(ev.rows)}
    <div class="mkt-foot">Grey = within normal range (|z| &lt; 2). ${links}</div>`;
}

function analogHtml(ev) {
  return `<div class="mkt-event">
    <div class="mkt-event-title">Analog: <b>${e(ev.analog.label)}</b></div>
    <div class="mkt-moved${ev.summary.moved ? '' : ' mkt-none'}">${e(movedLine(ev.summary))}</div>
    ${eventDetails(ev)}
  </div>`;
}

function collapsedHtml(ev, state) {
  const tag = ev.relation ? RELATION_LABEL[ev.relation](ev.analog.state || state) : 'reference';
  return `<details class="mkt-related">
    <summary><b>${e(ev.analog.label)}</b> <span class="mkt-rel">${e(tag)}</span>
      <span class="mkt-moved${ev.summary.moved ? '' : ' mkt-none'}">${e(movedLine(ev.summary))}</span></summary>
    ${eventDetails(ev)}
  </details>`;
}

// ----------------------------------------------------------------------------
// 4. ONE GATE
// ----------------------------------------------------------------------------
function cardHtml(c) {
  return `
  <div class="intel-card mkt-card mkt-${e(c.gate.state)}">
    <div class="mkt-head">
      <span class="card-title">${e(c.gate.shortName)} · ${e(c.gate.state.toUpperCase())}</span>
      <span class="mkt-flow">${e(c.gate.dailyFlow)}</span>
    </div>
    ${c.analogs.length ? c.analogs.map(analogHtml).join('')
      : `<div class="mkt-summary">No past event at this gate in this state. Related events below are not closures of this gate.</div>`}
    ${c.related.length ? `<div class="mkt-subhead">Related events (${c.related.length})</div>${c.related.map(r => collapsedHtml(r, c.gate.state)).join('')}` : ''}
    <div class="mkt-foot">${e(FOOTER)}</div>
  </div>`;
}

// ----------------------------------------------------------------------------
// 5. GATES WITH NOTHING TO SHOW, REFERENCE SHOCKS, PENDING EVENTS
// ----------------------------------------------------------------------------
function quietHtml(quiet, analogs) {
  if (!quiet.length) return '';
  const items = quiet.map(q => {
    const sectors = q.exposure.sectors.map(s => sectorLabel(analogs, s)).join(', ');
    const exposes = [sectors && `Exposes: ${sectors}.`, q.exposure.note].filter(Boolean).join(' ') || 'No listed market exposure.';
    return `<li><b>${e(q.gate.shortName)}</b> <span class="mkt-state mkt-${e(q.gate.state)}">${e(q.gate.state)}</span>
      <div class="mkt-flow">${e(q.gate.dailyFlow)}</div>
      <div class="mkt-exposes">${e(exposes)}</div></li>`;
  }).join('');
  return `<div class="intel-card mkt-quiet"><div class="card-title">${analogs ? 'No historical analog' : 'Scenario exposure'}</div>
    <div class="mkt-summary">${analogs ? "These gates are disrupted in the sim, but there's no measured past event for the gate or its region." : "Exposure reflects the scenario only. Historical comparisons are unavailable."}</div>
    <ul class="mkt-quiet-list">${items}</ul></div>`;
}

function referenceHtml(reference) {
  if (!reference.length) return '';
  return `<div class="intel-card mkt-reference"><div class="card-title">Reference shocks</div>
    <div class="mkt-summary">Market-wide events, for scale. Not tied to any gate.</div>
    ${reference.map(r => collapsedHtml(r)).join('')}
    <div class="mkt-foot">${e(FOOTER)}</div></div>`;
}

function statusHtml(analogs, pending) {
  if (!analogs) {
    return `<div class="intel-card mkt-warn"><div class="card-title">Historical data unavailable</div>
      <div class="mkt-summary">Couldn’t load past reactions. <button class="retry-data" data-retry="market">Retry</button></div></div>`;
  }
  const s = analogs.sources || {};
  const alp = (analogs.series || []).some(x => x.withheld) ? `Equities, ETFs and VIX: ${WITHHELD_NOTE}`
    : s.alpaca ? `Alpaca (${e(s.alpaca_feed || 'sip')})` : 'Alpaca off: equity rows are empty until keys are set and the build is re-run';
  const wait = pending.length ? ` · ${pending.length} proposed events await sign-off (not measured)` : '';
  const w = analogs.watchlist;
  const watch = w?.count ? ` · Your watchlist: ${w.count} funds (local only)${w.errors?.length ? `, ${w.errors.length} lines skipped (see the build output)` : ''}` : '';
  return `<div class="mkt-status">Analogs built ${e((analogs.generated || '').slice(0, 10))} · FRED · ${alp}${wait}${watch}</div>`;
}

// ----------------------------------------------------------------------------
// 6. WHOLE PANEL
// ----------------------------------------------------------------------------
export function renderMarketPanel(model, analogs) {
  const status = statusHtml(analogs, model.pending || []);
  if (!model.cards.length && !model.quiet.length) {
    return `${status}<div class="intel-card"><div class="mkt-summary">No gate is contested or blockaded. Change a gate in War-game gates to see what it would hit.</div></div>`;
  }
  return status + model.cards.map(cardHtml).join('') + quietHtml(model.quiet, analogs) + referenceHtml(model.reference || []);
}
