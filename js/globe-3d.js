// ============================================================================
// LAYER 4D: THREE.JS 3D GEODESIC GLOBE (v4.6 console symbology)
// Same symbols as the 2D map: shape carries the category, colour carries the
// state. Point symbols are camera-facing sprites drawn at a fixed pixel size.
// ============================================================================
import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { nationTip, flashTip, dispatchTip, gateTip, siteTip } from './tooltips.js?v=4.6.5';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const R = 100;
// Point markers keep a constant on-screen size: world size scales with the camera's height
// above the surface, relative to the default view (camDist 285). MARKER_BASE shrinks them
// overall; the clamp stops them vanishing at full zoom or ballooning when zoomed out.
const DEFAULT_ALT = 285 - R;
const MARKER_BASE = 0.6;
const MARKER_CLAMP = [0.05, 1.4];
// Auto-spin (v5.0.1, 7 Dec 2026): the globe turns slowly eastward when left alone, like a
// monitor wall. Any drag, wheel, touch or fly-to pauses it; it resumes after SPIN_IDLE_MS.
// Hovering a symbol (tooltip open) also holds it still so the tooltip can be read.
const SPIN_DEG_PER_SEC = 3.2;           // at the default altitude; slower when zoomed in
const SPIN_MONITOR_DEG_PER_SEC = 1.6;   // monitor mode: a slow drift between theatre stops
const SPIN_IDLE_MS = 8000;
const FLY_MS = 1400;
// Survey zoom (v5.3, 9 Dec 2026): the camera may come down to ~13 km so a few-km add-on
// overlay (survey points) can be read. Below CLOSE_ALT the lifted line layers (graticule, lanes,
// flashpoint rings, route) are hidden: they float tens of km up and would cross the view.
const MIN_DIST = R + 0.2;                 // ~13 km eye altitude
const CLOSE_ALT = 2;                      // ~127 km
const NO_SPIN_ALT = 6;                    // no idle auto-spin below ~380 km: it would drag the survey away
const KM = 1 / 63.71;                     // world units per km on the radius-100 globe
const SPIN_KEY = 'stratcom.globe.spin';

// ----------------------------------------------------------------------------
// 0. CONSOLE PALETTE AND BASEMAP SOURCES (kept in step with css/hud.css)
// ----------------------------------------------------------------------------
const C = {
  cyan: '#ECE6D8', emerald: '#4FB07C', amber: '#E59A3A', crimson: '#E2645C', violet: '#A06DBE',
  ink: '#ECE6D8', panel: 'rgba(10,15,32,0.94)', slate: 'rgba(169,176,194,0.6)', bronze: '#a47b3d', ivory: '#faf6ee'
};
const STATE_COLOR = { open: C.emerald, contested: C.amber, blockaded: C.crimson };
const STATE_TEXT = { open: C.ink, contested: '#E3C98F', blockaded: '#EFA49E' };
const TEX_BASE = 'https://unpkg.com/three-globe@2.31.0/example/img/';
const EARTH_RADIUS_KM = 6371;
const LABEL_FONT = '"Archivo", "Helvetica Neue", Arial, sans-serif';
const GLYPH_RES = 4;                      // canvas pixels per CSS pixel, so symbols stay sharp when zoomed
const COMPACT_GATES_ABOVE = 310;          // camera distance beyond which gate labels collapse to the glyph
const NATION_LABEL_MIN_GDP = 1.0;         // nominal GDP ($T) at which a nation gets an ISO3 label
const COARSE_POINTER = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const SYMBOL_PX_SCALE = COARSE_POINTER ? 1.1 : 1;   // slightly larger symbols on touchscreens

// Dash patterns (world units on a radius-100 globe) for the modes the 2D map draws dashed.
const MODE_LINE = {
  maritime: { color: 0xECE6D8, opacity: 0.22 },
  land:     { color: 0xBC872F, opacity: 0.55, dash: [0.6, 0.9] },
  road:     { color: 0x8C9C3F, opacity: 0.6,  dash: [0.3, 0.75] },
  river:    { color: 0xA06DBE, opacity: 0.65, dash: [1.2, 0.6] },
  pipeline: { color: 0x2EA095, opacity: 0.65, dash: [0.15, 0.6] },
  blockaded:{ color: 0xE2645C, opacity: 0.7,  dash: [0.45, 0.9] }
};

