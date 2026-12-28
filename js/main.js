import { parsePoints, coordinate } from './import-points.js?v=5.9.4';
import { StratcomGlobe3D } from './globe-3d.js?v=5.7.1';
// ============================================================================
// LAYER 4B: MAIN APPLICATION CONTROLLER, KEYLESS BASEMAPS, 3D GLOBE & KINEMATICS (v4.4)
// ============================================================================

import {
  CHOKEPOINTS, GRAPH_NODES, NATIONS, REGIONS, SITES, CONFLICTS, BLOCS, BLOC_GROUPS, PRESET_PAIRS, GRAPH_EDGES,
  VESSEL_MANIFEST, SEVERITY_LABELS, DATA_VINTAGE
} from '../data/intel-store.js';
import { splitAntimeridian, bearingDeg, computeShortestRoute, haversineNM, edgeGeometry, registerSovereignSiteInMesh } from './math-geodesic.js';
import { evaluateCorridorChemistry } from './chemistry-engine.js';
import { fetchWorldBankTelemetry, buildSparklineSVG } from './api-worldbank.js?v=5.9.5';
import {
  fetchLiveOsintEvents, fetchPersistedGates, persistGateState, resetPersistedGates,
  fetchSovereignSites, saveSovereignSite, subscribeCustomRssFeed
} from './api-osint.js?v=5.9.4';
import { loadNationMacro, fmt } from './nation-macro.js?v=5.9.5';
import { initLiveFeeds, ago, feedSummary } from './live-layers.js?v=5.9.4';
import { buildFlashpoints } from './flashpoints.js?v=5.9.4';
import { liveGate, incidentHeadlines } from './live-gates.js?v=5.9.3';
import { tierMark, weakest, macroTier } from './tiers.js?v=4.6.6';
import { evaluateMarketImpact } from './market-engine.js?v=4.7.2';
import { renderMarketPanel } from './market-panel.js?v=5.9.4';
import { MARKET_EXPOSURE } from '../data/market-exposure.js?v=4.7.2';
import { evaluateRungs, corridorFocus, mergeWatchlist } from './market-rungs.js?v=4.7.2';
import { renderRungPanel, viewToggleHtml, MAX_PINS } from './market-rungs-panel.js?v=5.9.4';

import * as M_STORE from '../data/intel-store.js';
import * as M_GEO from './math-geodesic.js';
import * as M_CHEM from './chemistry-engine.js';
import * as M_WB from './api-worldbank.js?v=5.9.5';
import * as M_OSINT from './api-osint.js?v=5.9.4';
import * as M_MACRO from './nation-macro.js?v=5.9.5';

const APP_BUILD = '4.3.0';
let macroStatus = { loaded: false, generated: null, covered: 0 };

const LABELS_BY_ZOOM = { 2: 12, 3: 22 };
/* Phone layout (same breakpoint as the CSS dock/sheet). Decided once at load. */
const PHONE = window.matchMedia('(max-width: 1023px)').matches;
const SIM_HOURS_PER_SEC = 3;
// Real-world gate states as curated in intel-store.js, captured once at module
// load, before saved war-game states are applied, so Reset can always return here.
const LIVE_GATE_BASELINE = Object.fromEntries(CHOKEPOINTS.map(c => [c.id, c.state]));
const TOOLTIP_REFRESH_MS = 250;

const state = {
  originId: 'CHN',
  destId: 'NLD',
  dossierId: 'USA',
  activeBloc: null,
  simSpeed: 1,
  vesselKts: 18,
  basemapMode: 'dark', // 'dark' | 'sat'
  globe3dActive: false,
  osintEvents: [],
  uploads: [],
  feedStatus: {},
  gdeltPoints: [],
  traffic: [],               // ship counts per gate, from an add-on (addonHost.setTraffic)
  hosted: false,             // true when this copy has no server (js/live-layers.js finds out)
  gateMode: 'live',          // 'live': gates follow the data; 'scenario': the user's own board, never overwritten
  layers: {
    graticule: L.layerGroup(),
    corridors: L.layerGroup(),
    conflicts: L.layerGroup(),
    vessels: L.layerGroup(),
    chokepoints: L.layerGroup(),
    activeRoute: L.layerGroup(),
    nations: L.layerGroup(),
    gdelt: L.layerGroup(),
    ais: L.layerGroup()
  },
  autonomousVessels: []
};

let map;
let tileLayers = {};
let globe3d = null;
let globe3dMarkers = [];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '#';
  } catch (_) {
    return '#';
  }
}
const signed = (n, unit = '') => `${n > 0 ? '+' : ''}${n.toLocaleString()}${unit}`;

function checkModuleBuilds() {
  const builds = {
    'intel-store.js': M_STORE.MODULE_BUILD,
    'math-geodesic.js': M_GEO.MODULE_BUILD,
    'chemistry-engine.js': M_CHEM.MODULE_BUILD,
    'api-worldbank.js': M_WB.MODULE_BUILD,
    'api-osint.js': M_OSINT.MODULE_BUILD,
    'nation-macro.js': M_MACRO.MODULE_BUILD
  };
  const stale = Object.entries(builds).filter(([, b]) => b !== APP_BUILD).map(([f]) => f);
  const tag = document.getElementById('brandVer');
  if (stale.length) {
    console.warn(`[BASILISK] Stale cached modules (expected build ${APP_BUILD}):`, stale);
    if (tag) {
      tag.textContent = 'Stale cache: hard-refresh (Ctrl+Shift+R)';
      tag.style.color = '#E2645C';
      tag.title = `Old cached files: ${stale.join(', ')}`;
    }
  } else if (tag) {
    tag.textContent = 'Geo-OSINT v5.9';
  }
}

function flagImg(iso2) {
  return `<img class="flag-ico" src="https://flagcdn.com/w20/${iso2}.png" alt="${iso2}" />`;
}

// ----------------------------------------------------------------------------
// 1. INITIALIZE FULL-BLEED MAP WITH KEYLESS BASEMAPS & ZOOM-19 SATELLITE
// ----------------------------------------------------------------------------
function initMap() {
  /* v5.1 flow: every popup scrolls inside itself instead of running off-screen, and
     auto-pans clear of the header and blades so it never opens hidden under a panel */
  const hudTop = PHONE ? 120 : 140, side = PHONE ? 12 : (window.innerWidth >= 1024 ? 400 : 20);
  L.Popup.mergeOptions({
    maxWidth: PHONE ? 300 : 340,
    maxHeight: Math.max(180, Math.round(window.innerHeight * (PHONE ? 0.42 : 0.5))),
    autoPanPaddingTopLeft: L.point(side, hudTop),
    autoPanPaddingBottomRight: L.point(side, PHONE ? 140 : 90),
    keepInView: false,
    autoPan: !PHONE            /* phones show popups as a bottom card (js/flow.js): never yank the map */
  });
  map = L.map('map', {
    center: [22, 25],
    zoom: window.innerWidth < 768 ? 2 : 3,
    minZoom: 2,
    maxZoom: 19, // Raised from 8 to 19 so satellite & street views zoom down to property roofs
    zoomControl: false,
    worldCopyJump: true,
    /* phones: draw every lane/node/circle into ONE canvas (SVG with ~700 paths
       is what made pan and pinch feel heavy), finer pinch steps, no bounce */
    preferCanvas: PHONE,
    /* v5.1 flow: half-level steps on desktop too, so one wheel notch or a trackpad
       swipe glides instead of jumping a whole zoom level; inertia keeps a fling going */
    zoomSnap: PHONE ? 0.25 : 0.5,
    zoomDelta: PHONE ? 0.5 : 0.5,
    wheelPxPerZoomLevel: 110,
    wheelDebounceTime: 20,
    inertia: true,
    inertiaDeceleration: 2600,
    easeLinearity: 0.2,
    bounceAtZoomLimits: false,
    attributionControl: true
  });
  map.attributionControl.setPrefix(false);

  /* phones: tiles that are already dark (Esri Dark Gray Canvas, keyless, same
     host as the SAT MAP imagery), so the GPU doesn't run a 5-stage CSS filter
     over every tile on every frame of a pinch. Desktop keeps the filtered OSM
     look. If Esri tiles fail, the phone falls back to filtered OSM (below). */
  tileLayers.dark = PHONE ? L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    maxNativeZoom: 16,
    attribution: 'Basemap &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
  }) : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    className: 'tactical-osm-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  });

  // Hybrid Satellite + Boundaries/Transportation overlay for Google-Earth fidelity
  if (PHONE) {
    let ok = 0, bad = 0;
    tileLayers.dark.on('tileload', () => { ok++; });
    tileLayers.dark.on('tileerror', () => {
      if (++bad < 6 || ok > 0 || !map.hasLayer(tileLayers.dark)) return;
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, className: 'tactical-osm-tiles',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
      });
      map.removeLayer(tileLayers.dark); tileLayers.dark = osm; osm.addTo(map); osm.bringToBack();
      console.warn('BASILISK: dark basemap unavailable, using filtered OSM');
    });
  }

  const satImagery = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    className: 'tactical-sat-tiles',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics'
  });
  const satLabels = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    opacity: 0.75
  });
  tileLayers.sat = L.layerGroup([satImagery, satLabels]);

  tileLayers.dark.addTo(map);
  Object.values(state.layers).forEach(lg => lg.addTo(map));

  renderTacticalGraticule();

  const updateZoomLOD = () => {
    document.getElementById('map').classList.toggle('zoom-low', map.getZoom() <= 3);
    renderTacticalGraticule();
    renderChokepointMarkers();   /* gates first: nation pills then avoid their labels */
    if (Object.keys(GRAPH_NODES).length && state.layers.nations) renderNationNodes();
  };
  map.on('zoomend', updateZoomLOD);
  updateZoomLOD();

  // Live geodesic cursor readout in bottom kinematic bar
  map.on('mousemove', e => {
    const { lat, lng } = e.latlng;
    const normLng = ((((lng + 180) % 360) + 360) % 360) - 180;
    const latS = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
    const lngS = `${Math.abs(normLng).toFixed(2)}°${normLng >= 0 ? 'E' : 'W'}`;
    const el = document.getElementById('cursorCoords');
    if (el) el.textContent = `${latS}, ${lngS}`;
  });

  window.addEventListener('resize', () => map.invalidateSize());
}

