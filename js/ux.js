// ============================================================================
// LAYER 6: v5 EXPERIENCE LAYER (7 Dec 2026)
// ============================================================================
// Command palette, intro, sitrep, toasts and keyboard shortcuts. This module never
// computes anything and never reaches into the router: it clicks the same buttons the
// HUD has, and calls the few functions main.js hands over on 'stratcom:ready'
// (flyTo, setGate, openDossier, switchTab, read-only lookups).
//
//   Ctrl/⌘+K or /   command palette: theatres, gates (fly or set state), nations,
//                   layers, actions, and whatever add-ons list (ctx.searchItems)
//   1-9             theatre presets          g i b     left tabs (gates, intel/flashpoints, blocs)
//   c d m           right tabs (chemistry, dossier, market)
//   h               hide / show the panels   k   this list   (add-ons may add keys: ctx.addonKeys)
//   o               3D globe spin on / off (opens the 3D Earth if needed)
//   (a = monitor mode and f = fullscreen live in js/flow.js)
// ============================================================================
export const UX_BUILD = 'ux-1';

// ----------------------------------------------------------------------------
// 1. HELPERS
// ----------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const typing = e => {
  const t = e.target;
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};
const modalOpen = () => $$('.stratcom-modal-backdrop, .legend-backdrop').some(m => !m.hidden && m.offsetParent !== null);
function store(key, val) {
  try { if (val === undefined) return sessionStorage.getItem(key); sessionStorage.setItem(key, val); } catch (_) { return null; }
  return null;
}

let ctx = null;

// ----------------------------------------------------------------------------
// 2. TOASTS
// ----------------------------------------------------------------------------
let toastBox = null;
export function toast(text, kind = '') {
  if (!toastBox) { toastBox = document.createElement('div'); toastBox.className = 'v5-toasts'; document.body.appendChild(toastBox); }
  const t = document.createElement('div');
  t.className = `v5-toast ${kind}`;
  t.innerHTML = `<i></i>${esc(text)}`;
  toastBox.appendChild(t);
  setTimeout(() => t.remove(), 2700);
  while (toastBox.children.length > 3) toastBox.firstChild.remove();
}

// ----------------------------------------------------------------------------
// 3. INTRO (once per browser session; any key or click skips it)
// ----------------------------------------------------------------------------
function intro() {
  if (REDUCED || store('stratcom.v5.intro') === '1' || window.innerWidth < 700) return null;
  store('stratcom.v5.intro', '1');
  const el = document.createElement('div');
  el.className = 'v5-intro';
  el.innerHTML = `<div class="box">
      <div class="orbit"><i></i><i></i><i></i><b></b></div>
      <div class="mark">BASILISK</div><div class="sub">Geo-OSINT · TTech Energy</div>
      <div class="lines"></div><div class="bar"><i></i></div>
      <div class="skip">press any key to skip</div></div>`;
  document.body.appendChild(el);
  const lines = $('.lines', el), bar = $('.bar i', el);
  let n = 0, done = false;
  const add = (a, b) => {
    const d = document.createElement('div');
    d.innerHTML = `<span>${esc(a)}</span><span>${esc(b)}</span>`;
    lines.appendChild(d);
    requestAnimationFrame(() => d.classList.add('on'));
    bar.style.width = `${Math.min(100, ++n * 17)}%`;
  };
  const close = () => {
    if (done) return; done = true;
    bar.style.width = '100%';
    el.classList.add('out');
    setTimeout(() => el.remove(), 800);
    removeEventListener('keydown', close, true); el.removeEventListener('click', close);
  };
  addEventListener('keydown', close, true); el.addEventListener('click', close);
  const steps = [['Night chart', 'loading'], ['Sea lanes and gates', 'loading']];
  steps.forEach((s, i) => setTimeout(() => !done && add(...s), 180 + i * 260));
  setTimeout(close, 7000);     // never hold the console hostage
  return {
    ready(c) {
      if (done) return;
      const st = c.chokepoints.reduce((a, g) => (a[g.state] = (a[g.state] || 0) + 1, a), {});
      const seq = [
        ['Router', 'online'],
        ['Chokepoints', `${c.chokepoints.length} · ${st.contested || 0} contested · ${st.blockaded || 0} blockaded`],
        ['Nations', `${c.nations.length} dossiers`]
      ];
      seq.forEach((s, i) => setTimeout(() => !done && add(...s), 120 + i * 220));
      setTimeout(close, 120 + seq.length * 220 + 650);
    }
  };
}