// Chart basemap: flat ocean, relief-shaded land and a constant-width coastline,
// built from a water mask instead of satellite imagery.
const CHART_VERT = `
  varying vec2 vUv; varying vec3 vNormalV;
  void main() {
    vUv = uv;
    vNormalV = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const CHART_FRAG = `
  uniform sampler2D waterMask; uniform sampler2D relief;
  uniform float hasMask; uniform float hasRelief;
  varying vec2 vUv; varying vec3 vNormalV;
  void main() {
    float w = hasMask > 0.5 ? texture2D(waterMask, vUv).r : 1.0;
    float t = hasRelief > 0.5 ? texture2D(relief, vUv).r : 0.0;
    vec3 ocean = vec3(0.016, 0.031, 0.055);
    vec3 land = mix(vec3(0.098, 0.126, 0.162), vec3(0.270, 0.305, 0.350), t);
    vec3 col = mix(land, ocean, smoothstep(0.35, 0.65, w));
    float coast = 1.0 - smoothstep(0.0, 1.4, abs(w - 0.5) / max(fwidth(w), 1e-4));
    col = mix(col, vec3(0.330, 0.490, 0.600), coast * 0.9 * hasMask);
    col *= mix(0.55, 1.0, clamp(vNormalV.z, 0.0, 1.0));     // fall off toward the limb
    gl_FragColor = vec4(col, 1.0);
  }`;

// Point reached from (lat, lng) on a bearing after an angular distance (all degrees).
function destinationPoint(lat, lng, bearing, angDist) {
  const f = lat * DEG2RAD, l = lng * DEG2RAD, b = bearing * DEG2RAD, d = angDist * DEG2RAD;
  const f2 = Math.asin(Math.sin(f) * Math.cos(d) + Math.cos(f) * Math.sin(d) * Math.cos(b));
  const l2 = l + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(f), Math.cos(d) - Math.sin(f) * Math.sin(f2));
  return [f2 * RAD2DEG, ((l2 * RAD2DEG + 540) % 360) - 180];
}

const fmtLat = v => `${Math.abs(v).toFixed(1).padStart(4, '0')}°${v >= 0 ? 'N' : 'S'}`;
const fmtLng = v => `${Math.abs(v).toFixed(1).padStart(5, '0')}°${v >= 0 ? 'E' : 'W'}`;

function latLngToVec3(lat, lng, radius = R) {
  const phi = (90 - lat) * DEG2RAD;
  const theta = (lng + 180) * DEG2RAD;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

export class StratcomGlobe3D {
  constructor(containerId, onCursorMove, onSelectEndpoint, onCycleGate) {
    this.container = document.getElementById(containerId);
    this.onCursorMove = onCursorMove;
    this.onSelectEndpoint = onSelectEndpoint;
    this.onCycleGate = onCycleGate;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 1, 2000);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);

    // Hover tooltip and view readout (both styled in css/hud.css)
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'globe-tooltip';
    this.tooltip.style.display = 'none';
    document.body.appendChild(this.tooltip);
    this.readout = document.createElement('div');
    this.readout.className = 'globe-readout';
    this.readout.hidden = true;
    document.body.appendChild(this.readout);
    this.basemap = 'chart';

    this.camLat = 20;
    this.camLng = -30;
    this.camDist = 285;
    this.isDragging = false;
    let spinPref = true;
    try { spinPref = localStorage.getItem(SPIN_KEY) !== 'off'; } catch (_) { /* storage blocked: default on */ }
    this.spin = { on: spinPref, lastInteract: performance.now() - SPIN_IDLE_MS + 2500, lastT: null };
    this.fly = null;
    this.monitor = false;
    this.prevMouse = { x: 0, y: 0 };

    this.globeGroup = new THREE.Group();
    this.scene.add(this.globeGroup);
    this.graticuleGroup = new THREE.Group();
    this.lanesGroup = new THREE.Group();
    this.conflictsGroup = new THREE.Group();
    this.chokepointsGroup = new THREE.Group();
    this.dynamicGroup = new THREE.Group();
    this.nationsGroup = new THREE.Group();
    this.globeGroup.add(this.graticuleGroup, this.lanesGroup, this.conflictsGroup, this.nationsGroup,
                        this.chokepointsGroup, this.dynamicGroup);

    this.overlays = new Map();  // add-on overlays (setOverlay): kept across syncScene
    this.userVisible = {};      // layer chips' wishes, combined with the survey-zoom hiding
    this.isClose = false;
    this.markers = [];
    this.markerScale = null;
    this.sprites = [];          // camera-facing symbols: fixed pixel size, hidden behind the horizon
    this.gateSprites = [];      // gates swap between labelled and compact with altitude
    this.glyphCache = new Map();
    this.lastScene = null;
    this.pulses = [];
    this.pickables = [];
    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2();

    this.initLightsAndSphere();
    this.buildProceduralGraticule();
    this.initInteraction();
    this.animate();
    // Symbols drawn before the web font arrived used a fallback face: redraw them once it is ready.
    if (document.fonts?.ready) {
      document.fonts.ready.then(() => {
        this.glyphCache.clear();
        if (this.lastScene) this.syncScene(this.lastScene);
      });
    }
  }

  // --------------------------------------------------------------------------
  // 1. EARTH: chart basemap by default, satellite imagery on request
  // --------------------------------------------------------------------------
  initLightsAndSphere() {
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.15));
    const dir = new THREE.DirectionalLight(0xffffff, 0.55);
    dir.position.set(200, 150, 200);
    this.scene.add(dir);

    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    this.textureLoader = loader;
    const uniforms = {
      waterMask: { value: null }, relief: { value: null },
      hasMask: { value: 0 }, hasRelief: { value: 0 }
    };
    const plain = tex => { tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.wrapS = THREE.RepeatWrapping; return tex; };
    // If a texture cannot be fetched the globe stays usable: plain ocean, with lanes and symbols on top.
    loader.load(`${TEX_BASE}earth-water.png`, tex => { uniforms.waterMask.value = plain(tex); uniforms.hasMask.value = 1; }, undefined, () => {});
    loader.load(`${TEX_BASE}earth-topology.png`, tex => { uniforms.relief.value = plain(tex); uniforms.hasRelief.value = 1; }, undefined, () => {});
    this.chartMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: CHART_VERT, fragmentShader: CHART_FRAG });
    this.satMaterial = null;     // built on first use; the imagery is a 1.4 MB download

    this.earthMesh = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 96), this.chartMaterial);
    this.globeGroup.add(this.earthMesh);

    // thin limb shell: reads as the edge of the sphere, not as a glow effect
    this.globeGroup.add(new THREE.Mesh(
      new THREE.SphereGeometry(R * 1.012, 64, 64),
      new THREE.MeshBasicMaterial({ color: 0x5b7186, transparent: true, opacity: 0.10, side: THREE.BackSide })
    ));
  }

  // 'chart' = dark vector-style chart; 'sat' = dimmed satellite imagery (follows the SAT MAP button)
  setBasemap(mode) {
    this.basemap = mode === 'sat' ? 'sat' : 'chart';
    if (this.basemap === 'sat' && !this.satMaterial) {
      const tex = this.textureLoader.load(`${TEX_BASE}earth-blue-marble.jpg`);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.satMaterial = new THREE.MeshStandardMaterial({ map: tex, color: 0x9099a3, roughness: 1, metalness: 0 });
    }
    this.earthMesh.material = this.basemap === 'sat' ? this.satMaterial : this.chartMaterial;
    this.updateReadout();
  }

  buildProceduralGraticule() {
    this.graticuleGroup.clear();
    const r = R * 1.002;
    const matMinor = new THREE.LineBasicMaterial({ color: 0xECE6D8, transparent: true, opacity: 0.07 });
    const matMajor = new THREE.LineDashedMaterial({ color: 0xD9B064, transparent: true, opacity: 0.3, dashSize: 1.2, gapSize: 1.2 });
    const matTropic = new THREE.LineDashedMaterial({ color: 0xECE6D8, transparent: true, opacity: 0.12, dashSize: 0.7, gapSize: 1.4 });

    for (let lat = -75; lat <= 75; lat += 15) {
      const pts = [];
      for (let lng = -180; lng <= 180; lng += 3) pts.push(latLngToVec3(lat, lng, r));
      this.graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lat === 0 ? matMajor : matMinor).computeLineDistances());
    }
    [23.44, -23.44, 66.56, -66.56].forEach(lat => {
      const pts = [];
      for (let lng = -180; lng <= 180; lng += 3) pts.push(latLngToVec3(lat, lng, r));
      this.graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), matTropic).computeLineDistances());
    });
    for (let lng = -180; lng < 180; lng += 15) {
      const pts = [];
      for (let lat = -85; lat <= 85; lat += 3) pts.push(latLngToVec3(lat, lng, r));
      this.graticuleGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), (lng === 0 || lng === -180) ? matMajor : matMinor).computeLineDistances());
    }
  }

  setLayerVisible(key, visible) {
    this.userVisible[key] = visible;
    if (key === 'chokepoints') this.chokepointsGroup.visible = visible;
    if (key === 'nations') this.nationsGroup.visible = visible;
    if (this.overlays.has(key)) this.overlays.get(key).group.visible = visible;
    this.applyCloseHiding();
  }

  // Lifted line layers follow their chip, but are hidden at survey zoom (see CLOSE_ALT).
  applyCloseHiding() {
    const want = k => this.userVisible[k] !== false;
    this.graticuleGroup.visible = want('graticule') && !this.isClose;
    this.lanesGroup.visible = want('corridors') && !this.isClose;
    this.conflictsGroup.visible = want('conflicts') && !this.isClose;
    this.dynamicGroup.visible = !this.isClose;
  }

  // --------------------------------------------------------------------------
  // 2. SYMBOL FACTORY: canvas-drawn glyphs, cached, shown as fixed-size sprites
  // --------------------------------------------------------------------------
  glyph(key, w, h, draw) {
    let g = this.glyphCache.get(key);
    if (!g) {
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(w * GLYPH_RES);
      cv.height = Math.ceil(h * GLYPH_RES);
      const ctx = cv.getContext('2d');
      ctx.scale(GLYPH_RES, GLYPH_RES);
      draw(ctx, w, h);
      const tex = new THREE.CanvasTexture(cv);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      g = { w, h, material: new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }) };
      this.glyphCache.set(key, g);
    }
    return g;
  }

  textWidth(text, font) {
    this.measureCtx = this.measureCtx || document.createElement('canvas').getContext('2d');
    this.measureCtx.font = font;
    return this.measureCtx.measureText(text).width;
  }

  // The state box used inside every gate symbol: empty = open, half = contested, crossed = blockaded.
  drawGateBox(ctx, x, y, state) {
    const col = STATE_COLOR[state] || C.emerald;
    ctx.lineWidth = 1.5; ctx.strokeStyle = col; ctx.fillStyle = col;
    if (state === 'contested') {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.closePath(); ctx.fill();
    } else if (state === 'blockaded') {
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 8, y + 8); ctx.moveTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.stroke();
    }
    ctx.strokeRect(x + 0.75, y + 0.75, 6.5, 6.5);
  }

  gateGlyph(label, state, compact, border = false) {
    const col = STATE_COLOR[state] || C.emerald;
    const bg = state === 'blockaded' ? 'rgba(56,20,26,0.94)' : C.panel;
    if (compact) {
      return this.glyph(`gate|c|${state}|${border}`, 16, 16, (ctx, w, h) => {
        ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = col; ctx.lineWidth = 1;
        if (border) ctx.setLineDash([3, 2]);          // land border gate: dashed frame, as on the 2D map
        ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
        ctx.setLineDash([]);
        this.drawGateBox(ctx, 4, 4, state);
      });
    }
    const font = `700 9.5px ${LABEL_FONT}`;
    const w = Math.ceil(3 + 4 + 8 + 5 + this.textWidth(label, font) + 6);
    return this.glyph(`gate|${label}|${state}|${border}`, w, 16, (ctx, cw, h) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, cw, h);
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      if (border) ctx.setLineDash([3, 2]);
      ctx.strokeRect(0.5, 0.5, cw - 1, h - 1);
      ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.fillRect(0, 0, 3, h);
      this.drawGateBox(ctx, 7, 4, state);
      ctx.font = font; ctx.textBaseline = 'middle'; ctx.fillStyle = STATE_TEXT[state] || C.ink;
      ctx.fillText(label, 20, h / 2 + 0.5);
    });
  }

  diamondGlyph(key, size, fill, stroke, core) {
    return this.glyph(`dia|${key}`, size, size, (ctx, w) => {
      const m = w / 2, r = m - 1.5;
      ctx.beginPath(); ctx.moveTo(m, m - r); ctx.lineTo(m + r, m); ctx.lineTo(m, m + r); ctx.lineTo(m - r, m); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = stroke; ctx.stroke();
      if (core) {
        const c = r * 0.36;
        ctx.beginPath(); ctx.moveTo(m, m - c); ctx.lineTo(m + c, m); ctx.lineTo(m, m + c); ctx.lineTo(m - c, m); ctx.closePath();
        ctx.fillStyle = core; ctx.fill();
      }
    });
  }

  triangleGlyph() {
    return this.glyph('tri|osint', 12, 11, (ctx, w, h) => {
      ctx.beginPath(); ctx.moveTo(w / 2, 1); ctx.lineTo(w - 1, h - 1); ctx.lineTo(1, h - 1); ctx.closePath();
      ctx.fillStyle = C.amber; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = '#080C1A'; ctx.stroke();
    });
  }

  squareGlyph(key, size, fill, stroke) {
    return this.glyph(`sq|${key}`, size, size, (ctx, w) => {
      ctx.fillStyle = fill; ctx.fillRect(0.75, 0.75, w - 1.5, w - 1.5);
      ctx.lineWidth = 1.5; ctx.strokeStyle = stroke; ctx.strokeRect(0.75, 0.75, w - 1.5, w - 1.5);
    });
  }

  pillGlyph(text, stroke) {
    const font = `700 10px ${LABEL_FONT}`;
    const w = Math.ceil(this.textWidth(text, font) + 10);
    return this.glyph(`pill|${text}|${stroke}`, w, 15, (ctx, cw, h) => {
      ctx.fillStyle = C.panel; ctx.fillRect(0, 0, cw, h);
      ctx.lineWidth = 1.5; ctx.strokeStyle = stroke; ctx.strokeRect(0.75, 0.75, cw - 1.5, h - 1.5);
      ctx.font = font; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.fillStyle = '#F3EEE3';
      ctx.fillText(text, cw / 2, h / 2 + 0.5);
    });
  }

  discGlyph(color, threat) {
    return this.glyph(`disc|${color}|${threat ? 1 : 0}`, 15, 15, (ctx, w) => {
      ctx.beginPath(); ctx.arc(w / 2, w / 2, 5, 0, Math.PI * 2);
      ctx.fillStyle = color; ctx.fill();
      ctx.lineWidth = threat ? 2 : 1; ctx.strokeStyle = threat ? C.crimson : '#ffffff'; ctx.stroke();
    });
  }

  // Place a glyph at a coordinate. anchorX is the fraction of its width that sits on the point.
  addSymbol(group, g, lat, lng, altitude, order, userData = null, anchorX = 0.5) {
    const sp = new THREE.Sprite(g.material);
    sp.center.set(anchorX, 0.5);
    sp.position.copy(latLngToVec3(lat, lng, R * altitude));
    sp.renderOrder = order;
    sp.userData = { ...(userData || {}), px: [g.w, g.h] };
    group.add(sp);
    this.sprites.push(sp);
    if (userData) this.pickables.push(sp);
    return sp;
  }

  // Free GPU buffers when a layer is rebuilt (symbol materials are cached and shared, so they stay).
  clearGroup(group) {
    group.traverse(o => {
      if (o === group || o.isSprite) return;
      o.geometry?.dispose();
      o.material?.dispose();
    });
    group.clear();
  }

  // World units per CSS pixel at the surface point under the camera.
  worldPerPixel() {
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    return (2 * Math.max(0.02, this.camDist - R) * Math.tan((this.camera.fov / 2) * DEG2RAD)) / h;
  }

  // Sprites keep their pixel size, swap gate labels by altitude, and hide once over the horizon.
  updateSymbols() {
    const k = this.worldPerPixel() * SYMBOL_PX_SCALE;
    const compact = this.camDist > COMPACT_GATES_ABOVE;
    this.gateSprites.forEach(({ sprite, full, small }) => {
      const g = compact ? small : full;
      if (sprite.material !== g.material) {
        sprite.material = g.material;
        sprite.userData.px = [g.w, g.h];
        sprite.center.set(compact ? 0.5 : 8 / g.w, 0.5);
      }
    });
    const cam = this.camera.position;
    // hide just before the horizon; the margin shrinks at survey zoom so the ground below stays labelled
    const margin = Math.min(1.002, 1 + 0.5 * (cam.length() - R) / R);
    this.sprites.forEach(sp => {
      sp.scale.set(sp.userData.px[0] * k, sp.userData.px[1] * k, 1);
      sp.visible = sp.position.dot(cam) > R * sp.position.length() * margin;
    });
  }

  updateReadout() {
    if (!this.readout) return;
    const altKm = Math.round(((this.camDist - R) / R) * EARTH_RADIUS_KM / 10) * 10;
    this.readout.innerHTML =
      `<div><b>3D VIEW</b> // CENTRE ${fmtLat(this.camLat)} ${fmtLng(this.camLng)} // ALT ${altKm.toLocaleString()} KM // BASE ${this.basemap === 'sat' ? 'IMAGERY' : 'CHART'}</div>` +
      `<div class="hint">${COARSE_POINTER
        ? 'DRAG ROTATE · PINCH ZOOM · TAP GATE CYCLES STATE · TAP NODE SETS DESTINATION'
        : 'DRAG ROTATE · SCROLL ZOOM · CLICK GATE CYCLES STATE · CLICK NODE SETS DESTINATION · SHIFT+CLICK SETS ORIGIN'}</div>`;
  }

  // Register a point marker for constant on-screen sizing (see MARKER_BASE).
  marker(mesh) {
    this.markers.push(mesh);
    return mesh;
  }

  applyMarkerScale(force = false) {
    const alt = Math.max(1, this.camDist - R);
    const s = MARKER_BASE * Math.min(MARKER_CLAMP[1], Math.max(MARKER_CLAMP[0], alt / DEFAULT_ALT));
    if (!force && this.markerScale !== null && Math.abs(s - this.markerScale) < 1e-3) return;
    this.markerScale = s;
    this.markers.forEach(m => m.scale.setScalar(s));
  }

  flyTo(lat, lng, leafletZoom = 4) {
    // Signature is (lat, lng, leafletZoom). A MapLibre-style {center: [lng, lat], zoom} object
    // used to land here and set the camera to NaN (blank globe); accept it, and ignore bad input.
    if (lat && typeof lat === 'object') {
      const o = lat;
      [lng, lat] = Array.isArray(o.center) ? o.center : [this.camLng, this.camLat];
      leafletZoom = Number.isFinite(+o.zoom) ? +o.zoom + 0.8 : 4;
    }
    lat = +lat; lng = +lng; leafletZoom = +leafletZoom;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (!Number.isFinite(leafletZoom)) leafletZoom = 4;
    // Up to map zoom 8 the old mapping (globe-wide views); beyond it the altitude halves per zoom
    // step, so a zoom-15 fly-to (an add-on site card) lands at about 18 km.
    const dist = leafletZoom <= 8 ? Math.max(125, Math.min(380, 360 - leafletZoom * 28))
                                  : R + Math.max(MIN_DIST - R, 36 * Math.pow(2, -(leafletZoom - 8)));
    const to = { lat: Math.max(-80, Math.min(80, lat)), lng, dist };
    this.touchInteract();
    if (this.container.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.fly = null;
      this.camLat = to.lat; this.camLng = to.lng; this.camDist = to.dist;
      this.updateCamera();
      return;
    }
    // shortest way round in longitude; a gentle pull-back mid-flight for long hops
    const dLng = ((to.lng - this.camLng + 540) % 360) - 180;
    const hop = Math.min(1, Math.hypot(dLng, to.lat - this.camLat) / 120);
    this.fly = { t0: performance.now(), from: { lat: this.camLat, lng: this.camLng, dist: this.camDist },
                 dLng, to, lift: hop * 60 };
  }

  /** Auto-spin on/off (remembered in this browser). Returns the new state. */
  setAutoSpin(on) {
    this.spin.on = !!on;
    this.spin.lastInteract = performance.now() - SPIN_IDLE_MS;   // start at once when switched on
    this.spin.kick = this.spin.on;                                  // ...even if a fly-to is still landing
    try { localStorage.setItem(SPIN_KEY, this.spin.on ? 'on' : 'off'); } catch (_) { /* per-browser nicety only */ }
    return this.spin.on;
  }

  /** Monitor mode (js/flow.js): spin without the idle wait, even if spin is switched off, until it ends. */
  setMonitor(on) {
    this.monitor = !!on;
    this.spin.lastInteract = performance.now() - SPIN_IDLE_MS;
  }

  touchInteract() { this.spin.lastInteract = performance.now(); this.fly = null; this.spin.kick = false; }

  /** One animation step for fly-to and auto-spin; true if the camera moved. */
  stepCamera(t) {
    const dt = this.spin.lastT == null ? 0 : Math.min(0.1, (t - this.spin.lastT) / 1000);
    this.spin.lastT = t;
    if (this.fly) {
      const f = this.fly, k = Math.min(1, (t - f.t0) / FLY_MS);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;        // ease in-out cubic
      this.camLat = f.from.lat + (f.to.lat - f.from.lat) * e;
      this.camLng = ((f.from.lng + f.dLng * e + 540) % 360) - 180;
      this.camDist = f.from.dist + (f.to.dist - f.from.dist) * e + Math.sin(Math.PI * e) * f.lift;
      if (k >= 1) {
        this.fly = null;
        this.spin.lastInteract = (this.monitor || this.spin.kick) ? t - SPIN_IDLE_MS : t;
        this.spin.kick = false;
      }
      return true;
    }
    if (!this.monitor && this.camDist - R < NO_SPIN_ALT) return false;
    if (!(this.spin.on || this.monitor) || this.isDragging ||
        (!this.monitor && this.tooltip.style.display !== 'none') ||
        t - this.spin.lastInteract < SPIN_IDLE_MS) return false;
    const alt = Math.max(0.15, Math.min(1.5, (this.camDist - R) / DEFAULT_ALT));
    const ramp = Math.min(1, (t - this.spin.lastInteract - SPIN_IDLE_MS) / 2500);  // ease into the spin
    const speed = this.monitor ? SPIN_MONITOR_DEG_PER_SEC : SPIN_DEG_PER_SEC;
    this.camLng = ((this.camLng + speed * alt * ramp * dt + 540) % 360) - 180;
    return true;
  }

  updateCamera() {
    this.camera.position.copy(latLngToVec3(this.camLat, this.camLng, this.camDist));
    this.camera.lookAt(0, 0, 0);
    const alt = this.camDist - R;
    const near = Math.max(0.02, Math.min(1, alt * 0.25));           // close in, the surface is nearer than 1
    if (Math.abs(near - this.camera.near) > 1e-4) { this.camera.near = near; this.camera.updateProjectionMatrix(); }
    const close = alt < CLOSE_ALT;
    if (close !== this.isClose) { this.isClose = close; this.applyCloseHiding(); }
    const ptPx = (alt < 1 ? 4.2 : alt < 6 ? 3 : 2) * this.renderer.getPixelRatio();
    this.overlays.forEach(ov => {
      ov.pointMats.forEach(m => { m.uniforms.size.value = ptPx * m.userData.scale; });
      if (ov.coarse) {
        const high = alt > ov.coarseAbove;
        ov.coarse.visible = high;
        if (ov.fine) ov.fine.visible = !high;
      }
    });
    this.applyMarkerScale();
    this.updateSymbols();
    this.updateReadout();
  }

  // --------------------------------------------------------------------------
  // 3. SCENE: rebuilt whenever gates, route, endpoints, bloc or feeds change
  // --------------------------------------------------------------------------
  syncScene(scene) {
    this.lastScene = scene;
    const { routeRes, corridors, chokepoints, sites, nations, conflicts, osintEvents, originId, destId, activeBloc, fmtTrillions } = scene;
    [this.lanesGroup, this.conflictsGroup, this.chokepointsGroup, this.dynamicGroup, this.nationsGroup]
      .forEach(g => this.clearGroup(g));
    this.markers = [];
    this.sprites = [];
    this.gateSprites = [];
    this.pulses = [];
    this.pickables = [];
    this.overlays.forEach(ov => ov.sprites.forEach(sp => { this.sprites.push(sp); if (sp.userData.html) this.pickables.push(sp); }));

    // 3.1 Route network: sea lanes solid; rail, road, river, pipeline and closed lanes dashed as on the 2D map
    (corridors || []).forEach(c => {
      if (!c.pts || c.pts.length < 2) return;
      const vecs = c.pts.map(([lt, ln]) => latLngToVec3(lt, ln, R * 1.0035));
      const st = c.blockaded ? MODE_LINE.blockaded : (MODE_LINE[c.mode] || MODE_LINE.maritime);
      const mat = st.dash
        ? new THREE.LineDashedMaterial({ color: st.color, transparent: true, opacity: st.opacity, dashSize: st.dash[0], gapSize: st.dash[1] })
        : new THREE.LineBasicMaterial({ color: st.color, transparent: true, opacity: st.opacity });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(vecs), mat);
      if (st.dash) line.computeLineDistances();
      this.lanesGroup.add(line);
    });

    // 3.2 Active route (always bronze-gold) and the dashed red baseline when they differ and the dashed red baseline when they differ
    if (routeRes) {
      if ((routeRes.isDiverted || !routeRes.activeRoute.reachable) && routeRes.baselineRoute?.flatWaypoints?.length > 1) {
        const ghostPts = routeRes.baselineRoute.flatWaypoints.map(([lt, ln]) => latLngToVec3(lt, ln, R * 1.006));
        this.dynamicGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(ghostPts),
          new THREE.LineDashedMaterial({ color: 0xE2645C, transparent: true, opacity: 0.8, dashSize: 1.1, gapSize: 1.4 })
        ).computeLineDistances());
      }
      if (routeRes.activeRoute?.reachable && routeRes.activeRoute.flatWaypoints?.length > 1) {
        const wps = routeRes.activeRoute.flatWaypoints;
        const curvePts = wps.map(([lat, lng], idx) => {
          const t = idx / (wps.length - 1);
          return latLngToVec3(lat, lng, R * (1.008 + Math.sin(t * Math.PI) * 0.03));
        });
        const curve = new THREE.CatmullRomCurve3(curvePts);
        const col = 0xD9B064;   // the route is always bronze-gold; a diversion shows as the red dashed baseline
        this.dynamicGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 128, 0.24, 6, false), new THREE.MeshBasicMaterial({ color: col })));

        for (let i = 0; i < 3; i++) {
          const mesh = this.marker(new THREE.Mesh(new THREE.SphereGeometry(0.8, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })));
          this.dynamicGroup.add(mesh);
          this.pulses.push({ mesh, curve, offset: i / 3 });
        }
      }
    }

    // 3.3 Nations: hollow square; green = member of the selected bloc; ISO3 label for large economies
    //     and for the corridor endpoints (cyan frame)
    Object.values(nations || {}).forEach(n => {
      const isEp = n.id === originId || n.id === destId;
      const inBloc = !!(activeBloc && n.blocs && n.blocs.includes(activeBloc));
      const gdpStr = fmtTrillions ? fmtTrillions(n.gdpNominal) : '';
      const data = {
        kind: 'endpoint',
        id: n.id,
        html: nationTip(n, { gdpStr, epLabel: isEp ? (n.id === originId ? 'ORIGIN' : 'DESTINATION') : null }, C)
      };
      const labelled = isEp || (n.gdpNominal || 0) >= NATION_LABEL_MIN_GDP;
      const g = labelled
        ? this.pillGlyph(n.id, isEp ? C.cyan : inBloc ? C.emerald : 'rgba(169,176,194,0.55)')
        : inBloc ? this.squareGlyph('bloc', 8, C.emerald, C.emerald)
                 : this.squareGlyph('nation', 7, 'rgba(10,15,32,0.92)', C.slate);
      this.addSymbol(isEp ? this.dynamicGroup : this.nationsGroup, g, n.lat, n.lng, 1.008, isEp ? 60 : labelled ? 22 : 20, data);
    });

    // 3.4 Flashpoints: red diamond plus the dashed theatre radius; news dispatches: amber triangle
    (conflicts || []).forEach(c => {
      if (c.radiusKm > 0) {
        const ang = (c.radiusKm / EARTH_RADIUS_KM) * RAD2DEG;
        const pts = [];
        for (let b = 0; b <= 360; b += 6) pts.push(latLngToVec3(...destinationPoint(c.lat, c.lng, b, ang), R * 1.0045));
        this.conflictsGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineDashedMaterial({ color: 0xE2645C, transparent: true, opacity: 0.75, dashSize: 0.5, gapSize: 0.5 })
        ).computeLineDistances());
      }
      this.addSymbol(this.conflictsGroup, this.diamondGlyph('flash', 15, 'rgba(110,34,38,0.9)', C.crimson, '#ffffff'), c.lat, c.lng, 1.01, 40, {
        kind: 'info',
        html: flashTip(c, C)
      });
    });

    (osintEvents || []).forEach(ev => {
      this.addSymbol(this.conflictsGroup, this.triangleGlyph(), ev.lat, ev.lng, 1.011, 30, {
        kind: 'info',
        html: dispatchTip(ev, C)
      });
    });

    // 3.5 Chokepoint gates: same box-and-bar symbol as the 2D map; tap or click cycles the state
    (chokepoints || []).forEach(cp => {
      const isBorder = cp.kind === 'border';
      const full = this.gateGlyph(String(cp.shortName || cp.name).toUpperCase(), cp.state, false, isBorder);
      const small = this.gateGlyph('', cp.state, true, isBorder);
      const sprite = this.addSymbol(this.chokepointsGroup, full, cp.lat, cp.lng, 1.011, 50, {
        kind: 'gate',
        gateId: cp.id,
        html: gateTip(cp, { isBorder, stateColor: STATE_COLOR[cp.state] || C.emerald, coarse: COARSE_POINTER }, C)
      }, 8 / full.w);
      this.gateSprites.push({ sprite, full, small });
    });

    // 3.6 Saved sites (bronze) and sovereign nodes (amber); cyan when an endpoint of the corridor
    Object.values(sites || {}).forEach(s => {
      if (!s._coords || s.addon) return;                 // add-on sites are drawn by their overlay (3.8)
      const isEp = s.id === originId || s.id === destId;
      const g = isEp ? this.diamondGlyph('site-active', 14, C.cyan, '#ffffff')
              : s.sovereign ? this.diamondGlyph('sovereign', 14, C.amber, '#ffffff')
                            : this.diamondGlyph('site', 13, C.bronze, C.ivory);
      this.addSymbol(this.dynamicGroup, g, s._coords.lat, s._coords.lng, 1.012, 55, {
        kind: 'endpoint',
        id: s.id,
        html: siteTip(s, { coarse: COARSE_POINTER })
      });
    });

    this.applyMarkerScale(true);
    this.updateSymbols();
  }

  // --------------------------------------------------------------------------
  // 3.8 ADD-ON OVERLAYS (private add-ons), toggled by their layer chip
  // --------------------------------------------------------------------------
  // spec: { points: [{lat, lng, color, alpha}], pointScale,
  //         coarsePoints, coarseScale, coarseAboveKm  (shown instead of points above that altitude),
  //         lines:  [{coords: [[lat, lng], ...], color, opacity, dashKm: [dash, gap]}],
  //         markers:[{lat, lng, fill, stroke, size, html,
  //                   disc, threat   (disc: the site disc; threat adds the red ring),
  //                   endpoint}]     (a routable site id: click sets it as the destination)
  //         labels: [{lat, lng, text, stroke, html}] }
  // Everything sits a few metres above the surface; symbols keep their on-screen size.
  setOverlay(key, spec, visible = true) {
    let ov = this.overlays.get(key);
    if (!ov) {
      ov = { group: new THREE.Group(), sprites: [], pointMats: [], fine: null, coarse: null, coarseAbove: 0 };
      this.overlays.set(key, ov);
      this.globeGroup.add(ov.group);
    }
    const drop = new Set(ov.sprites);
    this.sprites = this.sprites.filter(sp => !drop.has(sp));
    this.pickables = this.pickables.filter(sp => !drop.has(sp));
    this.clearGroup(ov.group);
    ov.sprites = []; ov.pointMats = [];
    const lift = R * 1.00002;

    const makePoints = (list, scale) => {
      const n = list.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), al = new Float32Array(n);
      const c = new THREE.Color();
      list.forEach((p, i) => {
        latLngToVec3(p.lat, p.lng, lift).toArray(pos, i * 3);
        c.setStyle(p.color); c.toArray(col, i * 3);
        al[i] = p.alpha ?? 1;
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('pcolor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('palpha', new THREE.BufferAttribute(al, 1));
      const mat = new THREE.ShaderMaterial({
        uniforms: { size: { value: 3 } },
        vertexShader: `attribute vec3 pcolor; attribute float palpha; uniform float size; varying vec3 vC; varying float vA;
          void main() { vC = pcolor; vA = palpha; gl_PointSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 vC; varying float vA;
          void main() { vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard; gl_FragColor = vec4(vC, vA); }`,
        transparent: true, depthWrite: false
      });
      mat.userData.scale = scale || 1;
      const pts = new THREE.Points(geo, mat);
      pts.renderOrder = 40;
      ov.group.add(pts);
      ov.pointMats.push(mat);
      return pts;
    };
    // fine points close in; optional coarse points (merged cells) from higher up
    ov.fine = spec.points?.length ? makePoints(spec.points, spec.pointScale) : null;
    ov.coarse = spec.coarsePoints?.length ? makePoints(spec.coarsePoints, spec.coarseScale) : null;
    ov.coarseAbove = (spec.coarseAboveKm ?? 45) * KM;

    (spec.lines || []).forEach(l => {
      const vecs = l.coords.map(([lt, ln]) => latLngToVec3(lt, ln, lift));
      const mat = l.dashKm
        ? new THREE.LineDashedMaterial({ color: l.color, transparent: true, opacity: l.opacity ?? 0.9, dashSize: l.dashKm[0] * KM, gapSize: l.dashKm[1] * KM })
        : new THREE.LineBasicMaterial({ color: l.color, transparent: true, opacity: l.opacity ?? 0.9 });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(vecs), mat);
      if (l.dashKm) line.computeLineDistances();
      line.renderOrder = 41;
      ov.group.add(line);
    });

    (spec.markers || []).forEach(m => {
      const pick = m.endpoint ? { kind: 'endpoint', id: m.endpoint, html: m.html } : m.html ? { kind: 'info', html: m.html } : null;
      if (m.disc) {
        ov.sprites.push(this.addSymbol(ov.group, this.discGlyph(new THREE.Color(m.fill).getStyle(), !!m.threat), m.lat, m.lng, 1.012, 45, pick));
        return;
      }
      const size = m.size || 11;
      const g = this.glyph(`ovdot|${m.fill}|${m.stroke}|${size}`, size + 4, size + 4, (ctx, w) => {
        ctx.beginPath(); ctx.arc(w / 2, w / 2, size / 2, 0, Math.PI * 2);
        ctx.fillStyle = m.fill; ctx.fill();
        ctx.lineWidth = 1.4; ctx.strokeStyle = m.stroke || '#ffffff'; ctx.stroke();
      });
      ov.sprites.push(this.addSymbol(ov.group, g, m.lat, m.lng, 1.00002, 58, pick));
    });

    (spec.labels || []).forEach(t => {
      ov.sprites.push(this.addSymbol(ov.group, this.pillGlyph(t.text, t.stroke), t.lat, t.lng, 1.00002, 60,
        t.html ? { kind: 'info', html: t.html } : null, t.anchorX ?? -0.12));
    });

    ov.group.visible = visible && this.userVisible[key] !== false;
    this.updateCamera();
  }

  initInteraction() {
    const dom = this.renderer.domElement;
    dom.addEventListener('mousedown', e => {
      this.touchInteract();
      this.isDragging = true;
      this.dragDist = 0;
      this.prevMouse = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', e => {
      if (this.isDragging && this.dragDist < 5) this.handleClick(e);
      this.isDragging = false;
    });
    window.addEventListener('mousemove', e => {
      if (this.isDragging) {
        const dx = e.clientX - this.prevMouse.x;
        const dy = e.clientY - this.prevMouse.y;
        this.dragDist += Math.abs(dx) + Math.abs(dy);
        this.prevMouse = { x: e.clientX, y: e.clientY };
        const scale = this.camDist / 900;
        this.camLng = ((this.camLng - dx * scale + 540) % 360) - 180;
        this.camLat = Math.max(-82, Math.min(82, this.camLat + dy * scale));
        this.updateCamera();
      }
      this.updateHoverAndCursor(e);
    });
    dom.addEventListener('wheel', e => {
      e.preventDefault();
      this.touchInteract();
      // zoom step proportional to altitude, so close-in zoom stays controllable
      this.camDist = Math.max(MIN_DIST, Math.min(420, this.camDist + e.deltaY * 0.0012 * (this.camDist - R + 0.05)));
      this.updateCamera();
    }, { passive: false });
    this.initTouch(dom);
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.updateSymbols();
    });
    this.updateCamera();
  }

  /* Touch: 1 finger rotates (same feel as the mouse drag), 2 fingers pinch
     to zoom (distance ratio -> camera altitude), a short still touch is a tap.
     preventDefault on touchstart stops iOS faking mouse events, so a tap is
     handled exactly once, here. */
  initTouch(dom) {
    dom.style.touchAction = 'none';
    const pageZoomed = () => document.body.classList.contains('page-zoomed');   /* the browser owns touches until the page is back to normal size */
    let mode = null, last = null, pinch0 = 0, alt0 = 0, moved = 0, t0 = 0;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    dom.addEventListener('touchstart', e => {
      if (pageZoomed()) { mode = null; return; }
      e.preventDefault();
      this.touchInteract();
      if (e.touches.length === 1) {
        mode = 'rotate'; moved = 0; t0 = performance.now();
        last = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else if (e.touches.length === 2) {
        mode = 'pinch'; moved = 99;                       /* a pinch is never a tap */
        pinch0 = dist(e.touches); alt0 = this.camDist - R;
      }
    }, { passive: false });
    dom.addEventListener('touchmove', e => {
      if (pageZoomed()) { mode = null; return; }
      e.preventDefault();
      if (mode === 'rotate' && e.touches.length === 1) {
        const t = e.touches[0], dx = t.clientX - last.x, dy = t.clientY - last.y;
        moved += Math.abs(dx) + Math.abs(dy);
        last = { x: t.clientX, y: t.clientY };
        const scale = this.camDist / 900;
        this.camLng = ((this.camLng - dx * scale + 540) % 360) - 180;
        this.camLat = Math.max(-82, Math.min(82, this.camLat + dy * scale));
        this.updateCamera();
      } else if (mode === 'pinch' && e.touches.length === 2) {
        const k = pinch0 / Math.max(1, dist(e.touches));  /* fingers apart -> k < 1 -> closer */
        this.camDist = Math.max(MIN_DIST, Math.min(420, R + alt0 * k));
        this.updateCamera();
      }
    }, { passive: false });
    dom.addEventListener('touchend', e => {
      if (pageZoomed()) { mode = null; return; }
      e.preventDefault();
      if (mode === 'rotate' && moved < 8 && performance.now() - t0 < 400) {
        const t = e.changedTouches[0];
        this.handleClick({ clientX: t.clientX, clientY: t.clientY, target: dom });
      }
      if (e.touches.length === 1) {                       /* lifted one finger of a pinch: keep rotating */
        mode = 'rotate'; moved = 99; last = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else if (!e.touches.length) mode = null;
    }, { passive: false });
    dom.addEventListener('touchcancel', () => { mode = null; });
  }

  getVisibleHit(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.mouse, this.camera);

    const earthHits = this.raycaster.intersectObject(this.earthMesh);
    const maxDist = earthHits.length > 0 ? earthHits[0].distance : Infinity;
    const nodeHits = this.raycaster.intersectObjects(this.pickables).filter(h => {
      let p = h.object;
      while (p) { if (!p.visible) return false; p = p.parent; }
      return h.distance <= maxDist + 2.5;
    });
    return { earthHit: earthHits[0] || null, nodeHit: nodeHits[0] || null };
  }

  updateHoverAndCursor(e) {
    if (this.container.hidden || e.target !== this.renderer.domElement) {
      this.tooltip.style.display = 'none';
      return;
    }
    const { earthHit, nodeHit } = this.getVisibleHit(e);
    if (nodeHit && nodeHit.object.userData.html) {
      this.renderer.domElement.style.cursor = 'pointer';
      this.tooltip.innerHTML = nodeHit.object.userData.html;
      this.tooltip.style.display = 'block';
      this.tooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - this.tooltip.offsetWidth - 8, e.clientX + 14))}px`;
      this.tooltip.style.top = `${Math.max(12, e.clientY - 28)}px`;
    } else {
      this.renderer.domElement.style.cursor = this.isDragging ? 'grabbing' : 'grab';
      this.tooltip.style.display = 'none';
    }

    if (earthHit && this.onCursorMove) {
      const p = earthHit.point.clone().normalize();
      const lat = 90 - Math.acos(p.y) * RAD2DEG;
      const lng = ((Math.atan2(p.z, -p.x) * RAD2DEG) - 180 + 540) % 360 - 180;
      this.onCursorMove(lat, lng);
    }
  }

  handleClick(e) {
    const { nodeHit } = this.getVisibleHit(e);
    if (!nodeHit) return;
    const data = nodeHit.object.userData;
    if (data.kind === 'info') {
      this.tooltip.innerHTML = data.html;
      this.tooltip.style.display = 'block';
      this.tooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - this.tooltip.offsetWidth - 8, e.clientX + 14))}px`;
      this.tooltip.style.top = `${Math.max(12, e.clientY - 28)}px`;
    } else if (data.kind === 'gate' && this.onCycleGate) {
      this.onCycleGate(data.gateId);
    } else if (data.kind === 'endpoint' && this.onSelectEndpoint) {
      this.onSelectEndpoint(data.id, e.shiftKey);
    }
  }

  animate() {
    const loop = (t) => {
      requestAnimationFrame(loop);
      if (this.readout.hidden !== this.container.hidden) this.readout.hidden = this.container.hidden;
      if (this.container.hidden) {
        if (this.tooltip.style.display !== 'none') this.tooltip.style.display = 'none';
        return;
      }
      if (this.stepCamera(t)) this.updateCamera();
      const phase = (t * 0.00018) % 1;
      this.pulses.forEach(p => {
        p.mesh.position.copy(p.curve.getPointAt((phase + p.offset) % 1));
      });
      this.renderer.render(this.scene, this.camera);
    };
    requestAnimationFrame(loop);
  }
}