// ----------------------------------------------------------------------------
// 1B. MULTI-LOD GEODESIC GRATICULE (LATITUDE / LONGITUDE + EQUATOR / TROPICS)
// ----------------------------------------------------------------------------
function renderTacticalGraticule() {
  state.layers.graticule.clearLayers();
  if (!map) return;
  const z = map.getZoom();
  const step = z >= 8 ? 1 : z >= 6 ? 5 : z >= 4 ? 15 : 30;

  const minorStyle = { color: 'rgba(236, 230, 216, 0.05)', weight: 0.75, interactive: false };
  const majorStyle = { color: 'rgba(236, 230, 216, 0.10)', weight: 1, interactive: false };
  const primeStyle = { color: 'rgba(217, 176, 100, 0.30)', weight: 1, dashArray: '5 5', interactive: false };
  const tropicStyle = { color: 'rgba(236, 230, 216, 0.09)', weight: 0.9, dashArray: '3 6', interactive: false };

  // Parallels (Latitude)
  for (let lat = -80; lat <= 80; lat += step) {
    const isEq = lat === 0;
    const isMaj = lat % 30 === 0;
    const style = isEq ? primeStyle : isMaj ? majorStyle : minorStyle;
    L.polyline([[lat, -360], [lat, 360]], style).addTo(state.layers.graticule);

    if (isEq || isMaj || z >= 5) {
      const lbl = lat === 0 ? 'EQ 0°' : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`;
      L.marker([lat, -175], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<span class="grat-label${isEq ? ' major' : ''}">${lbl}</span>`,
          iconSize: [44, 14],
          iconAnchor: [0, 7]
        })
      }).addTo(state.layers.graticule);
    }
  }

  // Meridians (Longitude)
  for (let lng = -180; lng <= 180; lng += step) {
    const isPM = lng === 0 || Math.abs(lng) === 180;
    const isMaj = lng % 30 === 0;
    const style = isPM ? primeStyle : isMaj ? majorStyle : minorStyle;
    L.polyline([[-85, lng], [85, lng]], style).addTo(state.layers.graticule);

    if (isPM || isMaj || z >= 5) {
      const lbl = lng === 0 ? 'PM 0°' : Math.abs(lng) === 180 ? '180°' : `${Math.abs(lng)}°${lng > 0 ? 'E' : 'W'}`;
      L.marker([78, lng], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<span class="grat-label${isPM ? ' major' : ''}">${lbl}</span>`,
          iconSize: [44, 14],
          iconAnchor: [22, 0]
        })
      }).addTo(state.layers.graticule);
    }
  }

  // Tropics of Cancer/Capricorn (±23.436°) & Polar Circles (±66.563°)
  [
    [23.436, 'TROPIC OF CANCER 23.4°N'],
    [-23.436, 'TROPIC OF CAPRICORN 23.4°S'],
    [66.563, 'ARCTIC CIRCLE 66.6°N'],
    [-66.563, 'ANTARCTIC CIRCLE 66.6°S']
  ].forEach(([lat, name]) => {
    L.polyline([[lat, -360], [lat, 360]], tropicStyle).addTo(state.layers.graticule);
  });
}

// ----------------------------------------------------------------------------
// 1C. KEYLESS 3D "GOOGLE EARTH" GLOBE VIEW (MapLibre GL v4 Globe Projection)
//     Synced with your Leaflet camera, Dijkstra route, graticules & nodes!
// ----------------------------------------------------------------------------
function toggleGlobe3D(btnEl) {
  state.globe3dActive = !state.globe3dActive;
  const mapEl = document.getElementById('map');
  const globeEl = document.getElementById('globe3d');
  btnEl.classList.toggle('active', state.globe3dActive);

  if (state.globe3dActive) {
    const c = map.getCenter();
    const z = map.getZoom();
    globeEl.hidden = false;
    mapEl.style.visibility = 'hidden';
    initOrSyncGlobe3D(c.lat, c.lng, z);
  } else {
    if (globe3d) {
      map.setView([globe3d.camLat, globe3d.camLng], map.getZoom(), { animate: false });
    }
    globeEl.hidden = true;
    mapEl.style.visibility = 'visible';
    map.invalidateSize();
  }
}

function initOrSyncGlobe3D(lat, lng, leafletZoom) {
  if (!globe3d) {
    globe3d = new StratcomGlobe3D(
      'globe3d',
      (gLat, gLng) => {
        const el = document.getElementById('cursorCoords');
        if (el) el.textContent = `${Math.abs(gLat).toFixed(2)}°${gLat >= 0 ? 'N' : 'S'}, ${Math.abs(gLng).toFixed(2)}°${gLng >= 0 ? 'E' : 'W'}`;
      },
      (pickedId, isShift) => {
        if (isShift) {
          state.originId = pickedId;
          document.getElementById('selOrigin').value = pickedId;
        } else {
          state.destId = pickedId;
          document.getElementById('selDest').value = pickedId;
        }
        syncAllViews();
      },
      (gateId) => {
        const cp = CHOKEPOINTS.find(c => c.id === gateId);
        if (!cp) return;
        const order = ['open', 'contested', 'blockaded'];
        setGateState(cp.id, order[(order.indexOf(cp.state) + 1) % 3]);
      }
    );
  }
  globe3d.flyTo(lat, lng, leafletZoom);
  syncGlobe3DOverlays();
  Object.keys(addonGlobe).forEach(pushAddonGlobe);
}

function syncGlobe3DOverlays() {
  if (!globe3d) return;
  let routeRes = null;
  try {
    routeRes = evaluateCorridorChemistry(state.originId, state.destId, CHOKEPOINTS, state.vesselKts);
  } catch (_) {}

  const gateMap = Object.fromEntries(CHOKEPOINTS.map(c => [c.id, c.state]));
  const corridors = [];
  for (const [u, v, mode, gateId] of GRAPH_EDGES) {
    if (!GRAPH_NODES[u] || !GRAPH_NODES[v]) continue;
    corridors.push({
      mode,
      blockaded: gateId && gateMap[gateId] === 'blockaded',
      pts: edgeGeometry(u, v, mode, 10).pts
    });
  }

  const sitesWithCoords = {};
  Object.values(SITES).forEach(s => {
    sitesWithCoords[s.id] = { ...s, _coords: GRAPH_NODES[s.node] };
  });

  globe3d.syncScene({
    routeRes,
    corridors,
    chokepoints: CHOKEPOINTS,
    sites: sitesWithCoords,
    nations: NATIONS,
    conflicts: CONFLICTS,
    osintEvents: [...state.uploads, ...state.osintEvents],
    originId: state.originId,
    destId: state.destId,
    activeBloc: state.activeBloc,
    fmtTrillions: fmt.trillions
  });
  ['graticule', 'nations', 'conflicts', 'corridors', 'chokepoints']
    .forEach(key => globe3d.setLayerVisible(key, map.hasLayer(state.layers[key])));
  globe3d.setBasemap(state.basemapMode);
}

// ----------------------------------------------------------------------------
// 2. RENDER GLOBAL STATIC & DYNAMIC MAP LAYERS
// ----------------------------------------------------------------------------
function renderBackgroundCorridors() {
  state.layers.corridors.clearLayers();
  const gateMap = Object.fromEntries(CHOKEPOINTS.map(c => [c.id, c.state]));

  for (const [u, v, mode, gateId] of GRAPH_EDGES) {
    const nU = GRAPH_NODES[u];
    const nV = GRAPH_NODES[v];
    if (!nU || !nV) continue;

    const gState = gateId ? gateMap[gateId] : 'open';
    const pts = edgeGeometry(u, v, mode, 12).pts;
    const segments = splitAntimeridian(pts);

    const MODE_STYLE = {
      land: ['rgba(188, 135, 47, 0.45)', '4 6'],
      road: ['rgba(140, 156, 63, 0.55)', '2 5'],
      river: ['rgba(160, 109, 190, 0.6)', '8 4'],
      pipeline: ['rgba(46, 160, 149, 0.6)', '1 4'],
      maritime: ['rgba(236, 230, 216, 0.16)', null]
    };
    let [color, dashArray] = MODE_STYLE[mode] || MODE_STYLE.maritime;
    if (gState === 'blockaded') {
      color = 'rgba(226, 100, 92, 0.42)';
      dashArray = '3 6';
    }

    segments.forEach(seg => {
      L.polyline(seg, { color, weight: 1.4, dashArray, interactive: false }).addTo(state.layers.corridors);
    });
  }
}

function renderConflicts() {
  state.layers.conflicts.clearLayers();
  CONFLICTS.forEach(c => {
    L.circle([c.lat, c.lng], {
      radius: c.radiusKm * 1000,
      color: '#E2645C',
      weight: 1,
      fillColor: '#E2645C',
      fillOpacity: 0.12,
      dashArray: '4 4'
    }).addTo(state.layers.conflicts);

    const icon = L.divIcon({
      className: '',
      html: `<div class="conflict-pulse" title="${c.name}"></div>`,
      iconSize: [14, 14],
      iconAnchor: [7, 7]
    });

    L.marker([c.lat, c.lng], { icon })
      .bindPopup(`<b>${c.name}</b><br/><span style="color:#E8807A;font-size:11px;">SEV ${c.severity} ${SEVERITY_LABELS[c.severity]} // ${c.intensity}</span><br/><span style="font-size:11px;color:#CFCBC0;">${c.summary}</span>`)
      .addTo(state.layers.conflicts);
  });

  // Render live OSINT / Domepolitical markers onto the conflicts layer
  [...state.uploads, ...state.osintEvents].forEach(ev => {
    const icon = L.divIcon({
      className: '',
      html: `<div class="osint-marker"></div>`,
      iconSize: [11, 10],
      iconAnchor: [5.5, 5]
    });

    L.marker([ev.lat, ev.lng], { icon })
      .bindPopup(`
        <div style="font-family:var(--font-mono);font-size:9.5px;color:#E59A3A;">${escapeHtml(ev.source)} // ${escapeHtml(ev.theater)}</div>
        <div style="font-weight:600;font-size:11.5px;margin:4px 0;">${escapeHtml(ev.title)}</div>
        ${ev.link ? `<a href="${escapeHtml(safeUrl(ev.link))}" target="_blank" rel="noopener noreferrer" style="color:#ECE6D8;font-size:10.5px;">Open Dispatch →</a>` : ''}
      `)
      .addTo(state.layers.conflicts);
  });

}

async function syncLiveOsintWire(force = false) {
  const data = await fetchLiveOsintEvents(force);
  if (data.failed || !Array.isArray(data.events)) return null;
  document.querySelector('[data-mod-tab="rss"]').hidden = false;
  if (data.feeds?.length && !data.feeds.some(f => f.ok)) return null;
  state.osintEvents = data.events;
  renderConflicts();
  if (!applyLiveGates()) renderLeftBladeLists();
  const fetched = Math.max(0, ...data.events.map(e => +e.fetched_at || 0));
  return { at: fetched || (data.events.length ? null : Date.now() / 1000), empty: !data.events.length };
}

// Market impact tab: past reactions to the same gate + state (tools/build_analogs.py builds the file).
// Scenario output only; nothing here can place or route an order.
let marketAnalogs = null;
async function loadMarketAnalogs() {
  try {
    const r = await fetch('./data/market-analogs.json', { cache: 'no-cache' });
    marketAnalogs = r.ok ? await r.json() : null;
    // The owner's own funds: a gitignored local file the build writes from watchlist.txt.
    const w = await fetch('./data/market-watchlist.local.json', { cache: 'no-cache' }).catch(() => null);
    if (w?.ok) marketAnalogs = mergeWatchlist(marketAnalogs, await w.json().catch(() => null));
  } catch (_) {
    marketAnalogs = null;
  }
  renderMarketImpact();
}

// View settings (By gate / By rung, window, scope, pins) live in this browser only.
const MARKET_VIEW_KEY = 'stratcom.market.view';
const marketView = (() => {
  const base = { mode: 'gate', window: 5, scope: 'all', related: true, compare: [] };
  try { return { ...base, ...JSON.parse(localStorage.getItem(MARKET_VIEW_KEY) || '{}') }; } catch (_) { return base; }
})();
function saveMarketView() {
  try { localStorage.setItem(MARKET_VIEW_KEY, JSON.stringify(marketView)); } catch (_) {}
}

function marketCorridorFocus() {
  try {
    return corridorFocus(evaluateCorridorChemistry(state.originId, state.destId, CHOKEPOINTS, state.vesselKts), CHOKEPOINTS);
  } catch (_) { return null; }
}

function renderMarketImpact() {
  const el = document.getElementById('marketOutput');
  if (!el) return;
  try {
    const impact = evaluateMarketImpact(CHOKEPOINTS, marketAnalogs, MARKET_EXPOSURE);
    if (marketView.mode === 'rung') {
      const focus = marketCorridorFocus();
      const gates = marketView.scope === 'corridor' ? (focus?.gates || []) : null;
      const model = evaluateRungs(impact, marketAnalogs, { window: marketView.window, gates, related: marketView.related });
      el.innerHTML = viewToggleHtml(marketView) + renderRungPanel(model, marketAnalogs, marketView, focus);
    } else {
      el.innerHTML = viewToggleHtml(marketView) + renderMarketPanel(impact, marketAnalogs);
    }
  } catch (err) {
    console.error('[BASILISK] Market panel failed:', err);
    el.innerHTML = `<div class="intel-card mkt-warn"><div class="card-title">Market panel error</div><div class="mkt-summary">${escapeHtml(err.message)}</div></div>`;
  }
}

// Market tab controls: one delegated listener, so the phone sheet copy works too.
document.addEventListener('click', ev => {
  const set = ev.target.closest('[data-mkt-set]');
  const pin = ev.target.closest('[data-mkt-pin]');
  if (!set && !pin) return;
  if (set) {
    const [key, value] = set.dataset.mktSet.split(':');
    if (key === 'mode') marketView.mode = value === 'rung' ? 'rung' : 'gate';
    else if (key === 'window') marketView.window = [1, 5, 20].includes(+value) ? +value : 5;
    else if (key === 'scope') marketView.scope = value === 'corridor' ? 'corridor' : 'all';
    else if (key === 'related') marketView.related = value === 'on';
  } else {
    const id = pin.dataset.mktPin;
    const i = marketView.compare.indexOf(id);
    if (i >= 0) marketView.compare.splice(i, 1);
    else if (marketView.compare.length < MAX_PINS) marketView.compare.push(id);
  }
  saveMarketView();
  renderMarketImpact();
  syncMobileMirrorIfActive('market');
});

function feedHitsForGate(gateId) {
  return incidentHeadlines(gateId, state.osintEvents).length;
}

/* Screen boxes of the gate labels that got a full label this zoom; nation
   pills avoid them too. Recomputed on every zoom (pans don't change overlap). */
let gateBoxes = [];
const GATE_RANK = { blockaded: 0, contested: 1, open: 2 };

function renderChokepointMarkers() {
  state.layers.chokepoints.clearLayers();
  gateBoxes = [];
  const z = map ? map.getZoom() : 4;
  /* blockaded and contested gates claim their label space first */
  const ordered = [...CHOKEPOINTS].sort((a, b) => (GATE_RANK[a.state] ?? 3) - (GATE_RANK[b.state] ?? 3));
  ordered.forEach(cp => {
    let full = true;
    if (map) {
      const pt = map.latLngToContainerPoint([cp.lat, cp.lng]);
      const w = Math.max(90, 30 + cp.shortName.length * 6.5 + (z <= 3 ? 0 : 10 + cp.state.length * 6.5));   /* the label box is never narrower than its 90px icon */
      const box = { x1: pt.x - w / 2, x2: pt.x + w / 2, y1: pt.y - 10, y2: pt.y + 10 };
      full = !gateBoxes.some(p => box.x1 < p.x2 + 2 && box.x2 > p.x1 - 2 && box.y1 < p.y2 + 1 && box.y2 > p.y1 - 1);
      if (full) gateBoxes.push(box);
    }
    const cls = `gate-marker ${cp.state}${cp.kind === 'border' ? ' border-gate' : ''}${full ? '' : ' gate-compact'}`;
    const icon = L.divIcon({
      className: '',
      html: full
        ? `<div class="${cls}" title="${cp.name}: Click to cycle state">
        <i class="gate-glyph"></i><span>${cp.shortName}</span> <span class="gate-label-text">[${cp.state.toUpperCase()}]</span>
      </div>`
        : `<div class="${cls}" title="${cp.name} [${cp.state.toUpperCase()}]: Click to cycle state"><i class="gate-glyph"></i></div>`,
      iconSize: full ? [90, 20] : [20, 20],
      iconAnchor: full ? [45, 10] : [10, 10]
    });

    const m = L.marker([cp.lat, cp.lng], { icon }).addTo(state.layers.chokepoints);
    m.on('click', () => {
      const order = ['open', 'contested', 'blockaded'];
      setGateState(cp.id, order[(order.indexOf(cp.state) + 1) % 3]);
    });
  });
}

const PILL_H = 22;
const pillWidth = n => 36 + n.id.length * 7 + (map && map.getZoom() <= 3 ? 0 : fmt.trillions(n.gdpNominal).length * 6.5 + 4);

function getSiteHosts() {
  // Host nations of YOUR sites always get a label. Add-on sites don't force one: a few dozen of
  // them would force a dozen labels past the overlap check and stack them (19 Oct 2026).
  return new Set(Object.values(SITES).filter(s => !s.addon).map(s => s.host));
}

function placementOrder() {
  const forced = new Set([state.originId, state.destId, state.dossierId, ...getSiteHosts()]);
  const inBloc = n => !!(state.activeBloc && n.blocs.includes(state.activeBloc));
  return Object.values(NATIONS).sort((a, b) =>
    (forced.has(b.id) - forced.has(a.id)) ||
    (inBloc(b) - inBloc(a)) ||
    ((b.gdpNominal ?? -1) - (a.gdpNominal ?? -1)));
}

