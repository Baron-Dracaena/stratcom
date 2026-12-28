// ============================================================================
// LAYER 7: v5.1 FLOW LAYER (7 Dec 2026)
// ============================================================================
// Makes Basilisk move like an app on every input: mouse wheel, trackpad, thumb, keyboard,
// and the Back button. Like ux.js it computes nothing: it moves scroll positions, closes
// what is open, and clicks the same buttons the HUD has.
//
//   1  wheel -> sideways      a vertical wheel scrolls any sideways-only strip (theatres,
//                             layers, tabs, speed bar); click-and-drag scrolls them too
//   2  scroll cues            fades at the edges of every scroller that has more to show
//   3  dismiss stack          Esc, the Back button (phone or mouse) and a tap outside close
//                             the top-most thing that is open, one layer at a time
//   4  phone info card        map popups open as a bottom card you can scroll and swipe away
//   5  sheet gestures         pull the panel down from its top to close it, up to expand it
//   6  monitor mode           `a`: panels away, a slow tour of the theatres, the clock and the
//                             gate states large; keeps the screen awake. Any input leaves.
//   7  fullscreen             `f`
// ============================================================================
export const FLOW_BUILD = 'flow-1';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const COARSE = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
const typing = e => {
  const t = e.target;
  return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};
let ctx = null;

// ----------------------------------------------------------------------------
// 1. WHEEL -> SIDEWAYS, AND DRAG-TO-SCROLL ON STRIPS
// ----------------------------------------------------------------------------
// A strip is anything that scrolls sideways but not up and down. The wheel glides it
// (eased, so a notched wheel doesn't stutter); a trackpad's own sideways swipe is left alone.
const sideways = el => {
  if (!(el instanceof Element)) return false;
  const cs = getComputedStyle(el);
  return /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 &&
         !(/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1);
};
const glide = new WeakMap();
function glideBy(el, dx) {
  let g = glide.get(el);
  const max = el.scrollWidth - el.clientWidth;
  if (!g) { g = { target: el.scrollLeft, raf: 0 }; glide.set(el, g); }
  if (!g.raf) g.target = el.scrollLeft;
  g.target = Math.max(0, Math.min(max, g.target + dx));
  if (REDUCED) { el.scrollLeft = g.target; return; }
  if (g.raf) return;
  const step = () => {
    const d = g.target - el.scrollLeft;
    if (Math.abs(d) < 0.5) { el.scrollLeft = g.target; g.raf = 0; return; }
    el.scrollLeft += d * 0.22;
    g.raf = requestAnimationFrame(step);
  };
  g.raf = requestAnimationFrame(step);
}
function wheelSideways() {
  addEventListener('wheel', e => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;   // pinch-zoom or a real sideways swipe
    let el = e.target instanceof Element ? e.target : null;
    if (!el || el.closest('#map, #globe3d')) return;                      // the map owns its wheel
    while (el && el !== document.body) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) return;  // a real vertical scroller wins
      if (sideways(el)) {
        const max = el.scrollWidth - el.clientWidth;
        const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * el.clientWidth : e.deltaY;
        if ((dy < 0 && el.scrollLeft <= 0) || (dy > 0 && el.scrollLeft >= max - 1)) return;   // at the end: let it pass on
        e.preventDefault();
        glideBy(el, dy * 1.2);
        return;
      }
      el = el.parentElement;
    }
  }, { passive: false, capture: true });
}
function dragStrips() {
  let drag = null;
  addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    let el = e.target instanceof Element ? e.target : null;
    if (!el || el.closest('#map, #globe3d')) return;
    while (el && el !== document.body && !sideways(el)) el = el.parentElement;
    if (!el || el === document.body || e.target.closest('input, select, textarea')) return;
    drag = { el, x: e.clientX, left: el.scrollLeft, moved: false };
  }, true);
  addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    drag.moved = true;
    drag.el.classList.add('flow-dragging');
    drag.el.scrollLeft = drag.left - dx;
  }, true);
  addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag; drag = null;
    d.el.classList.remove('flow-dragging');
    if (d.moved) {                         // a drag is not a click on the pill under the cursor
      const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
      addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', eat, true), 60);
    }
  }, true);
}