// ----------------------------------------------------------------------------
// 4. SITREP CHIP (gate states at a glance; a toast when one changes)
// ----------------------------------------------------------------------------
function sitrep() {
  const brand = $('.brand-cluster .brand-sub');
  if (!brand) return;
  const host = document.createElement('div');
  host.className = 'v5-sitrow';
  brand.after(host);
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'v5-sitrep';
  chip.title = 'Gate states. Click for the war-game gates.';
  host.appendChild(chip);
  const hint = document.createElement('span');
  hint.className = 'v5-kbd-hint';
  hint.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  hint.title = 'Command palette';
  hint.style.cursor = 'pointer';
  hint.addEventListener('click', () => palette.open());
  host.appendChild(hint);
  chip.addEventListener('click', () => ctx.switchTab('left', 'wargame'));
  let last = Object.fromEntries(ctx.chokepoints.map(g => [g.id, g.state]));
  const paint = () => {
    const st = { open: 0, contested: 0, blockaded: 0 };
    ctx.chokepoints.forEach(g => { st[g.state] = (st[g.state] || 0) + 1; });
    chip.innerHTML = `<span><i class="d o"></i><b>${st.open}</b></span><span><i class="d c"></i><b>${st.contested}</b></span>` +
                     `<span><i class="d b"></i><b>${st.blockaded}</b></span>`;
    ctx.chokepoints.forEach(g => {
      if (last[g.id] && last[g.id] !== g.state) { toast(`${g.shortName || g.name} now ${g.state}`, g.state); ripple(g.lat, g.lng, g.state); }
      last[g.id] = g.state;
    });
  };
  paint();
  setInterval(paint, 800);
}

/** A ring that spreads from a gate when its state changes (2D map only; gone after 1.6 s). */
function ripple(lat, lng, st) {
  if (REDUCED || !ctx.map || !window.L) return;
  const m = window.L.marker([lat, lng], { interactive: false, keyboard: false,
    icon: window.L.divIcon({ className: '', html: `<div class="v5-ripple ${st}"></div>`, iconSize: [0, 0], iconAnchor: [0, 0] }) })
    .addTo(ctx.map);
  setTimeout(() => ctx.map.removeLayer(m), 1700);
}

// ----------------------------------------------------------------------------
// 5. COMMAND PALETTE
// ----------------------------------------------------------------------------
function score(q, text) {
  // subsequence match; bonuses for word starts and runs. Returns [score, matched indexes] or null.
  if (!q) return [1, []];
  const t = text.toLowerCase();
  let i = 0, s = 0, run = 0;
  const hit = [];
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      const start = j === 0 || /[\s\-/(·,]/.test(t[j - 1]);
      run = hit.length && hit[hit.length - 1] === j - 1 ? run + 1 : 0;
      s += 1 + (start ? 3 : 0) + run * 2;
      hit.push(j); i++;
    }
  }
  if (i < q.length) return null;
  // a match scattered across the whole string is noise: demand most letters in runs or at word starts
  if (q.length >= 3 && s < q.length * 2.2) return null;
  if (t.startsWith(q)) s += 8;
  return [s - t.length * 0.02, hit];
}
const mark = (text, hit) => [...text].map((ch, i) => (hit.includes(i) ? `<mark>${esc(ch)}</mark>` : esc(ch))).join('');