function openDossierFor(n) {
  state.dossierId = n.id;
  document.getElementById('selDossierNation').value = n.id;
  renderDossier();
  renderNationNodes();
  if (window.innerWidth < 1024) {
    openMobilePanel('dossier', 'split');
  } else {
    switchBladeTab('right', 'dossier');
  }
}

function renderNationNodes() {
  state.layers.nations.clearLayers();
  if (!map) return;
  const z = map.getZoom();
  const budget = z >= 4 ? Infinity : (LABELS_BY_ZOOM[Math.floor(z)] ?? LABELS_BY_ZOOM[2]);
  const forced = new Set([state.originId, state.destId, state.dossierId, ...getSiteHosts()]);
  const placed = [];
  const overlaps = b => [...placed, ...gateBoxes].some(p => b.x1 < p.x2 + 3 && b.x2 > p.x1 - 3 && b.y1 < p.y2 + 2 && b.y2 > p.y1 - 2);

  placementOrder().forEach((n, rank) => {
    const inActiveBloc = !!(state.activeBloc && n.blocs.includes(state.activeBloc));
    const isEndpoint = n.id === state.originId || n.id === state.destId;
    const pt = map.latLngToContainerPoint([n.lat, n.lng]);
    const w = pillWidth(n);
    const box = { x1: pt.x - w / 2, x2: pt.x + w / 2, y1: pt.y - PILL_H / 2, y2: pt.y + PILL_H / 2 };
    const asPill = forced.has(n.id) || (rank < budget && !overlaps(box));
    if (asPill) placed.push(box);

    const col = isEndpoint ? '#ECE6D8' : inActiveBloc ? '#4FB07C' : 'rgba(169,176,194,0.45)';
    let marker;
    if (asPill) {
      const scale = isEndpoint || inActiveBloc ? 'transform:scale(1.1);' : '';
      marker = L.marker([n.lat, n.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="nation-pill" style="${scale}border:1.5px solid ${col};">
            ${flagImg(n.iso2)} <b>${n.id}</b> <span class="nation-gdp-sub" style="color:#ECE6D8;">${fmt.trillions(n.gdpNominal)}</span>
          </div>`,
          iconSize: [74, 22],
          iconAnchor: [37, 11]
        }),
        zIndexOffset: forced.has(n.id) ? 1000 : 0
      });
    } else {
      marker = L.marker([n.lat, n.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="nation-dot" style="border-color:${col};${inActiveBloc ? 'background:#4FB07C;' : ''}"></div>`,
          iconSize: [8, 8],
          iconAnchor: [4, 4]
        })
      }).bindTooltip(`<b>${n.id}</b> ${n.name} · ${fmt.trillions(n.gdpNominal)}`, { direction: 'top', offset: [0, -4] });
    }
    marker.addTo(state.layers.nations);
    marker.on('click', () => openDossierFor(n));
  });

  // Saved sites and sovereign nodes
  Object.values(SITES).forEach(site => {
    const node = GRAPH_NODES[site.node];
    if (!node || site.addon) return;                   // add-on sites are drawn by their own layer
    const active = site.id === state.originId || site.id === state.destId;
    const cls = site.sovereign ? `sovereign-marker${active ? ' active' : ''}` : `site-marker${active ? ' active' : ''}`;
    const streamLink = site.streamUrl
      ? `<br/><a href="${escapeHtml(safeUrl(site.streamUrl))}" target="_blank" rel="noopener" style="color:#ECE6D8;">[Open stream link ↗]</a>`
      : '';
    const notesLine = site.notes ? `<br/><span style="color:#CFCBC0;font-size:10.5px;">${escapeHtml(site.notes)}</span>` : '';

    const m = L.marker([node.lat, node.lng], {
      icon: L.divIcon({ className: '', html: `<div class="${cls}"></div>`, iconSize: [13, 13], iconAnchor: [6.5, 6.5] }),
      zIndexOffset: site.sovereign ? 1100 : 900
    }).bindTooltip(`<b>${escapeHtml(site.name)}</b> (${node.lat.toFixed(3)}°, ${node.lng.toFixed(3)}°)${notesLine}<br/><span style="color:#E3C98F;">Click: Set Destination // Shift+Click: Set Origin</span>`, { direction: 'top', offset: [0, -6] });

    if (site.streamUrl || site.notes) {
      m.bindPopup(`<b>${escapeHtml(site.name)}</b><br/>Coords: ${node.lat.toFixed(4)}°, ${node.lng.toFixed(4)}°${notesLine}${streamLink}`);
    }

    m.on('click', (ev) => {
      if (ev.originalEvent && ev.originalEvent.shiftKey) {
        state.originId = site.id;
        document.getElementById('selOrigin').value = site.id;
      } else {
        state.destId = site.id;
        document.getElementById('selDest').value = site.id;
      }
      syncAllViews();
    });
    m.addTo(state.layers.nations);
  });
}

// ----------------------------------------------------------------------------
// 3. RENDER ACTIVE DIJKSTRA ROUTE & CHEMISTRY HUD (WITH $/TONNE & $/FEU)
// ----------------------------------------------------------------------------
function renderChemistryAndRoute() {
  try {
    renderChemistryAndRouteInner();
  } catch (err) {
    console.error('[BASILISK] Chemistry panel failed:', err);
    document.getElementById('chemistryOutput').innerHTML = `
      <div class="intel-card" style="border-color:#E2645C;background:rgba(110,34,38,0.28);">
        <div class="card-title" style="color:#EFA49E;">Chemistry engine error</div>
        <div style="font-family:var(--font-mono);font-size:10.5px;color:#F3C9C4;margin-top:4px;">${escapeHtml(err.message)}</div>
        <div style="font-size:11px;color:#F3C9C4;margin-top:6px;">If the header says STALE CACHE, hard-refresh with Ctrl+Shift+R.</div>
      </div>`;
    syncMobileMirrorIfActive('chemistry');
  }
}

function usd(v, withSign = false) {
  const sign = !withSign ? '' : v >= 0 ? '+' : '−';
  return `${sign}$${Math.abs(Math.round(v)).toLocaleString()}`;
}

const LEG_TAG = {
  land: '<span class="leg-tag">Rail</span>',
  road: '<span class="leg-tag road">Road</span>',
  river: '<span class="leg-tag river">River</span>',
  pipeline: '<span class="leg-tag pipe">Pipeline</span>'
};

function inlandText(res, overland) {
  const legs = res.activeRoute.legs;
  const isSea = l => l.mode === 'maritime';
  const name = id => `<b>${escapeHtml(GRAPH_NODES[id].name)}</b>`;
  const firstSea = legs.findIndex(isSea);
  const lastSea = legs.length - 1 - [...legs].reverse().findIndex(isSea);
  const handoffs = legs.filter((l, i) => i > 0 && legs[i - 1].mode !== l.mode);
  const touches = m => handoffs.some(l => l.mode === m || legs[legs.indexOf(l) - 1].mode === m);

  let lead;
  if (firstSea === -1) {
    lead = `Overland from ${name(legs[0].from)}: <b>${overland}</b>.`;
  } else {
    const inStart = firstSea > 0, inEnd = lastSea < legs.length - 1;
    const loadPort = name(legs[firstSea].from), unloadPort = name(legs[lastSea].to);
    lead = inStart && inEnd ? `Inland to ${loadPort}, sea to ${unloadPort}, then inland again (<b>${overland}</b> in total).`
      : inStart ? `<b>${overland}</b> from ${name(legs[0].from)} to ${loadPort}, then sea.`
      : `Sea to ${unloadPort}, then <b>${overland}</b>.`;
  }
  const n = handoffs.length;
  const dwell = !n ? ''
    : touches('road') ? ` Transit days include ~5 days port clearance at each road handoff (${n} handoff${n === 1 ? '' : 's'}).`
    : touches('river') ? ` Transit days include ~2 days per barge↔ship/rail transshipment (${n} handoff${n === 1 ? '' : 's'}).`
    : ` Transit days include ~2 days transshipment at the port→rail handoff.`;
  return lead + dwell;
}

function renderChemistryAndRouteInner() {
  state.layers.activeRoute.clearLayers();
  const res = evaluateCorridorChemistry(state.originId, state.destId, CHOKEPOINTS, state.vesselKts);

  if (res.isDiverted || !res.activeRoute.reachable) {
    res.baselineRoute.multiPolyline.forEach(seg => {
      L.polyline(seg, { color: '#E2645C', weight: 2.2, dashArray: '6 8', opacity: 0.75, className: 'route-baseline' }).addTo(state.layers.activeRoute);
    });
  }

  if (res.activeRoute.reachable) {
    const routeCol = '#D9B064';   // the route is always bronze-gold; a diversion shows as the red dashed baseline
    res.activeRoute.multiPolyline.forEach(seg => {
      L.polyline(seg, { color: routeCol, weight: 7, opacity: 0.16, className: 'route-glow' }).addTo(state.layers.activeRoute);
      L.polyline(seg, { color: routeCol, weight: 2.6, dashArray: '10 6', opacity: 0.95, className: 'route-flow' }).addTo(state.layers.activeRoute);
    });
  }

  const t = res.telemetry;
  const overland = [t.pipeNM ? `${t.pipeNM.toLocaleString()} NM pipeline (oil/gas only)` : '',
    t.riverNM ? `${t.riverNM.toLocaleString()} NM river barge` : '',
    t.roadNM ? `${t.roadNM.toLocaleString()} NM road` : '', t.landNM ? `${t.landNM.toLocaleString()} NM rail` : '']
    .filter(Boolean).join(' + ');
  const landNote = overland && !res.inlandCorridor
    ? `<div style="font-size:10.5px;color:#EFD9A6;margin-top:3px;">Includes <b>${overland}</b> and ${t.modeTransfers} port↔land transshipment${t.modeTransfers === 1 ? '' : 's'} (capacity-limited; not viable for bulk/ULCV volumes).</div>`
    : '';
  const costNote = res.isDiverted && t.deltaNM < 0 && t.deltaFreightUSD > 0
    ? `<div style="font-size:10.5px;color:#EFD9A6;margin-top:3px;">Shorter on the map, but <b>${usd(t.deltaFreightPerTonneUSD, true)}/tonne (${usd(t.deltaFreightUSD, true)}/FEU)</b> dearer: overland rates run ~5x (rail) to ~15x (truck) a ship's per mile.</div>`
    : '';
  const inlandNote = res.inlandCorridor && res.activeRoute.reachable
    ? `<div class="intel-card" style="border-color:rgba(140,156,63,0.45);margin-bottom:10px;">
         <div class="card-title" style="color:#9FD3B3;">Inland corridor</div>
         <div style="font-size:11px;color:#CFE8D9;margin-top:3px;">${inlandText(res, overland)}</div>
       </div>`
    : '';

  const portName = id => escapeHtml(GRAPH_NODES[id].name);
  const switchNote = res.portSwitch
    ? `<div style="font-size:10.5px;color:#EFD9A6;margin-top:3px;">Port switch: ${[0, 1]
        .filter(i => res.portSwitch.from[i] !== res.portSwitch.to[i])
        .map(i => `<b>${portName(res.portSwitch.from[i])}</b> → <b>${portName(res.portSwitch.to[i])}</b>`)
        .join(', ')}. Secondary ports carry only part of national volumes.</div>`
    : '';

  const statusBanner = !res.activeRoute.reachable
    ? `<div class="intel-card" style="border-color:#E2645C;background:rgba(110,34,38,0.28);margin-bottom:10px;">
         <div class="card-title" style="color:#EFA49E;">Corridor severed by blockade</div>
         <div style="font-size:11px;color:#F3C9C4;margin-top:3px;">All modeled maritime & overland paths between ${res.origin.name} and ${res.dest.name} are interdicted.</div>
       </div>`
    : res.isDiverted
    ? `<div class="intel-card alert-card" style="border-color:${res.overlandFallback ? '#E2645C' : '#E59A3A'};background:rgba(110,58,22,0.28);margin-bottom:10px;">
         <div class="card-title" style="color:#E3C98F;">${res.overlandFallback
           ? 'Sea route severed: overland fallback'
           : res.modeShift ? 'Mode shift: overland is now cheaper than the diverted sea route'
           : 'Reroute active: diverted from the baseline route'}</div>
         <div style="font-size:11px;color:#EFD9A6;margin-top:3px;">
           ${tierMark('modelled', 'router and freight heuristics')}Diversion: <b>${signed(t.deltaNM, ' NM')}</b>, <b>${signed(t.deltaDays, ' days')}</b> at ${state.vesselKts} kts,
           <b>${usd(t.deltaFreightPerTonneUSD, true)}/tonne</b> (<b>${usd(t.deltaFreightUSD, true)}/FEU</b>),
           <b>${signed(t.extraFuelMT, ' MT')}</b> VLSFO <span class="prov-tag">(~${t.burnMTd} MT/day, approx.)</span>
         </div>
         ${switchNote}
         ${landNote}
         ${costNote}
       </div>`
    : '';

  const economies = [...new Map([res.origin, res.dest].map(n => [n.host || n.id, n])).values()];
  const missingPPP = economies.filter(n => !Number.isFinite(n.gdpPPP));
  const ppp = missingPPP.length ? 'Unavailable' : fmt.trillions(economies.reduce((total, n) => total + n.gdpPPP, 0));
  const macroNote = res.missingMacro.length
    ? `<div class="helper-copy prov-warn" style="margin:0 0 10px;">Missing macro figures for ${escapeHtml(res.missingMacro.join(', '))}. Economic score may be understated. ${macroStatus.loaded ? '' : retryData('macro')}</div>`
    : '';

  const chainHtml = res.activeRoute.reachable
    ? [
        escapeHtml(res.activeRoute.nodeNames[0]),
        ...res.activeRoute.legs
          .filter(l => !GRAPH_NODES[l.to].waypoint)
          .map(l => `${LEG_TAG[l.mode] || ''}${escapeHtml(GRAPH_NODES[l.to].name)}`)
      ].join(' → ')
    : 'Route interdicted';

  const flowsHtml = res.complementarity.flows.length
    ? res.complementarity.flows.map(f => `${f.from} → ${f.to}: <b>${f.family}</b>`).join(' &nbsp;•&nbsp; ')
    : 'No matching export→import families in the dossier data.';

  const analystShared = res.sharedBlocs.filter(b => !res.tieBlocs.includes(b));
  const html = `
    ${statusBanner}
    ${inlandNote}
    ${macroNote}
    <div class="chem-hero">
      <div>
        <div class="kpi-label">${flagImg(res.origin.iso2)} ${res.origin.name} ↔ ${flagImg(res.dest.iso2)} ${res.dest.name}</div>
        <div class="chem-score-val" style="color:${res.gradeColor};">${res.composite}<span style="font-size:14px;color:#A9B0C2;">/100</span>${tierMark('modelled', 'weighted heuristic of four pillars; constants on the Scoring tab')}</div>
        <div style="font-size:11px;color:#A9B0C2;margin-top:3px;">
          Shared Blocs: <b style="color:#ECE6D8;">${res.tieBlocs.length ? res.tieBlocs.join(', ') : 'None (Bilateral)'}</b>
          ${analystShared.length ? `<span class="prov-tag">also: ${analystShared.join(', ')}</span>` : ''}
        </div>
        ${res.rivalry ? `<div style="font-size:10.5px;color:#EFA49E;margin-top:2px;">Strategic rivalry: −${res.rivalry} on alignment</div>` : ''}
      </div>
      <div class="grade-dial" style="--score-fill:${res.composite}%;" title="Chemistry grade (see the Scoring tab)">
        <span>Grade</span><strong>${res.grade}</strong>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Route distance &amp; freight${tierMark('modelled', 'router on a curated lane graph; freight from fixed constants')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">
          ${res.activeRoute.reachable ? t.activeNM.toLocaleString() + ' NM' : 'Severed'}
        </div>
        ${res.activeRoute.reachable ? `<div class="kpi-sub" title="Freight model: $/Metric Tonne (24 MT/FEU reference scaled by vessel class) & $/FEU linehaul + terminal handling">≈ <b style="color:#E3C98F;">${usd(t.freightPerTonneUSD)}/tonne</b> · ${usd(t.freightUSD)}/FEU</div>` : ''}
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Est. transit (${state.vesselKts} kts)${tierMark('modelled', 'lane distance at the selected speed plus fixed dwell')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">
          ${res.activeRoute.reachable ? t.activeDays + ' Days' : 'N/A'}
        </div>
        ${res.activeRoute.reachable ? `<div class="kpi-sub">${Math.round(t.activeNM * 1.852).toLocaleString()} km orthodromic/lane</div>` : ''}
      </div>
      <div class="kpi-box">
        <div class="kpi-label">War / security risk${tierMark('modelled', 'heuristic; constants on the Scoring tab')}</div>
        <div class="kpi-val" style="color:${t.warRiskBps > 50 ? '#E59A3A' : '#ECE6D8'};">+${t.warRiskBps} bps</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">${economies.length === 1 ? 'Host PPP GDP' : 'Combined PPP GDP'}${tierMark(weakest(macroTier(res.origin.prov && res.origin.prov.gdpPPP), macroTier(res.dest.prov && res.dest.prov.gdpPPP)), 'World Bank where tagged, hand-entered where not; the weaker figure sets the mark')}</div>
        <div class="kpi-val">${ppp}</div>
        ${missingPPP.length ? `<div class="kpi-sub">Missing PPP for ${escapeHtml(missingPPP.map(n => n.host || n.id).join(', '))}</div>` : ''}
      </div>
    </div>

    <div class="intel-card" style="margin-bottom:10px;">
      <div class="kpi-label" style="margin-bottom:8px;">4-pillar chemistry decomposition</div>
      ${res.pillars.map(p => `
        <div class="bar-row">
          <div class="bar-meta">
            <span>${p.label}</span>
            <b style="font-family:var(--font-mono);color:var(--text-primary);">${p.val}/100</b>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${p.val}%;background:rgba(236,230,216,0.62);"></div>
          </div>
        </div>
      `).join('')}
      <div style="font-size:10.5px;color:#A9B0C2;margin-top:6px;line-height:1.45;">
        <span class="kpi-label">Complementary flows:</span> ${flowsHtml}
      </div>
    </div>

    <div class="intel-card">
      <div class="kpi-label" style="margin-bottom:5px;">Active dijkstra waypoint chain</div>
      <div style="font-family:var(--font-mono);font-size:10.5px;color:#CFCBC0;line-height:1.5;">${chainHtml}</div>
    </div>
  `;

  document.getElementById('chemistryOutput').innerHTML = html;
  syncMobileMirrorIfActive('chemistry');
  if (state.globe3dActive) syncGlobe3DOverlays();
}