// ----------------------------------------------------------------------------
// 2. SCROLL CUES: fade the edge that has more to show
// ----------------------------------------------------------------------------
const CUE_SELECTORS = ['.theater-strip', '.header-controls', '.kinematic-bar', '.blade-body', '.sheet-content',
  '.legend-body', '.search-results', '.v5-pal-list', '.flow-card-body', '.leaflet-popup-content', '.preset-bar'];
function cue(el) {
  const v = el.scrollHeight > el.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(el).overflowY);
  const h = el.scrollWidth > el.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(el).overflowX);
  el.classList.toggle('flow-more-up', v && el.scrollTop > 2);
  el.classList.toggle('flow-more-down', v && el.scrollTop < el.scrollHeight - el.clientHeight - 2);
  el.classList.toggle('flow-more-left', h && el.scrollLeft > 2);
  el.classList.toggle('flow-more-right', h && el.scrollLeft < el.scrollWidth - el.clientWidth - 2);
}
const cued = new WeakSet();
const ro = new ResizeObserver(entries => entries.forEach(en => cue(en.target)));
function scanCues() {
  CUE_SELECTORS.forEach(sel => $$(sel).forEach(el => {
    if (cued.has(el)) { cue(el); return; }
    cued.add(el);
    el.classList.add('flow-cue');
    el.addEventListener('scroll', () => cue(el), { passive: true });
    ro.observe(el);
    cue(el);
  }));
}

// ----------------------------------------------------------------------------
// 3. DISMISS STACK: Esc, Back and tap-outside close the top-most open thing
// ----------------------------------------------------------------------------
// Ordered top-most first. Each entry: is it open, and how to close it.
const LAYERS = [
  { name: 'monitor', open: () => document.body.classList.contains('flow-monitor'), close: () => monitor.stop() },
  { name: 'palette', open: () => { const p = $('.v5-palette-back'); return !!p && !p.hidden; }, close: () => { $('.v5-palette-back').hidden = true; } },
  { name: 'legend', open: () => !$('#legendBackdrop').hidden, close: () => $('#btnCloseLegend').click() },
  { name: 'feed', open: () => !$('#feedModalBackdrop').hidden, close: () => $('#btnCloseFeedModal').click() },
  { name: 'help', open: () => { const h = $('.v5-help'); return !!h && !h.hidden; }, close: () => { $('.v5-help').hidden = true; } },
  { name: 'card', open: () => card.isOpen(), close: () => card.close() },
  { name: 'popup', open: () => !!$('.leaflet-popup'), close: () => ctx && ctx.map && ctx.map.closePopup() },
  { name: 'search', open: () => { const r = $('#dossierResults'); return !!r && !r.hidden; }, close: () => { $('#dossierResults').hidden = true; } },
  { name: 'menu', open: () => /menu-(theatre|layers|sim)/.test(document.body.className), close: () => ctx && ctx.closeMenus && ctx.closeMenus() },
  { name: 'sheet-full', open: () => $('#mobileSheet')?.dataset.snap === 'full', close: () => ctx && ctx.setSnap('split') },
  { name: 'sheet', open: () => $('#mobileSheet')?.dataset.snap === 'split', close: () => ctx && ctx.setSnap('collapsed') }
];
const openLayers = () => LAYERS.filter(l => { try { return l.open(); } catch (_) { return false; } });
function dismissTop() {
  const top = openLayers()[0];
  if (!top) return false;
  top.close();
  return true;
}

