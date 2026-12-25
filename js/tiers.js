// tiers.js - the TTech confidence grammar (24 Nov 2026).
// Every number says how sure it is, by the shape of a small mark (never by colour alone):
//   measured         solid square      observed or officially reported (World Bank, live AIS)
//   cross_validated  outlined square   checked against an independent source
//   modelled         dashed square     computed by a model or heuristic (router, freight, score)
//   placeholder      hatched square    hand-entered, scripted or assumed
// A number built from several inputs takes the weakest of them.
// Tested by tests/tiers.test.mjs. Styles: css/hud.css, "CONFIDENCE GRAMMAR".

// =============================================================================
// 1. TIERS
// =============================================================================
export const TIERS = ['measured', 'cross_validated', 'modelled', 'placeholder'];

const LABEL = {
  measured: 'Measured',
  cross_validated: 'Cross-validated',
  modelled: 'Modelled',
  placeholder: 'Placeholder'
};

export function weakest(...tiers) {
  let worst = -1;
  for (const t of tiers) {
    const i = TIERS.indexOf(t);
    if (i < 0) return null;            // unknown input: the result is unknown, never stronger
    worst = Math.max(worst, i);
  }
  return worst < 0 ? null : TIERS[worst];
}

// =============================================================================
// 2. THE MARK
// =============================================================================
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function tierMark(tier, why = '') {
  if (!LABEL[tier]) return '';
  const text = LABEL[tier] + (why ? `: ${why}` : '');
  return `<span class="tier-mark t-${tier}" role="img" aria-label="${esc(text)}" title="${esc(text)}"></span>`;
}

// =============================================================================
// 3. STRATCOM PROVENANCE -> TIER
// =============================================================================
// nation-macro.js tags each figure 'WB <year>' (World Bank), 'est.' (hand-entered) or null.
export function macroTier(prov) {
  if (!prov) return null;
  return prov === 'est.' ? 'placeholder' : 'measured';
}