// ----------------------------------------------------------------------------
// 4. RENDER NATION DOSSIER + ASYNC WORLD BANK SPARKLINE
// ----------------------------------------------------------------------------
const retryData = key => `<button class="retry-data" data-retry="${key}">Retry</button>`;

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-retry]');
  if (!button) return;
  button.disabled = true;
  button.textContent = 'Retrying…';
  try {
    if (button.dataset.retry === 'market') await loadMarketAnalogs();
    if (button.dataset.retry === 'series') await renderDossier(true);
    if (button.dataset.retry === 'macro') {
      macroStatus = await loadNationMacro(NATIONS);
      document.getElementById('selDossierNation').innerHTML = '';
      syncAllViews();
      await renderDossier();
    }
  } finally {
    button.disabled = false;
    button.textContent = 'Retry';
  }
});

async function renderDossier(retry = false) {
  const n = NATIONS[state.dossierId];
  const container = document.getElementById('dossierOutput');

  const trajectorySlot = (wb) => {
    if (!wb) {
      return `<div class="helper-copy" style="margin:6px 0 0;">Fetching World Bank series…</div>`;
    }
    if (wb.unavailable === 'no-coverage') {
      return `<div class="helper-copy prov-warn" style="margin:6px 0 0;">The World Bank does not publish data for this economy. No series shown.</div>`;
    }
    if (wb.unavailable) {
      return `<div class="helper-copy prov-warn" style="margin:6px 0 0;">${wb.unavailable === 'insufficient' ? 'Fewer than three annual GDP values available.' : 'Couldn’t load the World Bank series. ' + retryData('series')}</div>`;
    }
    const savedYear = n.prov?.gdpNominal?.match(/^WB (\d{4})$/)?.[1];
    const row = wb.series.find(d => String(d.year) === savedYear);
    const revised = row && fmt.trillions(row.val) !== fmt.trillions(n.gdpNominal);
    return buildSparklineSVG(wb.series, '#ECE6D8') +
      `<div class="prov-tag" style="margin:4px 0 0;">World Bank API · fetched ${wb.fetched} UTC</div>` +
      (revised ? `<div class="helper-copy prov-warn">The API reports ${fmt.trillions(row.val)} for ${savedYear}. The model uses the saved figure of ${fmt.trillions(n.gdpNominal)}.</div>` : '');
  };

  const prov = f => {
    const p = n.prov && n.prov[f];
    if (!p) return `<span class="prov-tag prov-warn">no data</span>`;
    return `<span class="prov-tag${p === 'est.' ? ' prov-warn' : ''}">${p}</span>${tierMark(macroTier(p), p === 'est.' ? 'hand-entered fallback' : 'World Bank, ' + p)}`;
  };
  const ports = n.ports.map(p => `${escapeHtml(GRAPH_NODES[p.id].name)}${p.penaltyNM ? ' <span class="prov-tag">(secondary)</span>' : ''}`).join(' • ');
  const macroLine = macroStatus.loaded
    ? `Model snapshot · World Bank data compiled ${macroStatus.generated}`
    : `Country data unavailable. ${retryData('macro')}`;

  const renderCard = (wb) => `
    <div class="intel-card" style="margin-bottom:10px;">
      <div class="card-head">
        <div style="font-size:16px;font-weight:700;">${flagImg(n.iso2)} ${n.name}</div>
        <span style="font-family:var(--font-mono);font-size:10px;color:#ECE6D8;">${n.nuclear ? 'NUCLEAR-ARMED STATE' : 'CONVENTIONAL'}</span>
      </div>
      <div style="font-size:11px;color:#A9B0C2;">${n.region}</div>
      <div style="font-size:11px;color:#A9B0C2;margin-top:3px;">Blocs: <b style="color:#ECE6D8;">${n.blocs.length ? n.blocs.join(' • ') : 'Non-Aligned / Bilateral'}</b></div>
      <div style="font-size:11px;color:#A9B0C2;margin-top:3px;">Ports: <span style="color:#E4DED0;">${ports}</span>${n.gateway ? ` <span class="prov-tag">${n.gateway}</span>` : ''}</div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box">
        <div class="kpi-label">Nominal GDP ${prov('gdpNominal')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">${fmt.trillions(n.gdpNominal)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">GDP (PPP) ${prov('gdpPPP')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">${fmt.trillions(n.gdpPPP)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Real GDP growth ${prov('growth')}</div>
        <div class="kpi-val">${fmt.pct(n.growth)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Population ${prov('population')}</div>
        <div class="kpi-val">${fmt.millions(n.population)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Military spend ${prov('milBudget')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">${fmt.billions(n.milBudget)}</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">Armed forces ${prov('activeForces')}</div>
        <div class="kpi-val" style="color:#ECE6D8;">${fmt.people(n.activeForces)}</div>
      </div>
    </div>
    <div class="prov-tag" style="margin:-4px 0 10px;">${macroLine}</div>

    <div class="intel-card" style="margin-bottom:10px;">
      <div class="card-head">
        <span class="kpi-label">Nominal GDP history</span>
        <span style="font-family:var(--font-mono);font-size:9px;color:#4FB07C;">${wb && wb.source ? wb.source : ''}</span>
      </div>
      ${trajectorySlot(wb)}
    </div>

    <div class="intel-card">
      <div class="kpi-label" style="margin-bottom:4px;">Critical export vectors</div>
      <div style="font-size:11.5px;color:#E4DED0;margin-bottom:8px;">${n.exports.join(' • ')}</div>
      <div class="kpi-label" style="margin-bottom:4px;">Strategic import dependencies</div>
      <div style="font-size:11.5px;color:#A9B0C2;">${n.imports.join(' • ')}</div>
    </div>
  `;

  container.innerHTML = renderCard(null);
  syncMobileMirrorIfActive('dossier');

  const wb = await fetchWorldBankTelemetry(n.iso3, retry);
  if (state.dossierId === n.id) {
    container.innerHTML = renderCard(wb);
    syncMobileMirrorIfActive('dossier');
  }
}

