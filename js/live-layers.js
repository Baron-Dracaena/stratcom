// ============================================================================
// LAYER 4E: LIVE FEEDS (OSINT auto-refresh, GDELT events, live AIS)
// ============================================================================
// Polls Basilisk's own backend (launch.py + live_feeds.py); the browser never calls
// GDELT or aisstream directly. Each feed has its own status, shown in the
// LIVE strip in the bottom bar, so a dead feed is visible instead of silently stale.
// Polling pauses while the tab is hidden and catches up when it becomes visible.
// A hosted copy with no server (GitHub Pages) reads the event file that a scheduled job
// publishes instead (.github/workflows/live-events.yml). It has no news wire or ships.
// ============================================================================
import { recentPoints } from './flashpoints.js?v=5.9.4';

export const LIVE_BUILD = 'live-1';

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(globalThis.location?.hostname || 'localhost');
export const EVENTS_FILE = 'https://raw.githubusercontent.com/Baron-Dracaena/stratcom/live-data/events.json';
const EVENTS_MAX_AGE_S = 24 * 3600;
const EVERY = { osint: 10 * 60e3, gdelt: 15 * 60e3, ais: 30e3 };
// CAMEO root categories kept by live_feeds.py (GDELT 2.0 event exports)
const GDELT_STYLE = { 'MASS VIOLENCE': '#C9443D', FIGHT: '#E07A3A', ASSAULT: '#E8955A', COERCION: '#A06DBE', PROTEST: '#D9A33A' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch (_) { return '#'; } };

