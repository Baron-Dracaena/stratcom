// ============================================================================
// MARKET RUNGS PANEL (6 Dec 2026)
//    Renders evaluateRungs() output: the corridor effect, one card per rung
//    with a dot strip per series, and a Compare card for pinned series.
//    Controls are plain buttons with data-mkt-* attributes; main.js handles
//    the clicks. Every value is escaped. Tested by tests/market-rungs.test.mjs.
// ============================================================================

import { escapeHtml as e } from './tooltips.js';
import { FOOTER } from './market-panel.js';
import { WITHHELD_NOTE } from './market-engine.js';

// ----------------------------------------------------------------------------
// 1. FORMATTING
// ----------------------------------------------------------------------------
const MINUS = '−';
export const MAX_PINS = 4;

function fmt(v, unit) {
  if (v == null) return '—';
  const sign = v > 0 ? '+' : v < 0 ? MINUS : '';
  if (unit === 'bp') return `${sign}${Math.abs(Math.round(v))}bp`;
  if (unit === 'pt') return `${sign}${Math.abs(v).toFixed(1)}pt`;
  return `${sign}${Math.abs(v).toFixed(2)}%`;
}

// ----------------------------------------------------------------------------
// 2. CONTROLS (shared by both views)
// ----------------------------------------------------------------------------
const btn = (attr, value, label, on, extra = '') =>
  `<button type="button" class="mkt-seg${on ? ' active' : ''}" data-mkt-set="${attr}:${value}" aria-pressed="${on}"${extra}>${label}</button>`;

export function viewToggleHtml(view) {
  return `<div class="mkt-controls"><span class="mkt-seg-group">${btn('mode', 'gate', 'By gate', view.mode !== 'rung')}${btn('mode', 'rung', 'By rung', view.mode === 'rung')}</span></div>`;
}

function rungControlsHtml(view, focus) {
  const noCorridor = !focus || !focus.gates.length;
  return `<div class="mkt-controls mkt-filters">
    <span class="mkt-seg-group" title="Trading days after the event">${[1, 5, 20].map(w => btn('window', w, `+${w}d`, view.window === w)).join('')}</span>
    <span class="mkt-seg-group mkt-scope">${btn('scope', 'all', 'All disrupted gates', view.scope !== 'corridor')}${btn('scope', 'corridor', 'This corridor only', view.scope === 'corridor', noCorridor ? ' disabled title="No disrupted gate on the selected corridor"' : '')}</span>
    <span class="mkt-seg-group">${btn('related', view.related ? 'off' : 'on', view.related ? 'Analogs + related' : 'True analogs only', true)}</span>
  </div>`;
}

// ----------------------------------------------------------------------------
// 3. CORRIDOR EFFECT (X)
// ----------------------------------------------------------------------------
function corridorHtml(focus) {
  if (!focus) return '';
  const route = `${e(focus.origin)} → ${e(focus.dest)}`;
  if (!focus.reachable) {
    return `<div class="intel-card mkt-corridor"><div class="card-title">Corridor effect · ${route}</div>
      <div class="mkt-summary">No sea or land route is open in the sim. War-risk ${e(String(focus.warRiskBps))} bps.</div></div>`;
  }
  const costs = `${focus.deltaDays > 0 ? '+' : ''}${e(focus.deltaDays.toFixed(1))} days · ${focus.deltaFreightPerTonneUSD >= 0 ? '+' : MINUS}$${e(Math.abs(focus.deltaFreightPerTonneUSD).toFixed(2))}/t freight · war-risk ${e(String(focus.warRiskBps))} bps`;
  const gates = focus.gates.length
    ? `Disrupted gates: ${e((focus.gateNames || focus.gates).join(', '))}.`
    : 'This corridor crosses no disrupted gate.';
  return `<div class="intel-card mkt-corridor"><div class="card-title">Corridor effect · ${route}</div>
    <div class="mkt-corridor-costs">${costs}</div><div class="mkt-summary">${gates}</div></div>`;
}

// ----------------------------------------------------------------------------
// 4. ONE SERIES: a dot per event on its own scale
// ----------------------------------------------------------------------------
const STRIP_WIDTH = 316;
const DOT_STEP = 9;
const EDGE = 6;

function stripSvg(s) {
  const extent = Math.max(Math.abs(s.min), Math.abs(s.max)) || 1;
  const center = STRIP_WIDTH / 2;
  const rowEnds = [];
  // Keep each event's horizontal value. Fill the closest available row
  // to the baseline, alternating above and below for coincident moves.
  const placed = [...s.points].sort((a, b) => a.value - b.value).map(point => {
    const x = center + point.value / extent * (center - EDGE);
    let row = 0;
    while (row < rowEnds.length && x - rowEnds[row] < DOT_STEP) row++;
    rowEnds[row] = x;
    const offset = row % 2 ? -(row + 1) / 2 : row / 2;
    return { point, x, offset };
  });
  const baseline = EDGE + Math.floor(rowEnds.length / 2) * DOT_STEP;
  const height = 2 * EDGE + (rowEnds.length - 1) * DOT_STEP;
  const dots = placed.map(({ point: p, x, offset }) => {
    const cls = `mkt-dot mkt-dot-${p.notable ? 'notable' : 'normal'} mkt-dot-${p.match}`;
    const tip = `${p.label} (${p.t0}): ${fmt(p.value, s.unit)}${p.notable ? ', beyond normal range' : ''}`;
    return `<circle class="${cls}" cx="${x.toFixed(2)}" cy="${baseline + offset * DOT_STEP}" r="3.3"><title>${e(tip)}</title></circle>`;
  }).join('');
  return `<svg class="mkt-strip" viewBox="0 0 ${STRIP_WIDTH} ${height}" role="img" aria-label="${e(`${s.label}: ${s.n} events`)}">
    <line class="mkt-baseline" x1="0" y1="${baseline}" x2="${STRIP_WIDTH}" y2="${baseline}"/>
    <line class="mkt-zero" x1="${center}" y1="0" x2="${center}" y2="${height}"/>${dots}</svg>`;
}

