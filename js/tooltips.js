// tooltips.js - HTML for the 3D globe's hover tooltips (24 Nov 2026).
// Every value that can come from a feed, an upload or the user is escaped here, in one place.
// Tested by tests/tooltips.test.mjs.

// =============================================================================
// 1. ESCAPING
// =============================================================================
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const e = escapeHtml;

// =============================================================================
// 2. TOOLTIP BUILDERS (same markup as the old inline templates in globe-3d.js)
// =============================================================================
export function nationTip(n, { gdpStr, epLabel }, C) {
  return `<b style="color:${C.cyan};">${e(n.id)}</b> <b>${e(n.name)}</b> <span style="color:${C.emerald};">${e(gdpStr)}</span>` +
         `${epLabel ? ` <span style="color:${C.cyan};">[${e(epLabel)}]</span>` : ''}` +
         `<br/><span class="dim">${e(n.region)}</span>`;
}

export function flashTip(c, C) {
  return `<b style="color:${C.crimson};">FLASHPOINT // ${e(c.name)}</b> <span style="color:${C.amber};">SEV ${e(c.severity)}</span><br/><span class="dim">${e(c.intensity)}</span>`;
}

export function dispatchTip(ev, C) {
  const title = String(ev.title ?? '');
  return `<span style="color:${C.amber};">DISPATCH // ${e(ev.source)} // ${e(ev.theater)}</span><br/><b>${e(title.slice(0, 78))}${title.length > 78 ? '…' : ''}</b>`;
}

export function gateTip(cp, { isBorder, stateColor, coarse }, C) {
  return `<b style="color:${C.cyan};">${isBorder ? 'BORDER GATE' : 'GATE'} // ${e(cp.name)}</b> <span style="color:${stateColor};">[${e(String(cp.state).toUpperCase())}]</span><br/><span class="dim">${e(cp.dailyFlow)} · ${coarse ? 'tap' : 'click'} to cycle state</span>`;
}

export function siteTip(s, { coarse }) {
  return `<b style="color:#E3C98F;">${s.sovereign ? 'SOVEREIGN NODE' : 'SAVED SITE'} // ${e(s.name)}</b><br/><span class="dim">${coarse ? 'Tap: set destination' : 'Click: set destination · Shift+Click: set origin'}</span>`;
}