// Back button: each thing that opens pushes one history entry, so Back closes it instead of
// leaving the page. Closing it any other way quietly pops the entry again.
let depth = 0, ignorePop = 0;
function syncHistory() {
  const n = openLayers().filter(l => l.name !== 'popup' && l.name !== 'search').length;
  while (depth < n) { history.pushState({ flow: depth + 1 }, ''); depth++; }
  if (depth > n) {                       // closed by a button or a tap: drop our spare entries
    const extra = depth - n; depth = n; ignorePop++;
    history.go(-extra);                  // one popstate, however many steps
  }
}
let syncQueued = false;
const queueSync = () => { if (syncQueued) return; syncQueued = true; setTimeout(() => { syncQueued = false; syncHistory(); scanCues(); helpKeys(); }, 120); };
function dismissals() {
  addEventListener('popstate', () => {
    if (ignorePop > 0) { ignorePop--; return; }
    depth = Math.max(0, depth - 1);
    dismissTop();
  });
  // Esc anywhere, even inside a field (the field's own Esc handlers run first, in the target phase)
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (dismissTop()) e.preventDefault();
  });
  // click on a modal's dim backdrop closes it (the legend already did; the feed uploader didn't)
  $$('.stratcom-modal-backdrop').forEach(b => b.addEventListener('click', e => {
    if (e.target === b) b.querySelector('[id^="btnClose"]')?.click();
  }));
  // anything that opens or closes: keep history in step
  ['click', 'keyup', 'pointerup', 'change'].forEach(t => addEventListener(t, queueSync, true));
  new MutationObserver(queueSync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  ['#mobileSheet', '#legendBackdrop', '#feedModalBackdrop'].forEach(sel => {
    const n = $(sel); if (n) new MutationObserver(queueSync).observe(n, { attributes: true, attributeFilter: ['hidden', 'data-snap'] });
  });
  if (ctx && ctx.map) { ctx.map.on('popupopen popupclose', queueSync); }
}

// ----------------------------------------------------------------------------
// 4. PHONE INFO CARD: popups become a bottom card (thumb reach, scrolls, swipes away)
// ----------------------------------------------------------------------------
const card = {
  el: null, body: null, open_: false,
  build() {
    const el = document.createElement('section');
    el.className = 'flow-card';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Details');
    el.innerHTML = `<div class="flow-card-grab"><i></i><button type="button" class="flow-card-x" aria-label="Close">✕</button></div>
      <div class="flow-card-body"></div>`;
    document.body.appendChild(el);
    this.el = el; this.body = $('.flow-card-body', el);
    $('.flow-card-x', el).addEventListener('click', () => this.close());
    swipeToClose(el, $('.flow-card-grab', el), this.body, () => this.close());
  },
  show(nodes) {
    if (!this.el) this.build();
    this.body.replaceChildren(...nodes);
    this.body.scrollTop = 0;
    this.el.style.transform = '';
    this.el.classList.add('on');
    this.open_ = true;
    scanCues();
    queueSync();
  },
  close() {
    if (!this.el || !this.open_) return;
    this.open_ = false;
    this.el.classList.remove('on');
    this.el.style.transform = '';
    queueSync();
  },
  isOpen() { return this.open_; }
};
function phoneCard() {
  if (!ctx.phone || !ctx.map) return;
  document.body.classList.add('flow-phone-cards');
  ctx.map.on('popupopen', e => {
    const content = e.popup.getElement()?.querySelector('.leaflet-popup-content');
    if (!content) return;
    const nodes = [...content.childNodes];
    card.show(nodes);
    setTimeout(() => ctx.map.closePopup(e.popup), 0);
  });
  ctx.map.on('click', () => card.close());
}

/** Two fingers, or a magnified page: the browser's gesture, never a panel drag. */
const browserGesture = e => (e.touches && e.touches.length > 1) || document.body.classList.contains('page-zoomed');