function seriesRowHtml(s, pinned) {
  if (s.withheld) {
    return `<tr>
    <th class="mkt-series">${e(s.label)}${s.proxy ? ' <span class="mkt-proxy">proxy</span>' : ''}</th>
    <td class="mkt-withheld" colspan="3">${e(WITHHELD_NOTE)}</td>
  </tr>`;
  }
  const on = pinned.includes(s.id);
  const full = !on && pinned.length >= MAX_PINS;
  const range = s.n ? `${fmt(s.min, s.unit)} … ${fmt(s.max, s.unit)}` : 'no data';
  return `<tr>
    <th class="mkt-series">${e(s.label)}${s.proxy ? ' <span class="mkt-proxy">proxy</span>' : ''}</th>
    <td class="mkt-strip-cell">${s.n ? stripSvg(s) : ''}<div class="mkt-range">${e(range)}</div></td>
    <td class="mkt-count">${s.n ? `up in ${s.up} of ${s.n}` : '—'}</td>
    <td class="mkt-action"><button type="button" aria-label="${on ? 'Unpin' : 'Pin'} ${e(s.label)}" class="mkt-pin${on ? ' active' : ''}" data-mkt-pin="${e(s.id)}" aria-pressed="${on}"${full ? ' disabled' : ''} title="${on ? 'Unpin' : full ? `Up to ${MAX_PINS} pins` : 'Pin to compare'}">${on ? '−' : '+'}</button></td>
  </tr>`;
}

function rungHtml(r, pinned) {
  return `<div class="intel-card mkt-rung">
    <div class="mkt-head"><span class="card-title">${e(r.label)}</span><span class="mkt-flow">${e(r.question)}</span></div>
    ${r.readout.map(line => `<div class="mkt-moved">${e(line)}</div>`).join('')}
    <table class="mkt-table mkt-rung-table"><tbody>${r.series.map(s => seriesRowHtml(s, pinned)).join('')}</tbody></table>
  </div>`;
}

// ----------------------------------------------------------------------------
// 5. COMPARE (pinned series side by side)
// ----------------------------------------------------------------------------
function compareHtml(m, pinned) {
  const all = m.rungs.flatMap(r => r.series);
  const cols = pinned.map(id => all.find(s => s.id === id)).filter(Boolean);
  if (!cols.length) return '';
  const rows = m.events.map(ev => `<tr class="mkt-cmp-row mkt-cmp-${e(ev.match)}"><th class="mkt-series">${ev.match === 'related' ? '◇ ' : ''}${e(ev.label)}</th>${cols.map(s => {
    if (s.withheld) return `<td class="mkt-cell mkt-withheld">${e(WITHHELD_NOTE)}</td>`;
    const p = s.points.find(x => x.eventId === ev.id);
    return `<td class="mkt-cell${p && !p.notable ? ' mkt-dim' : ''}${p ? '' : ' mkt-na'}">${e(fmt(p?.value, s.unit))}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="intel-card mkt-compare"><div class="card-title">Compare at +${m.window}d</div>
    <table class="mkt-table"><thead><tr><th></th>${cols.map(s => `<th>${e(s.label)} <button type="button" class="mkt-pin active" data-mkt-pin="${e(s.id)}" title="Unpin">−</button></th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody></table>
    <div class="mkt-foot">Bold = beyond the normal range. Rows marked ◇ are related events, not true analogs.</div></div>`;
}

// ----------------------------------------------------------------------------
// 6. WHOLE VIEW
// ----------------------------------------------------------------------------
export function renderRungPanel(m, analogs, view, focus) {
  const pinned = view.compare || [];
  const head = corridorHtml(focus) + rungControlsHtml(view, focus);
  if (!analogs) return head + `<div class="intel-card mkt-warn"><div class="mkt-summary">Couldn’t load past reactions. <button class="retry-data" data-retry="market">Retry</button></div></div>`;
  if (!m.events.length) {
    const why = view.scope === 'corridor' ? 'No disrupted gate on the selected corridor has a past event.' : 'No past events to read. Contest or blockade a gate in War-game gates.';
    return head + `<div class="intel-card"><div class="mkt-summary">${why}</div></div>`;
  }
  const analogN = m.events.filter(x => x.match === 'analog').length;
  const legend = `<details class="mkt-related mkt-legend"><summary>
    <b>${m.events.length} past event${m.events.length === 1 ? '' : 's'}</b>
    <span>${analogN} true analog${analogN === 1 ? '' : 's'} · ${m.events.length - analogN} related</span>
  </summary>
    <ul class="mkt-quiet-list">${m.events.map(x => `<li><span class="mkt-key mkt-dot-${e(x.match)}"></span>${e(x.label)} <span class="mkt-t0">${e(x.t0)} · ${x.match === 'analog' ? 'true analog' : 'related'}</span></li>`).join('')}</ul></details>`;
  return head + compareHtml(m, pinned) + legend + m.rungs.map(r => rungHtml(r, pinned)).join('')
    + `<div class="mkt-foot">${e(FOOTER)} Each dot represents one event. A solid dot marks a move beyond the normal range. The center line marks zero.</div>`;
}