export function ago(tsSeconds) {
  if (!tsSeconds) return '—';
  const s = Math.max(0, Date.now() / 1000 - tsSeconds);
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

async function getJSON(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let r;
  try { r = await fetch(url, { cache: 'no-store', signal: controller.signal }); }
  finally { clearTimeout(timer); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** The published event file, or no points at all once it is a day old: old events must never look current. */
export function checkEventsFile(d, nowS = Date.now() / 1000) {
  const old = !(d?.fetched_at && nowS - d.fetched_at < EVENTS_MAX_AGE_S);
  return old ? { ...d, status: 'out of date', points: [], error: 'The scheduled event update has not run for a day or more' } : d;
}

// ----------------------------------------------------------------------------
// 1. RENDERERS
// ----------------------------------------------------------------------------
export function renderGdelt(layer, data) {
  layer.clearLayers();
  (data?.points || []).forEach(p => {
    const col = GDELT_STYLE[p.label] || '#E07A3A';
    const arts = (p.articles || []).map(a =>
      `<div style="margin-top:3px;"><a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener noreferrer" style="color:#ECE6D8;font-size:10.5px;">${esc(a.title)}</a></div>`).join('');
    L.circleMarker([p.lat, p.lng], {
      radius: Math.min(9, 2.5 + Math.log2(1 + (p.count || 1))), color: col, weight: 1,
      fillColor: col, fillOpacity: 0.55
    }).bindPopup(`
      <div style="font-family:var(--font-mono);font-size:9.5px;color:${col};">GDELT // ${esc(p.label)} // ${esc(p.count)} event${p.count === 1 ? '' : 's'}, ${esc(p.mentions ?? '—')} mentions, last ${esc(data.timespan || '24h')}</div>
      <div style="font-weight:600;font-size:11.5px;margin:3px 0;">${esc(p.name)}</div>${arts}
      <div style="font-size:9.5px;color:#A9B0C2;margin-top:4px;">Machine-coded from news (CAMEO) and machine-geocoded. Read the source before acting on the location or the category.</div>
    `).addTo(layer);
  });
}

let aisCanvas = null;     // thousands of points: draw on canvas, not SVG
export function renderAis(layer, data) {
  aisCanvas = aisCanvas || L.canvas({ padding: 0.3 });
  layer.clearLayers();
  (data?.vessels || []).forEach(v => {
    const moving = (v.sog ?? 0) >= 1;
    L.circleMarker([v.lat, v.lng], {
      renderer: aisCanvas, radius: moving ? 2.6 : 2, weight: 0, fillColor: moving ? '#ECE6D8' : '#7B849B', fillOpacity: 0.85
    }).bindPopup(`
      <div style="font-family:var(--font-mono);font-size:9.5px;color:#ECE6D8;">LIVE AIS // MMSI ${esc(v.mmsi)}</div>
      <div style="font-weight:600;font-size:11.5px;margin:3px 0;">${esc(v.name || 'Unnamed vessel')}</div>
      <div style="font-size:10.5px;color:#CFCBC0;">${v.sog != null ? `${(+v.sog).toFixed(1)} kn` : '— kn'} · course ${v.cog != null ? `${Math.round(v.cog)}°` : '—'}${v.hdg != null ? ` · heading ${v.hdg}°` : ''}<br/>position ${esc(ago(Date.now() / 1000 - v.age_s))} old</div>
    `).addTo(layer);
  });
}

// ----------------------------------------------------------------------------
// 2. STATUS STRIP
// ----------------------------------------------------------------------------
function chip(label, text, tone, title) {
  const col = { ok: '#4FB07C', warn: '#E59A3A', bad: '#E2645C', off: '#7B849B' }[tone];
  return `<span class="kin-coords" title="${esc(title)}" style="color:${col};margin-right:10px;white-space:nowrap;">● ${label} ${esc(text)}</span>`;
}

export function feedSummary(st, now = Date.now() / 1000) {
  const g = st.gdelt;
  const stale = g?.fetched_at && now - g.fetched_at >= EVENTS_MAX_AGE_S;
  const error = g && (!['ok', 'refreshing'].includes(g.status) || g.error);
  const age = g?.fetched_at ? ` · ${ago(g.fetched_at)} ago` : '';
  const text = !g ? 'Checking…' : stale || g.status === 'out of date' ? 'Expired' :
    error ? 'Update failed' : g.status === 'refreshing' ? 'Refreshing' :
    !g.fetched_at ? 'Unavailable' : !g.points?.length ? 'No reports' :
    now - g.fetched_at > 3 * 3600 ? 'Delayed' : 'Updated';
  const tone = text === 'Updated' || text === 'No reports' ? 'ok' : 'warn';
  const newsWarn = st.newsFailed || !st.osintAt || now - st.osintAt >= 1800;
  const news = st.newsFailed ? 'Update failed' : !st.osintAt ? 'No data' : newsWarn ? 'Delayed' : st.noStories ? 'No reports' : 'Updated';
  return { events: text + age, tone, newsWarn, news: news + (st.osintAt ? ` · ${ago(st.osintAt)} ago` : '') };
}

function renderStrip(el, st) {
  if (!el) return;
  const a = st.ais || {}, g = st.gdelt || {};
  const summary = feedSummary(st);
  const events = chip('EVENTS', summary.events, summary.tone,
    g.error || 'GDELT reports from the past day. Public updates are scheduled twice an hour.');
  if (st.hosted) { el.innerHTML = events; return; }
  const aisTone = a.status === 'live' ? (a.tracked ? 'ok' : 'warn') : a.status === 'no_key' || a.status === 'ended' ? 'off' : a.status === 'reconnecting' || a.status === 'starting' ? 'warn' : 'bad';
  const aisText = a.status === 'live' ? `${(a.tracked || 0).toLocaleString()} ships` : a.status === 'silent' ? 'no ships' : (a.status || '—').replace('_', ' ');
  el.innerHTML =
    chip('NEWS', summary.news, summary.newsWarn ? 'warn' : 'ok', 'Last successful RSS update') +
    events +
    chip('AIS', aisText, aisTone, a.error || (a.status === 'no_key'
      ? 'No aisstream key: set AISSTREAM_API_KEY or put the key in stratcom/aisstream.key, then restart launch.py'
      : 'aisstream.io live positions (terrestrial AIS)'));
}

// ----------------------------------------------------------------------------
// 3. POLLING LOOP
// ----------------------------------------------------------------------------
/**
 * ctx: { map, layers: {gdelt, ais}, syncOsint: async (force) => void, stripEl }
 */
export function initLiveFeeds(ctx) {
  const st = { osintAt: null, gdelt: null, ais: null, hosted: false };
  const last = {};
  let cached = null;
  const updateReports = () => {
    if (cached) {
      const d = checkEventsFile(cached);
      const points = recentPoints(d.points);
      if (points.length !== cached.points.length || points.some((p, i) => p.articles.length !== cached.points[i].articles?.length)) {
        cached = { ...d, points };
        renderGdelt(ctx.layers.gdelt, cached);
      }
    }
    ctx.onReports(cached?.points || [], st);
  };
  const due = k => !last[k] || Date.now() - last[k] >= EVERY[k];

  async function getEvents() {
    if (!st.hosted) {
      try { return await getJSON('/api/gdelt/live'); } catch (e) {
        if (LOOPBACK || !/HTTP 404/.test(String(e))) throw e;
        st.hosted = true;
        ctx.onHosted?.();
      }
    }
    return checkEventsFile(await getJSON(EVENTS_FILE));
  }

  const jobs = {
    osint: async force => {                     // an empty wire is "no data", never a fresh green stamp
      if (st.hosted) return;
      const news = await ctx.syncOsint(force);
      st.osintAt = news?.at || st.osintAt;
      st.noStories = news?.empty;
      st.newsFailed = !news?.at;
    },
    gdelt: async () => {
      const d = await getEvents();
      if (!Array.isArray(d?.points)) throw new Error('Invalid event response');
      st.gdelt = d;
      cached = { ...d, points: recentPoints(checkEventsFile(d).points) };
      renderGdelt(ctx.layers.gdelt, cached);
      if (d.status === 'refreshing') last.gdelt = Date.now() - EVERY.gdelt + 20e3;   // re-check in 20 s
    },
    ais: async () => {
      if (st.hosted) return;
      if (!ctx.map.hasLayer(ctx.layers.ais)) {                      // layer hidden: status only
        st.ais = await getJSON('/api/ais/live?limit=1');
        ctx.layers.ais.clearLayers();
        return;
      }
      const b = ctx.map.getBounds();
      const q = `s=${b.getSouth().toFixed(2)}&w=${b.getWest().toFixed(2)}&n=${b.getNorth().toFixed(2)}&e=${b.getEast().toFixed(2)}&limit=3000`;
      const d = await getJSON(`/api/ais/live?${Math.abs(b.getEast() - b.getWest()) >= 360 ? 'limit=3000' : q}`);
      st.ais = d;
      if (d.status === 'live' && d.tracked > 0) renderAis(ctx.layers.ais, d);
      else ctx.layers.ais.clearLayers();
    },
  };

  const running = new Set();
  async function tick(force = false) {
    if (document.hidden && !force) return;
    for (const [k, fn] of Object.entries(jobs)) {
      if (!force && !due(k)) continue;
      if (running.has(k)) continue;
      running.add(k);
      last[k] = Date.now();
      try { await fn(force); } catch (e) {
        const msg = String(e);
        if (k === 'ais') ctx.layers.ais.clearLayers();
        if (k === 'osint') st.newsFailed = true;
        st[k] = { ...(st[k] || {}), status: /HTTP 404/.test(msg) ? 'old server' : 'error',
                  error: /HTTP 404/.test(msg)
                    ? 'This Basilisk server predates the live feeds (route missing). Close every running launch.py window and start it again.'
                    : msg };
      } finally {
        running.delete(k);
        if (k === 'gdelt' || (k === 'osint' && !st.hosted)) updateReports();
        if (k === 'ais' && !st.hosted) ctx.onAis(st.ais);
        renderStrip(ctx.stripEl, st);
      }
    }
  }

  setInterval(() => tick(), 5e3);
  setInterval(() => renderStrip(ctx.stripEl, st), 15e3);     // keep the "x min ago" ages honest
  ctx.map.on('moveend', () => { if (ctx.map.hasLayer(ctx.layers.ais)) { last.ais = 0; } });
  setInterval(() => { if (!document.hidden) updateReports(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateReports(); tick(); } });
  tick();
  return { refresh: () => tick(true), state: st };
}