/** Drag `handle` (or `scroller` when it is at its top) downwards to slide `el` away. */
function swipeToClose(el, handle, scroller, onClose) {
  let y0 = null, dy = 0, t0 = 0, armed = false;
  const start = e => {
    const t = e.touches ? e.touches[0] : e;
    y0 = t.clientY; dy = 0; t0 = performance.now();
    armed = e.currentTarget === handle || (scroller && scroller.scrollTop <= 0);
  };
  const move = e => {
    if (browserGesture(e)) { armed = false; el.style.transform = ''; return; }
    if (y0 == null || !armed) return;
    const t = e.touches ? e.touches[0] : e;
    dy = t.clientY - y0;
    if (dy <= 0) { if (e.currentTarget !== handle) { armed = false; el.style.transform = ''; } return; }
    if (e.cancelable) e.preventDefault();
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
  };
  const end = () => {
    if (y0 == null) return;
    el.style.transition = '';
    const fast = dy / Math.max(1, performance.now() - t0) > 0.5;
    if (armed && (dy > 90 || (fast && dy > 30))) onClose(); else el.style.transform = '';
    y0 = null; armed = false;
  };
  [handle, scroller].forEach(n => {
    if (!n) return;
    n.addEventListener('touchstart', start, { passive: true });
    n.addEventListener('touchmove', move, { passive: false });
    n.addEventListener('touchend', end);
    n.addEventListener('touchcancel', end);
  });
}

// ----------------------------------------------------------------------------
// 5. SHEET GESTURES: the panel's content can drag the panel too
// ----------------------------------------------------------------------------
// At the top of the content, pulling down shrinks the panel (full -> split -> closed). In
// split view, pushing up grows it to full first and only then scrolls, like a maps app.
function sheetGestures() {
  const sheet = $('#mobileSheet'), content = $('#mobileSheetContent');
  if (!sheet || !content || !ctx.phone) return;
  let y0 = null, h0 = 0, dy = 0, t0 = 0, mode = null;
  content.addEventListener('touchstart', e => {
    y0 = e.touches[0].clientY; dy = 0; t0 = performance.now(); mode = null;
    h0 = sheet.getBoundingClientRect().height;
  }, { passive: true });
  content.addEventListener('touchmove', e => {
    if (browserGesture(e)) { if (mode !== 'drag') y0 = null; return; }
    if (y0 == null) return;
    dy = e.touches[0].clientY - y0;
    if (!mode) {
      if (Math.abs(dy) < 8) return;
      const snap = sheet.dataset.snap;
      if (dy > 0 && content.scrollTop <= 0) mode = 'drag';
      else if (dy < 0 && snap === 'split') mode = 'drag';
      else mode = 'scroll';
    }
    if (mode !== 'drag') return;
    if (e.cancelable) e.preventDefault();
    const hudB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hud-bottom')) || 0;
    const maxH = document.getElementById('mobileDock').getBoundingClientRect().top - hudB;
    sheet.style.transition = 'none';
    sheet.style.height = `${Math.min(maxH, Math.max(0, h0 - dy))}px`;
  }, { passive: false });
  const end = () => {
    if (y0 == null) return;
    const wasDrag = mode === 'drag';
    y0 = null; mode = null;
    if (!wasDrag) return;
    sheet.style.transition = '';
    const v = dy / Math.max(1, performance.now() - t0);
    const order = ['collapsed', 'split', 'full'];
    const cur = order.indexOf(sheet.dataset.snap);
    let idx = cur;
    if (dy > 70 || v > 0.5) idx = Math.max(0, cur - 1);
    else if (dy < -60 || v < -0.5) idx = Math.min(2, cur + 1);
    ctx.setSnap(order[idx]);
  };
  content.addEventListener('touchend', end);
  content.addEventListener('touchcancel', end);
}