function items() {
  const out = [];
  const push = (kind, ic, title, sub, run, weight = 0) => out.push({ kind, ic, title, sub, run, weight });
  $$('.theater-pill').forEach((b, i) => push('Theatre', '◎', b.textContent.trim(), i < 9 ? `key ${i + 1}` : '', () => b.click(), 2));
  $$('.layer-chip[data-layer]:enabled').forEach(b => push('Layer', b.classList.contains('active') ? '●' : '○',
    `${b.classList.contains('active') ? 'Hide' : 'Show'} ${b.textContent.trim()}`, 'layer', () => b.click()));
  const btn = (id, title, sub, ic = '›') => { const b = document.getElementById(id); if (b) push('Action', ic, title, sub, () => b.click(), 1); };
  btn('btnToggleHUD', 'Hide / show the panels', 'key h');
  btn('btnOpenLegend', 'Legend and glossary', 'key ?');
  btn('btnLiveGates', 'Reset gates to default settings', 'war-game');
  btn('btnRandomGates', 'Randomize every gate', 'war-game', '⚄');
  btn('btnResetGates', 'Open every gate', 'war-game');
  btn('btnOpenFeedModal', 'Import points or add a site', 'upload CSV GeoJSON', '+');
  $$('.layer-chip:not([data-layer])').forEach(b => {
    const t = b.textContent.trim();
    if (/Sat map|3D Earth/i.test(t)) push('Action', '◐', `Toggle ${t}`, 'basemap', () => b.click(), 1);
  });
  [['left', 'wargame', 'War-game gates', 'g'], ['left', 'conflicts', 'Flashpoints', 'i'], ['left', 'blocs', 'Blocs & GDP', 'b'],
   ['right', 'chemistry', 'Corridor chemistry', 'c'], ['right', 'dossier', 'Nation dossier', 'd'],
   ['right', 'market', 'Market impact', 'm']]
    .forEach(([side, tab, name, key]) => push('Panel', '▤', `Open ${name}`, `key ${key}`, () => ctx.switchTab(side, tab)));
  push('Action', '↻', 'Spin the 3D globe on / off', 'key o', () => toggleSpin(), 1);
  ctx.chokepoints.forEach(g => {
    push('Gate', '⌖', g.name, `${g.state} · fly`, () => ctx.flyTo(g.lat, g.lng, 6), 1);
    ['open', 'contested', 'blockaded'].filter(s => s !== g.state)
      .forEach(s => push('Gate', s === 'blockaded' ? '✕' : s === 'contested' ? '◩' : '□',
        `${{ open: 'Open', contested: 'Contest', blockaded: 'Close (blockade)' }[s]} ${g.name}`,
        `set gate ${s}`, () => { ctx.setGate(g.id, s); }, -1));
  });
  ctx.nations.forEach(n => push('Nation', '⚑', n.name, n.id, () => { ctx.flyTo(n.lat, n.lng, 5); ctx.openDossier(n.id); }));
  (ctx.searchItems ? ctx.searchItems() : []).forEach(it => push(it.kind, it.ic, it.title, it.sub, it.run, it.weight || 0));
  Object.entries(ctx.addonKeys || {}).forEach(([k, a]) => push('Panel', '▤', a.label, `key ${k}`, a.run));
  return out;
}

const palette = {
  el: null, list: null, input: null, all: [], shown: [], sel: 0,
  build() {
    const back = document.createElement('div');
    back.className = 'v5-palette-back';
    back.hidden = true;
    back.innerHTML = `<div class="v5-palette" role="dialog" aria-label="Command palette">
        <input type="text" placeholder="Go anywhere… Hormuz, Germany, close Malacca" aria-label="Search" />
        <div class="v5-pal-list" role="listbox"></div>
        <div class="v5-pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> go</span><span><kbd>Esc</kbd> close</span>
          <span style="margin-left:auto;"><kbd>k</kbd> all shortcuts</span></div></div>`;
    document.body.appendChild(back);
    this.el = back; this.list = $('.v5-pal-list', back); this.input = $('input', back);
    back.addEventListener('mousedown', e => { if (e.target === back) this.close(); });
    this.input.addEventListener('input', () => { this.sel = 0; this.render(); });
    this.input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); this.sel = Math.min(this.shown.length - 1, this.sel + 1); this.render(false); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.sel = Math.max(0, this.sel - 1); this.render(false); }
      else if (e.key === 'Enter') { e.preventDefault(); this.go(this.shown[this.sel]); }
      else if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    });
    this.list.addEventListener('mousemove', e => {
      const it = e.target.closest('.v5-pal-item'); if (!it) return;
      const i = +it.dataset.i; if (i !== this.sel) { this.sel = i; this.render(false); }
    });
    this.list.addEventListener('click', e => { const it = e.target.closest('.v5-pal-item'); if (it) this.go(this.shown[+it.dataset.i]); });
  },
  open() {
    if (!ctx) return;
    if (!this.el) this.build();
    this.all = items();
    this.el.hidden = false; this.input.value = ''; this.sel = 0; this.render();
    this.input.focus();
  },
  close() { if (this.el) this.el.hidden = true; },
  go(it) { if (!it) return; this.close(); try { it.run(); } catch (e) { console.warn('[ux] action failed', e); } },
  render(rescore = true) {
    if (rescore) {
      const q = this.input.value.trim().toLowerCase();
      const ranked = [];
      this.all.forEach(it => {
        // the title is matched loosely (a subsequence); the rest only as a plain substring, so
        // 'penn' finds Pennsylvania and Penn State but not 'Peru PER Nation'
        const rest = `${it.sub} ${it.kind}`.toLowerCase();
        const r = score(q, it.title) || (q && rest.includes(q) ? [1, []] : null);
        if (r) ranked.push({ it, s: r[0] + it.weight * (q ? 1 : 3), hit: score(q, it.title)?.[1] || [] });
      });
      ranked.sort((a, b) => b.s - a.s);
      const lim = q ? 40 : 14;
      this.shown = ranked.slice(0, lim).map(r => ({ ...r.it, hit: r.hit }));
    }
    this.list.innerHTML = this.shown.length ? this.shown.map((it, i) => `
      <div class="v5-pal-item${i === this.sel ? ' sel' : ''}" data-i="${i}" role="option">
        <span class="ic">${esc(it.ic)}</span>
        <span class="t">${mark(it.title, it.hit || [])}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>
        <span class="k">${esc(it.kind)}</span></div>`).join('') : '<div class="v5-pal-empty">Nothing matches. Try a strait, a country or a county.</div>';
    const s = $('.sel', this.list); if (s) s.scrollIntoView({ block: 'nearest' });
  }
};