// ----------------------------------------------------------------------------
// 5. RENDER LEFT BLADE LISTS (WAR-GAME GATES, SOVEREIGN NODES, LIVE WIRE, BLOCS)
// ----------------------------------------------------------------------------
let lastIntelHtml;
function renderIntel() {
  // 5B-0. Sovereign Nodes & Operational Sites section at top of Flashpoints/Intel blade
  const sovSites = Object.values(SITES).filter(s => !s.addon);
  const sovHtml = sovSites.length ? `
    <div class="section-banner" style="margin-top:2px;color:#ECE6D8;">
      <span>Sovereign nodes &amp; saved sites</span>
      <span>${sovSites.length} SITES</span>
    </div>
    ${sovSites.map(s => {
      const gn = GRAPH_NODES[s.node] || { lat: 0, lng: 0 };
      return `
        <div class="intel-card" style="border-color:rgba(236,230,216,0.38);cursor:pointer;" data-c-lat="${gn.lat}" data-c-lng="${gn.lng}" data-site-id="${escapeHtml(s.id)}">
          <div class="card-head">
            <span style="font-family:var(--font-mono);font-size:9.5px;color:#E3C98F;">◆ ${s.sovereign ? 'SOVEREIGN HQ / NODE' : 'SAVED SITE'}</span>
            <span style="font-family:var(--font-mono);font-size:9px;color:#ECE6D8;">${gn.lat.toFixed(2)}°, ${gn.lng.toFixed(2)}°</span>
          </div>
          <div style="font-size:12px;font-weight:600;color:#ECE6D8;">${escapeHtml(s.name)}</div>
          ${s.notes ? `<div style="font-size:10.5px;color:#A9B0C2;margin-top:2px;">${escapeHtml(s.notes)}</div>` : ''}
          ${s.streamUrl ? `<div style="margin-top:4px;"><a href="${escapeHtml(safeUrl(s.streamUrl))}" target="_blank" rel="noopener" style="font-family:var(--font-mono);font-size:9.5px;color:#4FB07C;">▶ Open stream link ↗</a></div>` : ''}
        </div>
      `;
    }).join('')}
  ` : '';

  // 5B. Flashpoints: what is happening now (js/flashpoints.js), then the wire, then hand-written background
  const { active, quiet, review } = buildFlashpoints(CONFLICTS, state.gdeltPoints, state.osintEvents);
  const small = 'font-family:var(--font-mono);font-size:9.5px;';
  const link = (url, text) => `<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noopener noreferrer" style="color:#ECE6D8;display:block;font-size:11.5px;line-height:1.35;margin-top:5px;">${escapeHtml(text)}</a>`;
  const reportLink = l => `<div class="report-place">${escapeHtml(l.place || 'Location unknown')} · URL summary</div>` +
    link(l.url, `${l.headline} (${l.host}, ${ago(l.t)} ago)`);
  const activeCard = f => {
    const heads = [...f.heads].sort((a, b) => b.published - a.published).slice(0, 2).map(h => link(h.link, `${h.title} (${h.source}, ${ago(h.published)} ago)`));
    const links = f.links.filter(l => l.headline).slice(0, Math.max(0, 3 - heads.length)).map(reportLink);
    const counts = [f.events ? `${f.events} event report${f.events === 1 ? '' : 's'}, ${f.mentions} mentions` : '', f.heads.length ? `${f.heads.length} headline${f.heads.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
    return `
    <div class="intel-card" style="border-color:rgba(226,100,92,0.45);cursor:pointer;" data-c-lat="${+f.lat}" data-c-lng="${+f.lng}">
      <div class="card-head">
        <span class="card-title">${escapeHtml(f.name)}</span>
        <span style="${small}color:#E2645C;white-space:nowrap;">${f.isNew ? 'NEW · ' : ''}${ago(f.last)} ago</span>
      </div>
      <div style="${small}color:#E59A3A;">${counts}</div>
      ${heads.join('')}${links.join('')}
    </div>`;
  };
  const status = feedSummary(state.feedStatus);
  const warning = status.tone !== 'ok' || (!state.hosted && status.newsWarn);
  const feedNote = `<div class="feed-note${warning ? ' warn' : ''}">Events · ${escapeHtml(status.events)}${state.hosted ? '' : '<br>News · ' + escapeHtml(status.news)}</div>`;
  const flagged = review.length ? `<details class="report-review"><summary>Check location · ${review.length}</summary>
    The place tagged by the feed may disagree with the text in the link. These links are excluded from active reports.
    ${review.map(reportLink).join('')}</details>` : '';
  const uploads = state.uploads.length ? `<div class="section-banner"><span>Imported points</span><span>Session only</span></div>` +
    state.uploads.map(p => `<div class="intel-card" data-c-lat="${p.lat}" data-c-lng="${p.lng}">
      <div class="prov-tag">${escapeHtml(p.source)} · ${p.lat}°, ${p.lng}°</div>
      ${p.link ? link(p.link, p.title) : escapeHtml(p.title)}</div>`).join('') : '';
  const activeHtml = active.length ? `
      <div class="section-banner" style="margin-top:8px;color:#E2645C;">
        <span>Recent reports</span>
        <span class="prov-tag">last 24 h of reports</span>
      </div>
      ${active.map(activeCard).join('')}
      <p class="helper-copy">URL summaries use words from links. Locations and event types are machine-assigned and can be wrong. Open the source before relying on one. Events: <a href="https://www.gdeltproject.org/" target="_blank" rel="noopener noreferrer" style="color:#ECE6D8;">The GDELT Project</a>.</p>`
    : `<p class="helper-copy" style="margin-top:8px;">${warning ? 'Current coverage is limited. Background notes follow.' : 'No active reports in the last 24 hours.'}</p>`;
  const wireHtml = state.osintEvents.length ? `
      <div class="section-banner" style="margin-top:8px;color:#E59A3A;">
        <span>News wire</span>
        <span>${state.osintEvents.length} ${state.osintEvents.length === 1 ? 'story' : 'stories'}</span>
      </div>
      ${state.osintEvents.slice(0, 15).map(ev => `
        <div class="intel-card" style="border-color:rgba(229,154,58,0.35);cursor:pointer;" data-c-lat="${+ev.lat}" data-c-lng="${+ev.lng}">
          <div class="card-head">
            <span style="${small}color:#E59A3A;">${escapeHtml(ev.source)}${ev.published ? ` · ${ago(ev.published)} ago` : ''}</span>
            <span style="${small}color:#ECE6D8;">${escapeHtml(ev.theater)}</span>
          </div>
          ${link(ev.link, ev.title)}
        </div>
      `).join('')}` : '';
  const quietHtml = quiet.length ? `
      <div class="section-banner" style="margin-top:10px;">
        <span>Background theatres</span>
        <span class="prov-tag">${DATA_VINTAGE.conflicts}</span>
      </div>` + quiet.map(c => `
    <div class="intel-card" style="cursor:pointer;opacity:.78;" data-c-lat="${c.lat}" data-c-lng="${c.lng}">
      <div class="card-head">
        <span class="card-title">${c.name}</span>
        <span style="${small}color:#A9B0C2;">${c.asOf ? `written ${c.asOf}` : 'undated'}</span>
      </div>
      <div style="font-size:11px;color:#A9B0C2;">${c.summary}</div>
    </div>`).join('') : '';
  const list = document.getElementById('conflictList');
  const expanded = list.querySelector('.report-review')?.open;
  const html = feedNote + activeHtml + flagged + uploads + wireHtml + sovHtml + quietHtml;
  if (html !== lastIntelHtml) {
    lastIntelHtml = html;
    list.innerHTML = html;
  }
  if (expanded && flagged) list.querySelector('.report-review').open = true;
  const badge = document.getElementById('theaterCount');
  if (badge) badge.textContent = active.length ? `${active.length} ACTIVE` : warning ? 'LIMITED' : 'BACKGROUND';

  syncMobileMirrorIfActive('conflicts');
}

function renderLeftBladeLists() {
  const gateCard = cp => {
    const reference = liveStateOf(cp);
    const manual = reference.basis === 'baseline';
    const scenario = state.gateMode === 'scenario';
    const hits = feedHitsForGate(cp.id);
    const details = [];
    if (scenario) details.push(`${manual ? 'Baseline' : 'Estimate'} · ${reference.state}`);
    if (!manual) details.push(reference.why);
    if (hits && reference.basis !== 'news') {
      details.push(`${hits} incident headline${hits === 1 ? '' : 's'} in 3 days`);
    }
    const quiet = manual && (!scenario || reference.state === cp.state);
    const signal = details.length
      ? `<div class="feed-signal ${quiet ? 'quiet' : ''}"><span>${escapeHtml(details.join(' · '))}</span></div>`
      : '';

    return `
    <div class="intel-card gate-card st-${cp.state}">
      <div class="card-head">
        <span class="card-title">${cp.name}</span>
      </div>
      <div style="font-family:var(--font-mono);font-size:10px;color:#ECE6D8;margin-bottom:4px;">${cp.dailyFlow}</div>
      <div style="font-size:11px;color:#A9B0C2;">${cp.desc}</div>
      <div class="gate-controls">
        ${['open', 'contested', 'blockaded'].map(st => `
          <button class="gate-btn state-${st}${cp.state === st ? ' active' : ''}" data-gate="${cp.id}" data-state="${st}">
            ${st}
          </button>
        `).join('')}
      </div>
      ${signal}
    </div>`;
  };

  const sea = CHOKEPOINTS.filter(cp => cp.kind !== 'border');
  const land = CHOKEPOINTS.filter(cp => cp.kind === 'border');
  const regions = [...new Set(land.map(cp => cp.region || 'Other'))];
  document.getElementById('chokepointList').innerHTML =
    sea.map(gateCard).join('') +
    regions.map(r => `<div class="bloc-group-label" style="margin:6px 0 0;">Inland corridor gates (${r})</div>` +
      land.filter(cp => (cp.region || 'Other') === r).map(gateCard).join('')).join('');

  renderIntel();

  // 5C. Blocs
  document.getElementById('blocGrid').innerHTML = BLOC_GROUPS.map(g => `
    <div class="bloc-group-label">${g.label}</div>
    ${BLOCS.filter(b => b.group === g.id).map(b => {
      const modelled = b.members.filter(iso => NATIONS[iso]).length;
      return `
      <button class="bloc-btn ${state.activeBloc === b.id ? 'active' : ''}" data-bloc="${b.id}">
        <div style="font-family:var(--font-mono);font-weight:700;font-size:11.5px;color:${b.color};">${b.id}</div>
        <div style="font-size:10px;color:#A9B0C2;">${b.type}</div>
        <div class="prov-tag" style="margin:2px 0 0;">${modelled}/${b.members.length} modelled</div>
      </button>`;
    }).join('')}
  `).join('');

  const activeBlocObj = BLOCS.find(b => b.id === state.activeBloc);
  if (activeBlocObj) {
    const members = activeBlocObj.members.map(iso => NATIONS[iso]).filter(Boolean);
    const withGdp = members.filter(n => n.gdpNominal != null);
    const gdpSum = withGdp.reduce((s, n) => s + n.gdpNominal, 0);
    const chips = activeBlocObj.members.map(iso => NATIONS[iso]
      ? `<span class="member-chip">${iso}</span>`
      : `<span class="member-chip off" title="Not modelled yet">${iso}</span>`).join('');
    document.getElementById('blocTelemetry').innerHTML = `
      <div class="intel-card" style="border-color:${activeBlocObj.color};margin-bottom:10px;">
        <div class="card-title">${activeBlocObj.name}</div>
        <div style="font-family:var(--font-mono);font-size:11px;color:${activeBlocObj.color};margin-top:3px;">
          Combined GDP (modelled members): ${withGdp.length ? fmt.trillions(gdpSum) : '—'}
          <span class="prov-tag">${withGdp.length}/${activeBlocObj.members.length} members with data</span>
        </div>
        ${activeBlocObj.note ? `<div class="helper-copy" style="margin:5px 0 0;">${activeBlocObj.note}</div>` : ''}
        <div class="member-chips">${chips}</div>
      </div>`;
  } else {
    document.getElementById('blocTelemetry').innerHTML =
      `<div class="helper-copy">Tap any alliance or economic community below to highlight member nodes on the globe.</div>`;
  }

  syncMobileMirrorIfActive('wargame');
  syncMobileMirrorIfActive('conflicts');
}

// ----------------------------------------------------------------------------
// 6. AUTONOMOUS KINEMATIC AIS & NAVAL TRANSPONDER LOOP
// ----------------------------------------------------------------------------
function initAutonomousVessels() {
  state.autonomousVessels = VESSEL_MANIFEST.map(spec => {
    const v = { ...spec, waypoints: [], cumNM: [0], totalNM: 0, distNM: 0, lastTip: 0 };
    v.marker = L.marker([GRAPH_NODES[v.orig].lat, GRAPH_NODES[v.orig].lng], {
      icon: L.divIcon({
        className: '',
        html: `<div class="vessel-marker ${v.type === 'naval' ? 'naval' : 'merchant'}"></div>`,
        iconSize: [10, 10],
        iconAnchor: [5, 5]
      })
    }).addTo(state.layers.vessels);
    v.marker.bindTooltip(`<b>${v.name}</b> · Simulated`, { direction: 'top' });
    return v;
  });

  recomputeVesselRoutes();
}

function recomputeVesselRoutes() {
  const gateMap = Object.fromEntries(CHOKEPOINTS.map(c => [c.id, c.state]));
  state.autonomousVessels.forEach(v => {
    const frac = v.totalNM > 0 ? v.distNM / v.totalNM : v.progress;
    const route = computeShortestRoute(v.orig, v.dest, gateMap, {
      modes: ['maritime'],
      excludeGates: v.panama ? [] : ['panama']
    });
    v.severed = !(route.reachable && route.flatWaypoints.length > 1);
    v.waypoints = v.severed ? [[GRAPH_NODES[v.orig].lat, GRAPH_NODES[v.orig].lng]] : route.flatWaypoints;

    v.cumNM = [0];
    for (let i = 1; i < v.waypoints.length; i++) {
      const [a, b] = [v.waypoints[i - 1], v.waypoints[i]];
      v.cumNM.push(v.cumNM[i - 1] + haversineNM(a[0], a[1], b[0], b[1]));
    }
    v.totalNM = v.cumNM[v.cumNM.length - 1];
    v.distNM = frac * v.totalNM;
    if (v.severed) v.marker.setLatLng(v.waypoints[0]);
  });
}

function positionAt(v) {
  let i = 1;
  while (i < v.cumNM.length - 1 && v.cumNM[i] < v.distNM) i++;
  const segLen = Math.max(1e-9, v.cumNM[i] - v.cumNM[i - 1]);
  const t = Math.min(1, Math.max(0, (v.distNM - v.cumNM[i - 1]) / segLen));
  const a = v.waypoints[i - 1], b = v.waypoints[i];
  if (Math.abs(b[1] - a[1]) > 180) return { lat: b[0], lng: b[1], a, b };
  return { lat: a[0] + (b[0] - a[0]) * t, lng: a[1] + (b[1] - a[1]) * t, a, b };
}

function startKinematicLoop() {
  let lastTime = performance.now();
  /* phones: move the ship icons at 10 fps, and not at all mid-pan/pinch.
     Sim time keeps running, so ships catch up the moment the map settles. */
  let lastDraw = 0, mapMoving = false;
  if (PHONE && map) {
    map.on('movestart zoomstart', () => { mapMoving = true; });
    map.on('moveend zoomend', () => { mapMoving = false; });
  }

  function tick(now) {
    const dt = Math.min(0.25, (now - lastTime) / 1000);
    lastTime = now;

    const draw = !PHONE || (!mapMoving && now - lastDraw >= 100);
    if (draw) lastDraw = now;
    if (state.simSpeed > 0) {
      state.autonomousVessels.forEach(v => {
        if (v.severed || v.totalNM <= 0) return;
        v.distNM = (v.distNM + v.kts * SIM_HOURS_PER_SEC * state.simSpeed * dt) % v.totalNM;
        if (!draw) return;
        const p = positionAt(v);
        v.marker.setLatLng([p.lat, p.lng]);
      });
    }

    state.autonomousVessels.forEach(v => {
      if (!v.marker.isTooltipOpen() || now - v.lastTip < TOOLTIP_REFRESH_MS) return;
      v.lastTip = now;
      if (v.severed) {
        v.marker.setTooltipContent(`<b>${v.name}</b> · Simulated<br/>HOLDING — route severed`);
        return;
      }
      const p = positionAt(v);
      const hdg = Math.round(bearingDeg(p.a[0], p.a[1], p.b[0], p.b[1]));
      v.marker.setTooltipContent(`<b>${v.name}</b> · Simulated<br/>HDG ${hdg}°T // ${v.kts} kts`);
    });

    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// ----------------------------------------------------------------------------
// 7. MOBILE SHEET, DESKTOP TABS & DELEGATED EVENT WIRING
// ----------------------------------------------------------------------------
let currentMobilePanel = 'map';

// Gates are either LIVE (they follow ship counts and news, js/live-gates.js) or a SCENARIO (the
// user's own board). A scenario is saved, and live data never changes it.
const liveStateOf = cp => liveGate(cp.id, LIVE_GATE_BASELINE[cp.id] || 'open', { traffic: state.traffic, news: state.osintEvents });

/** In LIVE mode, move every gate to its live state. Returns true if it redrew the views. */
function applyLiveGates() {
  if (state.gateMode !== 'live') return false;
  let changed = false;
  CHOKEPOINTS.forEach(cp => {
    const s = liveStateOf(cp).state;
    if (cp.state !== s) { cp.state = s; changed = true; }
  });
  if (changed) syncAllViews();
  gateNote();
  return changed;
}

/** First change by hand: keep the whole board as it stands, so live updates can't alter the scenario. */
function startScenario() {
  if (state.gateMode === 'scenario') return;
  state.gateMode = 'scenario';
  CHOKEPOINTS.forEach(cp => persistGateState(cp.id, cp.state));
}

function gateNote(lead) {
  const note = document.getElementById('gateRandomNote');
  if (!note) return;
  const scenario = state.gateMode === 'scenario';
  const n = st => CHOKEPOINTS.filter(c => c.state === st).length;
  let title = lead || 'Your scenario';
  let source = 'Choose Reset to discard your changes and restore the default gate settings.';
  if (!scenario) {
    const assisted = CHOKEPOINTS.filter(c => liveStateOf(c).basis !== 'baseline').length;
    title = assisted ? 'Estimated conditions' : 'Manual baseline';
    source = assisted
      ? `Traffic or news informs ${assisted} of ${CHOKEPOINTS.length} gates. Other gates use the manual baseline.`
      : 'These starting conditions are set by hand. Gate changes are simulated.';
  }
  note.classList.toggle('default-gates', !scenario);
  note.innerHTML = `<strong>${escapeHtml(title)}</strong> · ${n('blockaded')} blockaded, ${n('contested')} contested, ${n('open')} open` +
    `<span class="gate-source">${escapeHtml(source)}</span>`;
  note.hidden = false;
}

function setGateState(gateId, newState) {
  const gate = CHOKEPOINTS.find(c => c.id === gateId);
  if (!gate || !['open', 'contested', 'blockaded'].includes(newState)) return;
  startScenario();
  gate.state = newState;
  persistGateState(gate.id, gate.state);
  gateNote();
  syncAllViews();
}

function flyToCard(el) {
  const lat = +el.dataset.cLat, lng = +el.dataset.cLng;
  const z = +el.dataset.cZoom || 6;              /* cards may ask for a closer zoom (add-on sites: 15) */
  if (state.globe3dActive && globe3d) {
    globe3d.flyTo(lat, lng, z);
  } else {
    map.flyTo([lat, lng], z, { duration: 1.1 });
  }
  if (el.dataset.siteId && SITES[el.dataset.siteId]) {
    state.destId = el.dataset.siteId;
    document.getElementById('selDest').value = el.dataset.siteId;
    syncAllViews();
  }
  if (window.innerWidth < 1024) setMobileSnap('split');
}

function initDelegatedClicks() {
  document.addEventListener('click', e => {
    const gateBtn = e.target.closest('.gate-btn, .btn-apply-signal');
    if (gateBtn) { setGateState(gateBtn.dataset.gate, gateBtn.dataset.state); return; }

    const card = e.target.closest('[data-c-lat]');
    if (card && !e.target.closest('a')) { flyToCard(card); return; }

    const bloc = e.target.closest('.bloc-btn');
    if (bloc) {
      state.activeBloc = state.activeBloc === bloc.dataset.bloc ? null : bloc.dataset.bloc;
      renderLeftBladeLists();
      renderNationNodes();
      if (state.globe3dActive) syncGlobe3DOverlays();
    }
  });
}

function setMobileSnap(snapState) {
  const sheet = document.getElementById('mobileSheet');
  sheet.style.height = '';                       /* drop any drag height; the snap CSS takes over */
  sheet.setAttribute('data-snap', snapState);
  document.body.classList.toggle('sheet-open', snapState !== 'collapsed');
  if (snapState === 'collapsed') {               /* keep the dock honest: closed sheet = MAP ONLY */
    currentMobilePanel = 'map';
    document.querySelectorAll('.dock-btn').forEach(b => b.classList.toggle('active', b.dataset.mobPanel === 'map'));
  }
  setTimeout(() => map.invalidateSize(), 300);
}

/* ---------- phone menus: THEATRE ▾ / LAYERS ▾ / SIM ----------
   One menu open at a time (body.menu-<name>); tapping the map or the same
   button closes it. Button labels show the current state so the map can stay
   clear while you still know what's on. */
function closePhoneMenus() {
  document.body.classList.remove('menu-theatre', 'menu-layers', 'menu-sim');
  ['btnPhoneTheatre', 'btnPhoneLayers', 'btnPhoneSim'].forEach(id => {
    const b = document.getElementById(id); if (b) b.setAttribute('aria-expanded', 'false');
  });
}
function showAisAvailability(feed) {
  const chip = document.querySelector('[data-layer="ais"]');
  const available = feed?.status === 'live' && feed.tracked > 0;
  chip.disabled = !available;
  chip.classList.toggle('active', available && map.hasLayer(state.layers.ais));
  chip.textContent = available ? 'Live AIS' : feed?.status === 'starting' ? 'AIS starting' : 'AIS unavailable';
  chip.title = available ? 'Ship positions from aisstream.io' : 'Ship positions require a connected AIS source.';
  updatePhoneMenuLabels();
}

function updatePhoneMenuLabels() {
  const th = document.querySelector('.theater-pill.active');
  const chips = [...document.querySelectorAll('.header-controls .layer-chip[data-layer]:enabled')];
  const on = chips.filter(c => c.classList.contains('active')).length;
  const sp = document.querySelector('.kin-btn.active');
  const set = (id, t) => { const b = document.getElementById(id); if (b) b.textContent = t; };
  set('btnPhoneTheatre', (th ? th.textContent.trim() : 'Theatre') + ' ▾');
  set('btnPhoneLayers', `Layers ${on}/${chips.length} ▾`);
  set('btnPhoneSim', sp ? (sp.dataset.speed === '0' ? 'SIM PAUSED' : `SIM ${sp.textContent.trim()}`) : 'SIM');
}
/* Page zoom (the browser's own magnifier) is separate from map zoom. At normal size the map
   and globe own the pinch, so a stray one doesn't enlarge the page. But the page can still end
   up magnified (iOS does it for small text fields and double taps), and then every pinch must
   belong to the browser, or there is no way back out. css/hud.css and js/globe-3d.js and
   js/flow.js read the page-zoomed class. */
function initPageZoomGuard() {
  const vv = window.visualViewport;
  if (!vv) return;                               /* can't tell: never block the browser's zoom */
  const isZoomed = () => vv.scale > 1.02;
  let zoomed = false, release = false;
  const sync = () => {
    if (isZoomed() === zoomed) return;
    zoomed = !zoomed;
    document.body.classList.toggle('page-zoomed', zoomed);
    ['dragging', 'touchZoom', 'doubleClickZoom'].forEach(k => map[k] && map[k][zoomed ? 'disable' : 'enable']());
  };
  vv.addEventListener('resize', sync);
  window.addEventListener('pageshow', sync);
  sync();
  document.addEventListener('gesturestart', e => { release = isZoomed(); if (!release) e.preventDefault(); }, { passive: false });
  ['gesturechange', 'gestureend'].forEach(t =>
    document.addEventListener(t, e => { if (!release) e.preventDefault(); }, { passive: false }));
}
function initPhoneMenus() {
  if (!PHONE) return;
  initPageZoomGuard();
  const menus = { btnPhoneTheatre: 'menu-theatre', btnPhoneLayers: 'menu-layers', btnPhoneSim: 'menu-sim' };
  Object.entries(menus).forEach(([id, cls]) => {
    const b = document.getElementById(id); if (!b) return;
    b.addEventListener('click', e => {
      e.stopPropagation();
      const opening = !document.body.classList.contains(cls);
      closePhoneMenus();
      if (opening) { document.body.classList.add(cls); b.setAttribute('aria-expanded', 'true'); }
    });
  });
  /* tap anywhere outside an open menu closes it */
  document.addEventListener('pointerdown', e => {
    if (!/menu-(theatre|layers|sim)/.test(document.body.className)) return;
    if (e.target.closest('.theater-strip, .header-controls, .kinematic-bar, .phone-menu-btn, .phone-sim-btn')) return;
    closePhoneMenus();
  }, true);
  /* labels follow every chip / pill / speed change, whoever made it */
  document.addEventListener('click', e => {
    if (e.target.closest('.theater-pill, .layer-chip, .kin-btn')) setTimeout(updatePhoneMenuLabels, 0);
  });
  updatePhoneMenuLabels();
}

/* Drag the sheet's header to resize it: release snaps to the nearest of
   closed / split / full, and a quick flick goes one step in its direction.
   Only the header drags; the content below scrolls and never moves the map. */
function initSheetDrag() {
  const sheet = document.getElementById('mobileSheet'), grab = document.getElementById('sheetGrabber');
  if (!sheet || !grab) return;
  let startY = 0, startH = 0, lastY = 0, lastT = 0, vel = 0, dragging = false;
  /* FULL must stop under the header, or the header covers the drag handle */
  const hud = document.querySelector('.top-command-bar');
  if (hud) {
    const place = () => document.documentElement.style.setProperty('--hud-bottom', Math.round(hud.getBoundingClientRect().bottom + 6) + 'px');
    new ResizeObserver(place).observe(hud); place();
  }
  grab.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;      /* SPLIT / FULL / ✕ stay plain taps */
    e.preventDefault();                          /* no text selection while dragging */
    dragging = true; startY = lastY = e.clientY; lastT = performance.now(); vel = 0;
    startH = sheet.getBoundingClientRect().height;
    sheet.style.transition = 'none';
    grab.setPointerCapture(e.pointerId);
  });
  grab.addEventListener('pointermove', e => {
    if (!dragging) return;
    const now = performance.now();
    vel = (e.clientY - lastY) / Math.max(1, now - lastT);   /* px/ms, + = downward */
    lastY = e.clientY; lastT = now;
    const hudB = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hud-bottom')) || 0;
    const maxH = document.getElementById('mobileDock').getBoundingClientRect().top - hudB;
    const h = Math.min(maxH, Math.max(0, startH - (e.clientY - startY)));
    sheet.style.height = h + 'px';
  });
  const end = () => {
    if (!dragging) return;
    dragging = false; sheet.style.transition = '';
    const frac = sheet.getBoundingClientRect().height / document.getElementById('mobileDock').getBoundingClientRect().top;
    const order = ['collapsed', 'split', 'full'];
    const pos = frac < 0.22 ? 0 : frac < 0.65 ? 1 : 2;       /* where the finger left it */
    const cur = order.indexOf(sheet.getAttribute('data-snap'));
    let idx = pos;
    if (vel > 0.6) idx = Math.max(0, Math.min(cur - 1, pos));        /* flick down: at least one step */
    else if (vel < -0.6) idx = Math.min(2, Math.max(cur + 1, pos));  /* flick up: at least one step */
    setMobileSnap(order[idx]);
  };
  grab.addEventListener('pointerup', end);
  grab.addEventListener('pointercancel', end);
}