// ----------------------------------------------------------------------------
// 6. MONITOR MODE: Basilisk as a wall display or a second-screen background
// ----------------------------------------------------------------------------
const monitor = {
  el: null, timer: 0, clock: 0, lock: null, i: 0, hadHud: false,
  build() {
    const el = document.createElement('div');
    el.className = 'flow-monitor-hud';
    el.innerHTML = `<div class="fm-time"></div><div class="fm-date"></div><div class="fm-theatre"></div>
      <div class="fm-source"></div><div class="fm-gates"></div><div class="fm-hint">Monitor mode · any key or click to return</div>`;
    document.body.appendChild(el);
    this.el = el;
  },
  async start() {
    if (document.body.classList.contains('flow-monitor')) return;
    if (!this.el) this.build();
    LAYERS.slice(1).forEach(l => { try { if (l.open()) l.close(); } catch (_) {} });
    this.hadHud = document.body.classList.contains('hud-hidden');
    document.body.classList.add('flow-monitor', 'hud-hidden');
    this.tick(); this.clock = setInterval(() => this.tick(), 1000);
    this.i = Math.max(0, $$('.theater-pill').findIndex(p => p.classList.contains('active')));
    ctx.globe?.()?.setMonitor?.(true);              // on the 3D globe: keep it turning between stops
    this.tour(); this.timer = setInterval(() => this.tour(), REDUCED ? 60000 : 24000);
    try { this.lock = await navigator.wakeLock?.request('screen'); } catch (_) { this.lock = null; }
    setTimeout(() => addEventListener('pointerdown', this.onInput, { capture: true, once: true }), 400);
    queueSync();
  },
  onInput: e => { e.preventDefault(); e.stopPropagation(); monitor.stop(); },
  stop() {
    if (!document.body.classList.contains('flow-monitor')) return;
    document.body.classList.remove('flow-monitor');
    if (!this.hadHud) document.body.classList.remove('hud-hidden');
    clearInterval(this.timer); clearInterval(this.clock);
    ctx.globe?.()?.setMonitor?.(false);
    removeEventListener('pointerdown', this.onInput, true);
    try { this.lock?.release(); } catch (_) {}
    this.lock = null;
    queueSync();
  },
  tour() {
    const pills = $$('.theater-pill');
    if (!pills.length || !ctx) return;
    const p = pills[this.i % pills.length]; this.i++;
    const lat = +p.dataset.lat, lng = +p.dataset.lng, z = +p.dataset.z;
    $('.fm-theatre', this.el).textContent = p.textContent.trim();
    const globe = $('#globe3d');
    if (ctx.map && !REDUCED && (!globe || globe.hidden)) ctx.map.flyTo([lat, lng], z, { duration: 6, easeLinearity: 0.15 });
    else ctx.flyTo(lat, lng, z);
  },
  tick() {
    const d = new Date();
    $('.fm-time', this.el).textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('.fm-date', this.el).textContent = `${d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })} · ${d.toISOString().slice(11, 16)}Z`;
    const st = { open: 0, contested: 0, blockaded: 0 };
    (ctx?.chokepoints || []).forEach(g => { st[g.state] = (st[g.state] || 0) + 1; });
    $('.fm-source', this.el).textContent = ctx.gateSource();
    $('.fm-gates', this.el).innerHTML = `<span class="o">${st.open} open</span><span class="c">${st.contested} contested</span><span class="b">${st.blockaded} blockaded</span>`;
  }
};
// the wake lock is dropped when the tab hides; take it again when it comes back
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && document.body.classList.contains('flow-monitor') && !monitor.lock) {
    try { monitor.lock = await navigator.wakeLock?.request('screen'); } catch (_) {}
  }
});

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

// ----------------------------------------------------------------------------
// 7. KEYS AND HEADER BUTTONS
// ----------------------------------------------------------------------------
function keys() {
  // monitor mode: the first key only wakes the console (capture, so no shortcut fires with it)
  addEventListener('keydown', e => {
    if (!document.body.classList.contains('flow-monitor')) return;
    e.preventDefault(); e.stopImmediatePropagation(); monitor.stop();
  }, true);
  addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (openLayers().some(l => ['palette', 'legend', 'feed'].includes(l.name))) return;
    if (e.key === 'a') { e.preventDefault(); monitor.start(); }
    else if (e.key === 'f') { e.preventDefault(); toggleFullscreen(); }
  });
}
function headerButtons() {
  const host = $('.header-controls');
  if (host) {
    const b = document.createElement('button');
    b.className = 'layer-chip flow-monitor-btn';
    b.type = 'button';
    b.title = 'Monitor mode: a slow tour of the theatres with the clock and gate states, screen kept awake (press a)';
    b.textContent = 'Monitor';
    b.addEventListener('click', () => monitor.start());
    host.appendChild(b);
  }
  // on a touchscreen the "Ctrl K" hint becomes a search button
  const hint = $('.v5-kbd-hint');
  if (hint && COARSE) { hint.textContent = 'Search'; hint.classList.add('flow-search-btn'); }
}
/** Add the flow keys to ux.js's shortcut card (built the first time it opens). */
function helpKeys() {
  const h = $('.v5-help');
  if (!h || h.querySelector('.flow-keys')) return;
  const d = document.createElement('div');
  d.className = 'flow-keys';
  d.innerHTML = '<span><kbd>a</kbd> monitor · <kbd>f</kbd> fullscreen</span><span><kbd>Esc</kbd> / Back close</span>';
  h.appendChild(d);
}