// ----------------------------------------------------------------------------
// 5B. GLOBE SPIN (the globe itself spins when left alone; this switches it)
// ----------------------------------------------------------------------------
function toggleSpin() {
  if (!ctx.globeActive?.()) {
    $$('.layer-chip:not([data-layer])').find(b => /3D Earth/i.test(b.textContent))?.click();
    const g = ctx.globe?.();
    if (g) { g.setAutoSpin(true); toast('3D Earth · spinning (o to stop)'); }
    return;
  }
  const g = ctx.globe?.();
  if (!g) return;
  toast(g.setAutoSpin(!g.spin.on) ? 'Globe spin on' : 'Globe spin off');
}

// ----------------------------------------------------------------------------
// 6. SHORTCUTS
// ----------------------------------------------------------------------------
let help = null;
function toggleHelp() {
  if (!help) {
    help = document.createElement('div');
    help.className = 'v5-help';
    help.hidden = true;
    const row = (k, t) => `<div><span>${t}</span><span>${k}</span></div>`;
    help.innerHTML = `<h4>Shortcuts</h4>${[
      ['<kbd>Ctrl</kbd> <kbd>K</kbd> · <kbd>/</kbd>', 'Command palette'], ['<kbd>1</kbd>–<kbd>9</kbd>', 'Theatres'],
      ['<kbd>g</kbd> <kbd>i</kbd> <kbd>b</kbd>', 'Gates, flashpoints, blocs'], ['<kbd>c</kbd> <kbd>d</kbd> <kbd>m</kbd>', 'Chemistry, dossier, market'],
      ['<kbd>h</kbd>', 'Hide the panels'], ['<kbd>o</kbd>', 'Spin the 3D globe'], ['<kbd>a</kbd>', 'Monitor mode'], ['<kbd>f</kbd>', 'Fullscreen'], ['<kbd>?</kbd>', 'Legend'], ['<kbd>k</kbd>', 'This list'],
      ...Object.entries(ctx.addonKeys || {}).map(([k, a]) => [`<kbd>${esc(k)}</kbd>`, esc(a.label)])]
      .map(([k, t]) => row(k, t)).join('')}`;
    document.body.appendChild(help);
  }
  help.hidden = !help.hidden;
}

function keys() {
  addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); palette.el && !palette.el.hidden ? palette.close() : palette.open(); return; }
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || modalOpen() || (palette.el && !palette.el.hidden)) return;
    const k = e.key;
    if (k === '/') { e.preventDefault(); palette.open(); return; }
    if (/^[1-9]$/.test(k)) { const p = $$('.theater-pill')[+k - 1]; if (p) { p.click(); toast(p.textContent.trim()); } return; }
    const tabs = { g: ['left', 'wargame'], i: ['left', 'conflicts'], b: ['left', 'blocs'],
                   c: ['right', 'chemistry'], d: ['right', 'dossier'], m: ['right', 'market'] };
    if (tabs[k]) { ctx.switchTab(...tabs[k]); return; }
    if (k === 'h') { document.getElementById('btnToggleHUD')?.click(); return; }
    if (k === 'k') { toggleHelp(); return; }
    if (k === 'o') { toggleSpin(); return; }
    const ak = (ctx.addonKeys || {})[k];
    if (ak) { try { ak.run(); toast(ak.label); } catch (err) { console.warn('[ux] add-on key failed', err); } return; }
    if (k === 'Escape' && help && !help.hidden) help.hidden = true;
  });
}

// ----------------------------------------------------------------------------
// 7. BOOT
// ----------------------------------------------------------------------------
const intro0 = intro();
window.addEventListener('stratcom:ready', e => {
  ctx = e.detail;
  sitrep();
  keys();
  if (intro0) intro0.ready(ctx);
}, { once: true });