function openMobilePanel(panelKey, snap = 'split') {
  currentMobilePanel = panelKey;
  document.querySelectorAll('.dock-btn').forEach(b => b.classList.toggle('active', b.dataset.mobPanel === panelKey));

  if (panelKey === 'map') {
    setMobileSnap('collapsed');
    return;
  }

  const titles = {
    chemistry: 'Corridor chemistry',
    wargame: 'War-game gates',
    dossier: 'Nation dossier',
    market: 'Market impact',
    conflicts: 'Flashpoints & reports',
    blocs: 'Alliances & economic blocs'
  };
  document.getElementById('mobileSheetTitle').textContent = titles[panelKey] || ADDON_PANEL_TITLES[panelKey] || 'BASILISK';
  hostPanelInSheet(panelKey);
  setMobileSnap(snap);
}

const MOBILE_PANELS = {
  chemistry: 'view-chemistry', wargame: 'view-wargame', dossier: 'view-dossier', market: 'view-market',
  conflicts: 'view-conflicts', blocs: 'view-blocs'
};
const panelHome = {};
let hostedPanel = null;

function returnHostedPanel() {
  if (!hostedPanel) return;
  const el = document.getElementById(hostedPanel);
  const home = panelHome[hostedPanel];
  home.parent.insertBefore(el, home.next);
  hostedPanel = null;
}

function hostPanelInSheet(panelKey) {
  const id = MOBILE_PANELS[panelKey];
  if (!id || hostedPanel === id) return;
  returnHostedPanel();
  const el = document.getElementById(id);
  if (!panelHome[id]) panelHome[id] = { parent: el.parentNode, next: el.nextSibling };
  document.getElementById('mobileSheetContent').appendChild(el);
  hostedPanel = id;
}

function syncMobileMirrorIfActive() {}

window.addEventListener('resize', () => {
  if (window.innerWidth >= 1024) returnHostedPanel();
});

function switchBladeTab(side, tabId) {
  const blade = document.getElementById(side === 'left' ? 'bladeLeft' : 'bladeRight');
  blade.querySelectorAll('.blade-tab').forEach(t => t.classList.toggle('active', t.dataset[`${side}Tab`] === tabId));
  blade.querySelectorAll('.blade-body').forEach(b => b.classList.toggle('active', b.id === `view-${tabId}`));
}

function populateEndpointSelectors() {
  const nationOptions = REGIONS.map(region => {
    const list = Object.values(NATIONS)
      .filter(n => n.region === region)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return '';
    return `<optgroup label="${region}">${list
      .map(n => `<option value="${escapeHtml(n.id)}">[${escapeHtml(n.id)}] ${escapeHtml(n.name)} (${fmt.trillions(n.gdpNominal)})</option>`)
      .join('')}</optgroup>`;
  }).join('');

  const selOrig = document.getElementById('selOrigin');
  const selDest = document.getElementById('selDest');
  const selDos = document.getElementById('selDossierNation');

  const own = Object.values(SITES).filter(s => !s.addon);
  const siteOptions = (own.length
    ? `<optgroup label="Sovereign Nodes & Saved Sites">${own.map(s => `<option value="${escapeHtml(s.id)}">◆ ${escapeHtml(s.name)}</option>`).join('')}</optgroup>`
    : '') + Object.entries(ADDON_SITE_GROUPS).map(([group, glyph]) => {
      const list = Object.values(SITES).filter(s => s.addon === group);
      return list.length
        ? `<optgroup label="${escapeHtml(group)}">${list.map(s => `<option value="${escapeHtml(s.id)}">${glyph} ${escapeHtml(s.name)}</option>`).join('')}</optgroup>`
        : '';
    }).join('');
  selOrig.innerHTML = siteOptions + nationOptions;
  selDest.innerHTML = siteOptions + nationOptions;
  if (!selDos.innerHTML) selDos.innerHTML = nationOptions;

  for (const option of selOrig.options) option.disabled = option.value === state.destId;
  for (const option of selDest.options) option.disabled = option.value === state.originId;
  selOrig.value = state.originId;
  selDest.value = state.destId;
  selDos.value = state.dossierId;
}