// ----------------------------------------------------------------------------
// 8. COLLAPSIBLE BLADES (desktop): give the map back without hiding everything
// ----------------------------------------------------------------------------
// Each blade gets a handle on its inner edge. Collapsed, it slides away and leaves the handle
// as a slim tab. A blade opens itself again when something switches its tab (a nation click
// opens the dossier, a palette command opens a panel). Choices are remembered; on screens
// narrower than 1280 px the right blade starts collapsed so the map keeps the middle.
function blades() {
  if (ctx.phone) return;
  const KEY = 'stratcom.flow.blades';
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) {}
  const prefs = saved || { left: false, right: innerWidth < 1280 };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (_) {} };
  [['left', '#bladeLeft'], ['right', '#bladeRight']].forEach(([side, sel]) => {
    const blade = $(sel); if (!blade) return;
    const h = document.createElement('button');
    h.type = 'button';
    h.className = `flow-blade-handle ${side}`;
    const label = () => {
      const t = blade.querySelector('.blade-tab.active');
      const name = t ? t.textContent.trim() : 'panel';
      h.title = blade.classList.contains('flow-collapsed') ? `Show ${name} ([ / ])` : `Hide this panel ([ / ])`;
      h.innerHTML = `<span class="chev">${(side === 'left') === blade.classList.contains('flow-collapsed') ? '›' : '‹'}</span>` +
                    `<span class="lbl">${blade.classList.contains('flow-collapsed') ? name.replace(/[<>&]/g, '') : ''}</span>`;
    };
    const set = (collapsed, remember = true) => {
      blade.classList.toggle('flow-collapsed', collapsed);
      label();
      if (remember) { prefs[side] = collapsed; save(); }
      setTimeout(() => ctx.map && ctx.map.invalidateSize({ pan: false }), 320);
    };
    h.addEventListener('click', () => set(!blade.classList.contains('flow-collapsed')));
    blade.appendChild(h);
    blade._flowSet = set;
    set(!!prefs[side], false);
    // a tab switch from anywhere opens the blade again
    // (only the tab buttons are watched: gate cards re-render constantly and must not open it)
    const mo = new MutationObserver(recs => {
      if (!recs.some(r => r.target.classList.contains('active'))) return;
      if (blade.classList.contains('flow-collapsed')) set(false); else label();
    });
    blade.querySelectorAll('.blade-tab').forEach(t => mo.observe(t, { attributes: true, attributeFilter: ['class'] }));
  });
  addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const b = e.key === '[' ? $('#bladeLeft') : e.key === ']' ? $('#bladeRight') : null;
    if (b && b._flowSet) { e.preventDefault(); b._flowSet(!b.classList.contains('flow-collapsed')); }
  });
}

// ----------------------------------------------------------------------------
// 9. BOOT
// ----------------------------------------------------------------------------
wheelSideways();
dragStrips();
window.addEventListener('stratcom:ready', e => {
  ctx = e.detail;
  dismissals();
  phoneCard();
  sheetGestures();
  keys();
  headerButtons();
  blades();
  scanCues();
  setInterval(scanCues, 2500);       // panels re-render their contents; pick up new scrollers
  if (new URLSearchParams(location.search).has('monitor')) monitor.start();   // ?monitor for a wall display
}, { once: true });