let previousPair;
function syncAllViews() {
  // Selections may come from the map, a site, a preset or an add-on.
  const duplicate = state.originId === state.destId;
  if (duplicate && previousPair) [state.originId, state.destId] = previousPair;
  previousPair = [state.originId, state.destId];
  const warning = document.getElementById('pairWarning');
  if (duplicate) warning.textContent = 'Choose two different locations. Previous route kept.';
  else warning.textContent = '';
  populateEndpointSelectors();
  renderBackgroundCorridors();
  renderChokepointMarkers();
  renderNationNodes();
  renderLeftBladeLists();
  renderChemistryAndRoute();
  renderMarketImpact();
  recomputeVesselRoutes();
  addonHooks.sync.forEach(fn => { try { fn(); } catch (e) { console.warn('[BASILISK] add-on sync hook failed:', e); } });
}

// ----------------------------------------------------------------------------
// 8. BOOTSTRAP APPLICATION & LIVE FEED / SOVEREIGN MODAL WIRING
// ----------------------------------------------------------------------------
function initUIControls() {
  populateEndpointSelectors();

  const selOrig = document.getElementById('selOrigin');
  const selDest = document.getElementById('selDest');
  const selDos = document.getElementById('selDossierNation');

  selOrig.addEventListener('change', e => { state.originId = e.target.value; syncAllViews(); });
  selDest.addEventListener('change', e => { state.destId = e.target.value; syncAllViews(); });
  selDos.addEventListener('change', e => { state.dossierId = e.target.value; renderDossier(); renderNationNodes(); });

  document.getElementById('btnSwapPair').addEventListener('click', () => {
    [state.originId, state.destId] = [state.destId, state.originId];
    selOrig.value = state.originId;
    selDest.value = state.destId;
    syncAllViews();
  });

  document.getElementById('btnRandomPair').addEventListener('click', () => {
    const ids = [...Object.keys(NATIONS), ...Object.keys(SITES)];
    const pick = () => ids[Math.floor(Math.random() * ids.length)];
    let o = pick(), d = pick();
    while (d === o) d = pick();
    state.originId = o;
    state.destId = d;
    selOrig.value = o;
    selDest.value = d;
    syncAllViews();
  });

  const fold = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const searchEl = document.getElementById('dossierSearch');
  const resultsEl = document.getElementById('dossierResults');
  const pickDossier = id => {
    state.dossierId = id;
    selDos.value = id;
    searchEl.value = '';
    resultsEl.hidden = true;
    renderDossier();
    renderNationNodes();
  };
  searchEl.placeholder = `Search ${Object.keys(NATIONS).length} nations (name or code)`;
  searchEl.addEventListener('input', () => {
    const q = fold(searchEl.value.trim());
    if (!q) { resultsEl.hidden = true; resultsEl.innerHTML = ''; return; }
    const hits = Object.values(NATIONS)
      .map(n => {
        const name = fold(n.name);
        const rank = n.id.toLowerCase() === q || n.iso2 === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : -1;
        return { n, rank };
      })
      .filter(h => h.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.n.name.localeCompare(b.n.name))
      .slice(0, 8);
    resultsEl.innerHTML = hits.length
      ? hits.map(({ n }) => `<button type="button" class="search-hit" data-id="${n.id}">${flagImg(n.iso2)} <b>${n.id}</b> ${escapeHtml(n.name)} <span>${escapeHtml(n.region)}</span></button>`).join('')
      : '<div class="search-empty">No nation matches.</div>';
    resultsEl.hidden = false;
  });
  searchEl.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const first = resultsEl.querySelector('.search-hit');
      if (first) pickDossier(first.dataset.id);
    } else if (e.key === 'Escape') {
      searchEl.value = '';
      resultsEl.hidden = true;
    }
  });
  resultsEl.addEventListener('click', e => {
    const hit = e.target.closest('.search-hit');
    if (hit) pickDossier(hit.dataset.id);
  });

  const PRESETS_SHOWN = 6;
  const presetBar = document.getElementById('presetBar');
  let presetsOpen = false;
  try { presetsOpen = localStorage.getItem('stratcom.presetsOpen') === '1'; } catch (e) {}
  const renderPresets = () => {
    const list = presetsOpen ? PRESET_PAIRS : PRESET_PAIRS.slice(0, PRESETS_SHOWN);
    const hidden = PRESET_PAIRS.length - PRESETS_SHOWN;
    presetBar.innerHTML =
      `<div class="preset-head"><span>QUICK SCENARIOS · ${PRESET_PAIRS.length}</span>` +
      (hidden > 0 ? `<button class="preset-toggle" type="button">${presetsOpen ? 'COLLAPSE ▴' : `+${hidden} MORE ▾`}</button>` : '') +
      `</div>` +
      list.map(p => `<button class="preset-chip" data-o="${p.orig}" data-d="${p.dest}">${p.label}</button>`).join('');
  };
  renderPresets();
  presetBar.addEventListener('click', e => {
    if (e.target.closest('.preset-toggle')) {
      presetsOpen = !presetsOpen;
      try { localStorage.setItem('stratcom.presetsOpen', presetsOpen ? '1' : '0'); } catch (err) {}
      renderPresets();
      return;
    }
    const chip = e.target.closest('.preset-chip');
    if (!chip) return;
    state.originId = chip.dataset.o;
    state.destId = chip.dataset.d;
    selOrig.value = state.originId;
    selDest.value = state.destId;
    syncAllViews();
  });

  // 7A. ALL OPEN: peacetime counterfactual. Persisted explicitly so a reload
  //     shows the same thing instead of silently falling back to the baseline.
  document.getElementById('btnResetGates').addEventListener('click', () => {
    state.gateMode = 'scenario';
    CHOKEPOINTS.forEach(c => { c.state = 'open'; persistGateState(c.id, 'open'); });
    gateNote('All open scenario');
    syncAllViews();
  });

  // 7B. Reset: clear the scenario and reapply the available gate sources.
  document.getElementById('btnLiveGates').addEventListener('click', async () => {
    await resetPersistedGates();
    state.gateMode = 'live';
    if (!applyLiveGates()) syncAllViews();
  });

  document.getElementById('btnRandomGates').addEventListener('click', () => {
    const roll = () => { const r = Math.random(); return r < 0.55 ? 'open' : r < 0.85 ? 'contested' : 'blockaded'; };
    let states;
    do { states = CHOKEPOINTS.map(roll); } while (states.every(st => st === 'open'));
    state.gateMode = 'scenario';
    CHOKEPOINTS.forEach((c, i) => { c.state = states[i]; persistGateState(c.id, c.state); });
    gateNote('Random scenario');
    syncAllViews();
  });

  document.querySelectorAll('[data-left-tab]').forEach(btn =>
    btn.addEventListener('click', () => switchBladeTab('left', btn.dataset.leftTab))
  );
  document.querySelectorAll('[data-right-tab]').forEach(btn =>
    btn.addEventListener('click', () => switchBladeTab('right', btn.dataset.rightTab))
  );

  initPhoneMenus();

  document.querySelectorAll('.theater-pill').forEach(bindTheaterPill);

  document.querySelectorAll('.layer-chip[data-layer]').forEach(bindLayerChip);

  // 8B. Basemap & 3D Google-Earth Switchers (SAT MAP + 3D EARTH)
  const hudBtn = document.getElementById('btnToggleHUD');
  const satBtn = document.createElement('button');
  satBtn.className = 'layer-chip';
  satBtn.textContent = 'Sat map';
  satBtn.title = 'Switch the basemap between the dark chart and satellite imagery (2D map and 3D globe)';
  hudBtn.parentNode.insertBefore(satBtn, hudBtn);

  const globeBtn = document.createElement('button');
  globeBtn.className = 'layer-chip';
  globeBtn.textContent = '3D Earth';
  globeBtn.title = 'Toggle the 3D globe. It uses the same symbols as the 2D map; SAT MAP switches its base to imagery';
  hudBtn.parentNode.insertBefore(globeBtn, hudBtn);

  satBtn.addEventListener('click', () => {
    if (state.basemapMode === 'dark') {
      map.removeLayer(tileLayers.dark);
      tileLayers.sat.addTo(map);
      state.basemapMode = 'sat';
      satBtn.classList.add('active');
      if (globe3d) globe3d.setBasemap('sat');
    } else {
      map.removeLayer(tileLayers.sat);
      tileLayers.dark.addTo(map);
      state.basemapMode = 'dark';
      satBtn.classList.remove('active');
      if (globe3d) globe3d.setBasemap('dark');
    }
  });

  globeBtn.addEventListener('click', () => toggleGlobe3D(globeBtn));

  hudBtn.addEventListener('click', e => {
    document.body.classList.toggle('hud-hidden');
    e.currentTarget.classList.toggle('active');
  });

  // 8B-2. Live Feed & Sovereign Node Uploader Modal Wiring
  const modalBackdrop = document.getElementById('feedModalBackdrop');
  const openModal = () => { modalBackdrop.hidden = false; };
  const closeModal = () => {
    modalBackdrop.hidden = true;
    document.getElementById('rssFeedback').textContent = '';
  };

  document.getElementById('btnOpenFeedModal').addEventListener('click', openModal);
  document.getElementById('btnAddFeedInline').addEventListener('click', openModal);
  document.getElementById('btnCloseFeedModal').addEventListener('click', closeModal);
  document.getElementById('btnForceSyncOsint').addEventListener('click', async () => {
    const btn = document.getElementById('btnForceSyncOsint');
    btn.disabled = true;
    try { await liveFeeds?.refresh(); } finally { btn.disabled = false; }
  });

  document.querySelectorAll('[data-mod-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('[data-mod-tab]').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const key = tab.dataset.modTab;
      ['sovereign', 'rss', 'file'].forEach(k => {
        document.getElementById(`mod-pane-${k}`).hidden = k !== key;
      });
    });
  });

  document.getElementById('btnSaveSovereignSite').addEventListener('click', async () => {
    const name = document.getElementById('sovName').value.trim() || 'Sovereign Command Node';
    const host = (document.getElementById('sovHost').value.trim() || 'USA').toUpperCase();
    const lat = parseFloat(document.getElementById('sovLat').value);
    const lng = parseFloat(document.getElementById('sovLng').value);
    const streamUrl = document.getElementById('sovStream').value.trim();
    const notes = document.getElementById('sovNotes').value.trim();
    if (isNaN(lat) || isNaN(lng)) return;

    const siteSpec = { id: `SOV_${Date.now()}`, name, host, lat, lng, streamUrl, notes };
    const created = registerSovereignSiteInMesh(siteSpec);
    await saveSovereignSite(siteSpec);

    state.originId = created.id;
    syncAllViews();
    closeModal();
    map.flyTo([lat, lng], 7, { duration: 1.2 });
  });

  const saveRss = document.getElementById('btnSaveRssFeed');
  saveRss.addEventListener('click', async () => {
    if (state.hosted || document.querySelector('[data-mod-tab="rss"]').hidden) return;
    const input = id => document.getElementById(id).value.trim();
    const feedback = document.getElementById('rssFeedback');
    const lat = coordinate(input('rssLat') || '38.91', 90);
    const lng = coordinate(input('rssLng') || '-77.04', 180);
    const url = input('rssUrl');
    feedback.classList.add('error');
    if (lat == null || lng == null || ['rssLat', 'rssLng'].some(id => document.getElementById(id).validity.badInput) || !/^https?:\/\//i.test(url) || !document.getElementById('rssUrl').checkValidity()) {
      feedback.textContent = 'Enter an HTTP or HTTPS address and valid coordinates.';
      return;
    }
    saveRss.disabled = true;
    feedback.textContent = 'Saving subscription…';
    try {
      const result = await subscribeCustomRssFeed({
        source_name: `[${input('rssCategory')}] ${input('rssName') || 'CUSTOM OSINT WIRE'}`,
        url, default_lat: lat, default_lng: lng
      });
      if (result?.ok !== true) {
        feedback.textContent = 'Subscription unconfirmed. Check the feed address and server connection.';
        return;
      }
      feedback.classList.remove('error');
      feedback.textContent = 'Subscription saved. Check Intel for matching reports.';
      document.getElementById('rssUrl').value = '';
      liveFeeds?.refresh();
    } finally { saveRss.disabled = false; }
  });

  const fileInput = document.getElementById('feedFileInput');
  const plot = document.getElementById('btnUploadFeedFile');
  const feedback = document.getElementById('importFeedback');
  let preview = null;
  function resetPreview() {
    preview = null;
    plot.textContent = 'Preview points';
    feedback.textContent = '';
    feedback.classList.remove('error');
  }
  fileInput.addEventListener('change', resetPreview);
  plot.addEventListener('click', async () => {
    const file = fileInput.files?.[0];
    plot.disabled = true;
    try {
      if (!file) throw new Error('Select a CSV or GeoJSON file first.');
      if (!preview) {
        const text = await file.text();
        if (file !== fileInput.files[0]) return;
        let geo;
        if (/\.(geo)?json$/i.test(file.name)) {
          geo = JSON.parse(text);
          if (addonHooks.upload.some(fn => { try { return fn(geo, file) === true; } catch (e) { console.warn('[BASILISK] add-on upload hook failed:', e); return false; } })) {
            fileInput.value = '';
            resetPreview();
            closeModal();
            return;
          }
        } else if (!/\.csv$/i.test(file.name)) throw new Error('Choose a CSV, JSON or GeoJSON file.');
        const { points, invalid } = parsePoints(file.name, text, geo);
        const skipped = invalid.length ? ` Skipped ${invalid.length} invalid records (${invalid.slice(0, 6).join(', ')}${invalid.length > 6 ? '…' : ''}). Check coordinates, columns and point geometry.` : '';
        if (!points.length) throw new Error('No valid points found.' + skipped);
        preview = points;
        feedback.classList.toggle('error', invalid.length > 0);
        feedback.textContent = `${points.length} ready. ${points.slice(0, 3).map(p => `${p.title} (${p.lat}, ${p.lng})`).join(' · ')}${skipped} Session only.`;
        plot.textContent = `Plot ${points.length} ${points.length === 1 ? 'point' : 'points'}`;
        return;
      }
      const [first] = preview;
      state.uploads = [...preview, ...state.uploads];
      renderConflicts();
      renderIntel();
      switchBladeTab('left', 'conflicts');
      map.flyTo([first.lat, first.lng], 5, { duration: 1.1 });
      fileInput.value = '';
      resetPreview();
      closeModal();
    } catch (e) {
      feedback.classList.add('error');
      feedback.textContent = e instanceof SyntaxError ? 'Invalid JSON. Check the file format and try again.' : e.message;
    } finally { plot.disabled = false; }
  });

  // 8B2. Clear view: the BASILISK title hides every bar and panel so the whole map shows
  //      (for working on the map or taking screenshots). Click it again, or press Esc, to restore.
  const brandBtn = document.getElementById('brandTitle');
  const setClearView = on => {
    document.body.classList.toggle('clean-view', on);
    brandBtn?.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  brandBtn?.addEventListener('click', () => setClearView(!document.body.classList.contains('clean-view')));
  brandBtn?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); brandBtn.click(); }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('clean-view')) setClearView(false);
  });

  // 8C. Kinematic bar
  document.querySelectorAll('.kin-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.kin-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.simSpeed = +btn.dataset.speed;
    });
  });

  document.getElementById('selVesselKts').addEventListener('change', e => {
    state.vesselKts = +e.target.value;
    renderChemistryAndRoute();
    renderMarketImpact();
  });

  // 8D. Mobile dock & snap controls
  document.querySelectorAll('.dock-btn').forEach(btn => {
    btn.addEventListener('click', () => openMobilePanel(btn.dataset.mobPanel, 'split'));
  });
  initSheetDrag();
  document.querySelectorAll('.snap-btn').forEach(btn => {
    btn.addEventListener('click', () => setMobileSnap(btn.dataset.targetSnap));
  });

  setInterval(() => {
    /* Date-time group: day, hour, minute, Z (UTC), month, two-digit year, e.g. 112213ZNOV26 */
    const d = new Date();
    const p2 = n => String(n).padStart(2, '0');
    const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getUTCMonth()];
    const dtg = `${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z${mon}${String(d.getUTCFullYear()).slice(2)}`;
    document.getElementById('sysClock').innerHTML =
      `DTG <b>${dtg}</b>&ensp;${d.toISOString().slice(11, 19)}Z&ensp;Router active`;
  }, 1000);
}

// 8E. ADD-ON HOST
// Optional modules listed by GET /api/addons (served from the gitignored private/web folder).
// Each exports register(host) and touches Basilisk only through `host`, so the console runs
// the same with or without them. Used by the private add-ons.
const addonHooks = { sync: [], upload: [], search: [] };
const ADDON_SITE_GROUPS = {};   // group label -> glyph, for the origin / destination lists
const ADDON_KEYS = {};          // single key -> { label, run }, read by js/ux.js
const ADDON_PANEL_TITLES = {};
const addonGlobe = {};          // key -> overlay spec for the 3D globe (pushed when the globe exists)

function pushAddonGlobe(key) {
  if (!globe3d || !addonGlobe[key]) return;
  const lg = state.layers[key];
  globe3d.setOverlay(key, addonGlobe[key], !lg || map.hasLayer(lg));
}

function bindTheaterPill(btn) {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.theater-pill').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    if (PHONE) closePhoneMenus();              /* picking a theatre closes the menu */
    const lat = +btn.dataset.lat, lng = +btn.dataset.lng, z = +btn.dataset.z;
    if (state.globe3dActive && globe3d) {
      globe3d.flyTo(lat, lng, z);
    } else {
      map.flyTo([lat, lng], z, { duration: 1.2 });
    }
  });
}

function bindLayerChip(chip) {
  chip.addEventListener('click', () => {
    const key = chip.dataset.layer;
    const lg = state.layers[key];
    if (globe3d) globe3d.setLayerVisible(key, !map.hasLayer(lg));
    if (map.hasLayer(lg)) {
      map.removeLayer(lg);
      chip.classList.remove('active');
    } else {
      map.addLayer(lg);
      chip.classList.add('active');
    }
  });
}

const addonHost = {
  L, state, escapeHtml, ago,
  get map() { return map; },
  sync: () => syncAllViews(),
  /** Ship counts per gate: [{ gate, name, vs_normal, through }]. They drive the LIVE gate states. */
  setTraffic: list => { state.traffic = list || []; if (!applyLiveGates()) renderLeftBladeLists(); },
  switchTab: key => switchBladeTab('left', key),
  flyTo: (lat, lng, z) => (state.globe3dActive && globe3d ? globe3d.flyTo(lat, lng, z) : map.flyTo([lat, lng], z, { duration: 1.3 })),

  /** A toggleable map layer with its own chip in the layer bar. Returns the L.layerGroup. */
  addLayer(key, { label, title = '', active = true } = {}) {
    const lg = state.layers[key] = L.layerGroup();
    if (active) lg.addTo(map);
    const chips = [...document.querySelectorAll('.header-controls .layer-chip[data-layer]')];
    const chip = document.createElement('button');
    chip.className = `layer-chip${active ? ' active' : ''}`;
    chip.dataset.layer = key;
    chip.title = title;
    chip.textContent = label || key.toUpperCase();
    chips[chips.length - 1].after(chip);
    bindLayerChip(chip);
    updatePhoneMenuLabels();
    return lg;
  },

  /** A left-blade tab + body, mirrored in the phone dock. Returns { body, actions }. */
  addPanel({ key, tab, title, icon = '◆', html = '' }) {
    const blade = document.getElementById('bladeLeft');
    const btn = document.createElement('button');
    btn.className = 'blade-tab';
    btn.dataset.leftTab = key;
    btn.textContent = tab;
    blade.querySelector('.blade-tabs').appendChild(btn);
    btn.addEventListener('click', () => switchBladeTab('left', key));

    const body = document.createElement('div');
    body.className = 'blade-body';
    body.id = `view-${key}`;
    body.innerHTML = `<div class="section-banner"><span>${escapeHtml(title)}</span><span class="banner-actions"></span></div>${html}`;
    const bodies = blade.querySelectorAll('.blade-body');
    bodies[bodies.length - 1].after(body);

    const dock = document.createElement('button');
    dock.className = 'dock-btn';
    dock.dataset.mobPanel = key;
    dock.innerHTML = `<span class="dock-ico">${icon}</span><span>${escapeHtml(tab)}</span>`;
    const dockEl = document.getElementById('mobileDock');
    dockEl.appendChild(dock);
    dockEl.style.gridTemplateColumns = `repeat(${dockEl.children.length}, minmax(0, 1fr))`;   /* every dock button on one row */
    dock.addEventListener('click', () => openMobilePanel(key, 'split'));

    ADDON_PANEL_TITLES[key] = title;
    MOBILE_PANELS[key] = body.id;
    return { body, actions: body.querySelector('.banner-actions') };
  },

  onSync: fn => addonHooks.sync.push(fn),
  onUpload: fn => addonHooks.upload.push(fn),       // fn(data, file) -> true if it handled the file
  onSearch: fn => addonHooks.search.push(fn),       // fn() -> [{ kind, ic, title, sub, run, weight }] for the palette
  /** A keyboard shortcut (one key, not one the console already uses). */
  addKey(key, label, run) { if (!ADDON_KEYS[key]) ADDON_KEYS[key] = { label, run }; },

  /** A theatre preset pill in the header (fly-to button). */
  addTheater({ label, lat, lng, z = 5 }) {
    const pill = document.createElement('button');
    pill.className = 'theater-pill';
    Object.assign(pill.dataset, { lat, lng, z });
    pill.textContent = label;
    document.querySelector('.theater-pill:last-of-type').after(pill);
    bindTheaterPill(pill);
    return pill;
  },

  /** Sites wired into the routing mesh: [{ id, name, host, lat, lng, hub, notes, ...extra }].
   *  They are listed under `group` in the origin / destination selectors, drawn by the add-on's own
   *  layer (not as saved sites), and keep any extra fields the add-on gives them. */
  addSites(list, { group, glyph = '◇' }) {
    ADDON_SITE_GROUPS[group] = glyph;
    list.forEach(({ id, name, host, lat, lng, hub, notes, ...extra }) => {
      registerSovereignSiteInMesh({ id, name, host: host || 'USA', lat, lng, hub, notes });
      Object.assign(SITES[id], extra, { sovereign: false, addon: group });
    });
  },
  /** The router's answer for one corridor under the live gate states (read-only). */
  evaluateRoute: (originId, destId) => evaluateCorridorChemistry(originId, destId, CHOKEPOINTS, state.vesselKts),
  /** Make a corridor the active one and show it in Corridor chemistry. */
  showRoute(originId, destId) {
    state.originId = originId;
    state.destId = destId;
    switchBladeTab('right', 'chemistry');
    syncAllViews();
  },
  sites: SITES, nodes: GRAPH_NODES, chokepoints: CHOKEPOINTS, conflicts: CONFLICTS,

  /** Draw (or redraw) an overlay on the 3D globe; see StratcomGlobe3D.setOverlay for the spec. */
  globeOverlay(key, spec) { addonGlobe[key] = spec; pushAddonGlobe(key); },
  globeActive: () => !!state.globe3dActive,

  /** Add a group to the Legend: { symbols: { title, rows: [[sampleHtml, text]] }, terms: { title, items: [[term, alt, text, where]] } } */
  addLegend(group) {
    if (window.STRATCOM_LEGEND?.addGroup) window.STRATCOM_LEGEND.addGroup(group);
    else (window.STRATCOM_LEGEND_QUEUE = window.STRATCOM_LEGEND_QUEUE || []).push(group);
  }
};

let liveFeeds = null;

async function loadAddons() {
  let modules = [];
  try {
    const res = await fetch('/api/addons');
    if (res.ok) modules = (await res.json()).modules || [];
  } catch (_) { /* older server or offline: no add-ons */ }
  for (const url of modules) {
    try {
      const mod = await import(url);
      if (typeof mod.register === 'function') await mod.register(addonHost);
    } catch (e) {
      console.warn(`[BASILISK] add-on ${url} failed to load:`, e);
    }
  }
}

// 8F. Startup sequence
window.addEventListener('DOMContentLoaded', async () => {
  checkModuleBuilds();
  macroStatus = await loadNationMacro(NATIONS);

  // Load any saved Sovereign Nodes (or seed a demo HQ node by default)
  const savedSites = await fetchSovereignSites();
  if (savedSites.length === 0) {
    registerSovereignSiteInMesh({
      id: 'SOV_DEMO_HQ',
      name: 'Example HQ (Demo Node)',
      host: 'USA',
      lat: 38.9072,
      lng: -77.0369,
      streamUrl: '',
      notes: 'Demo node - replace with your own site'
    });
  } else {
    savedSites.forEach(s => registerSovereignSiteInMesh(s));
  }

  initMap();
  initUIControls();
  initDelegatedClicks();

  const savedGates = await fetchPersistedGates();
  state.gateMode = Object.keys(savedGates).length ? 'scenario' : 'live';
  CHOKEPOINTS.forEach(cp => {
    if (['open', 'contested', 'blockaded'].includes(savedGates[cp.id])) cp.state = savedGates[cp.id];
  });
  gateNote();

  renderConflicts();
  initAutonomousVessels();
  syncAllViews();
  renderDossier();
  startKinematicLoop();
  loadMarketAnalogs();
  // v5 experience layer (js/ux.js): command palette, intro, keys. It only gets the map and read-only
  // lookups; every action it takes goes through the same buttons and functions the HUD uses.
  window.dispatchEvent(new CustomEvent('stratcom:ready', { detail: {
    gateSource: () => state.gateMode === 'scenario' ? 'Your scenario' :
      CHOKEPOINTS.some(cp => liveStateOf(cp).basis !== 'baseline') ? 'Estimated conditions' : 'Manual baseline',
    map, chokepoints: CHOKEPOINTS, nations: Object.values(NATIONS),
    /* add-ons extend the palette and the keys (addonHost.onSearch / addKey); read when used */
    searchItems: () => addonHooks.search.flatMap(fn => { try { return fn() || []; } catch (_) { return []; } }),
    addonKeys: ADDON_KEYS,
    flyTo: (lat, lng, z) => (state.globe3dActive ? globe3d.flyTo(lat, lng, z) : map.flyTo([lat, lng], z, { duration: 1.3 })),
    setGate: (id, st) => setGateState(id, st), openDossier: id => { const n = Object.values(NATIONS).find(x => x.id === id); if (n) openDossierFor(n); },
    switchTab: (side, tab) => switchBladeTab(side, tab),
    globe: () => globe3d, globeActive: () => state.globe3dActive,
    /* v5.1 flow layer (js/flow.js): phone sheet and menus, so Back / Esc / swipe can close them */
    phone: PHONE, setSnap: s => setMobileSnap(s), closeMenus: () => closePhoneMenus(),
    openPanel: (k, s) => openMobilePanel(k, s)
  } }));
  liveFeeds = initLiveFeeds({
    map,
    layers: { gdelt: state.layers.gdelt, ais: state.layers.ais },
    syncOsint: force => syncLiveOsintWire(force),
    onHosted: () => {
      state.hosted = true;
      showAisAvailability(null);
      document.querySelector('[data-mod-tab="rss"]').hidden = true;
      gateNote();
    },
    onAis: showAisAvailability,
    onReports: (points, status) => {
      state.gdeltPoints = points;
      state.feedStatus = status;
      renderIntel();
    },
    stripEl: document.getElementById('liveStrip')
  });
  loadAddons();
});
