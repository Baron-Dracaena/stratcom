// ============================================================================
// LAYER 5: LEGEND & LEXICON (v4.6)
// Map symbology key, terminology glossary, scoring reference, data limits.
// Self-contained: it reads constants from the router and chemistry engine so
// the numbers shown here are the numbers the app actually uses.
// ============================================================================

import { tierMark } from './tiers.js?v=4.6.6';
import {
  CONTESTED_COST_MULT, MODE_RATE, MODE_SPEED_KTS, TRANSFER_DAYS, TRANSFER_PENALTY_NM,
  PORT_HANDLING_NM, TIME_VALUE_NM_PER_DAY, USD_PER_COST_NM, TONNES_PER_FEU_EQUIV
} from './math-geodesic.js';
import { PILLAR_WEIGHTS } from './chemistry-engine.js';
import { SEVERITY_LABELS, DATA_VINTAGE } from '../data/intel-store.js';

export const LEGEND_BUILD = 'legend-1';

// ----------------------------------------------------------------------------
// 1. SMALL HELPERS
// ----------------------------------------------------------------------------
const pct = x => `${Math.round(x * 100)}%`;
const line = (color, dash = '', width = 2) =>
  `<svg width="96" height="10" aria-hidden="true"><line x1="2" y1="5" x2="94" y2="5" stroke="${color}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ''}/></svg>`;
const dot = (color, size = 10, ring = '') =>
  `<span class="swatch round" style="width:${size}px;height:${size}px;background:${color};${ring ? `border:${ring};` : ''}"></span>`;
const gate = (state, label, extra = '') =>
  `<div class="gate-marker ${state} ${extra}"><i class="gate-glyph"></i><span>${label}</span></div>`;

// ----------------------------------------------------------------------------
// 2. MAP SYMBOLOGY (each sample is drawn with the same CSS the map uses)
// ----------------------------------------------------------------------------
const SYMBOLS = [
  { title: 'How sure each number is', rows: [
    [tierMark('measured'), '<b>Measured.</b> Observed or officially reported: World Bank figures, live AIS positions.'],
    [tierMark('cross_validated'), '<b>Cross-validated.</b> Checked against an independent source, such as a ground station.'],
    [tierMark('modelled'), '<b>Modelled.</b> Computed by the router, the freight model or a scoring heuristic. Route, days, freight, fuel, war risk and the chemistry score.'],
    [tierMark('placeholder'), '<b>Placeholder.</b> Hand-entered, scripted or assumed: figures tagged "est.", simulated fleets.'],
    ['', 'A number built from several inputs takes the weakest of them.']
  ]},
  { title: 'CHOKEPOINT GATES', rows: [
    [gate('open', 'OPEN'), '<b>Open gate.</b> Traffic passes at normal cost.'],
    [gate('contested', 'CONTESTED'), `<b>Contested gate.</b> Still passable, but every route through it costs ${CONTESTED_COST_MULT}× and the security score drops.`],
    [gate('blockaded', 'BLOCKADED'), '<b>Blockaded gate.</b> Removed from the network; the router must find another way or report the corridor severed.'],
    [gate('open', 'BORDER', 'border-gate'), '<b>Land border gate</b> (dashed frame). A rail or road crossing that can be closed the same way a strait can.'],
    [`<div class="gate-marker contested gate-compact"><i class="gate-glyph"></i></div>`, '<b>Compact gate.</b> Same gate with its label hidden because another label is in the way. Zoom in to read it. Click any gate to cycle its state.']
  ] },
  { title: 'FLASHPOINTS & REPORTING', rows: [
    [`<div class="conflict-pulse"></div>`, `<b>Flashpoint.</b> A hand-curated conflict theatre. Severity runs ${Object.keys(SEVERITY_LABELS).sort().map(k => `${k} ${SEVERITY_LABELS[k]}`).join(', ')}.`],
    [`<svg width="34" height="34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="rgba(226,100,92,0.12)" stroke="#E2645C" stroke-dasharray="4 4"/></svg>`, '<b>Theatre radius.</b> The area the curated flashpoint is taken to affect. It is an analyst\'s circle, not a front line.'],
    [`<div class="osint-marker"></div>`, '<b>News dispatch.</b> An RSS headline the backend matched to a theatre. The position is the theatre, not where the event happened.'],
    [`${dot('#C9443D', 12)}${dot('#E07A3A', 10)}${dot('#E8955A', 9)}${dot('#A06DBE', 8)}${dot('#D9A33A', 7)}`, '<b>GDELT events.</b> Left to right: mass violence, fight, assault, coercion, protest. Larger circle = more events at that place in the last 24 hours.']
  ] },
  { title: 'VESSELS', rows: [
    [`${dot('#ECE6D8', 6)} ${dot('#7B849B', 5)}`, '<b>Live AIS.</b> A real ship position from aisstream.io. Ivory is under way (1 knot or more); grey is stopped or drifting.'],
    [`<div class="vessel-marker merchant"></div>`, '<b>Simulated merchant.</b> A scripted ship that follows the lanes to show flow. It is not a real vessel. Hatched: placeholder.'],
    [`<div class="vessel-marker naval"></div>`, '<b>Simulated naval unit.</b> Scripted, illustrative, and not a real deployment. Hatched: placeholder.']
  ] },
  { title: 'NATIONS & SITES', rows: [
    [`<div class="nation-pill" style="border:1.5px solid rgba(169,176,194,0.45);"><b>GHA</b> <span style="color:#ECE6D8;">$0.08T</span></div>`, '<b>Nation label.</b> ISO3 code and nominal GDP. Click to open the dossier.'],
    [`<div class="nation-pill" style="border:1.5px solid #ECE6D8;"><b>CHN</b></div> <div class="nation-pill" style="border:1.5px solid #4FB07C;"><b>DEU</b></div>`, '<b>Ivory frame</b> = origin or destination of the current corridor. <b>Green frame</b> = member of the bloc selected in BLOCS &amp; GDP.'],
    [`<div class="nation-dot" style="border-color:rgba(169,176,194,0.45);"></div>`, '<b>Nation dot.</b> A nation whose label was dropped to keep the map readable at this zoom.'],
    [`<div class="site-marker"></div>`, '<b>Saved site.</b> A fixed site wired into the route network.'],
    [`<div class="sovereign-marker"></div>`, '<b>Sovereign node.</b> A site you registered yourself (HQ, home, operation). Turns ivory when it is an endpoint of the current corridor.']
  ] },
  { title: 'LANES & ROUTES', rows: [
    [line('rgba(236,230,216,0.75)', '', 1.4), '<b>Sea lane.</b> A segment of the shipping network.'],
    [line('rgba(229,154,58,0.8)', '4 6', 1.4), '<b>Rail link.</b>'],
    [line('rgba(140,156,63,0.85)', '2 5', 1.4), '<b>Road link.</b>'],
    [line('rgba(160,109,190,0.9)', '8 4', 1.4), '<b>River link.</b>'],
    [line('rgba(46,160,149,0.9)', '1 4', 1.4), '<b>Pipeline.</b>'],
    [line('rgba(226,100,92,0.8)', '3 6', 1.4), '<b>Lane through a blockaded gate.</b>'],
    [line('#D9B064', '10 6', 2.6), '<b>Active route.</b> The cheapest path with the current gate states. Always bronze-gold.'],
    [line('#D9B064', '10 6', 2.6) + ' ' + line('#E2645C', '6 8', 2.2), '<b>Diverted route.</b> The same bronze-gold line, with the red dashed baseline it left still drawn, and a reroute alert in the chemistry panel.'],
    [line('#E2645C', '6 8', 2.2), '<b>Baseline route.</b> The path that would be used with every gate open, shown when the corridor is diverted or severed.']
  ] },
  { title: 'GRID', rows: [
    [line('rgba(236,230,216,0.5)', '', 1.1), '<b>Graticule.</b> Latitude and longitude lines; spacing tightens as you zoom.'],
    [line('rgba(229,154,58,0.75)', '5 5', 1.3), '<b>Equator, prime meridian, 180°.</b>'],
    [line('rgba(79,176,124,0.7)', '3 6', 1), '<b>Tropics and polar circles.</b>']
  ] },
  { title: '3D GLOBE', rows: [
    [`<svg width="60" height="24" aria-hidden="true"><rect x="2" y="3" width="56" height="18" fill="#0B1126"/><path d="M2 14 C14 6, 22 20, 34 11 S 50 8, 58 13 L58 21 L2 21 Z" fill="#232B4A" stroke="#7C8CC0" stroke-width="1"/></svg>`, '<b>Chart base.</b> The globe opens on a dark chart: flat ocean, relief-shaded land, a traced coastline. SAT MAP switches it to dimmed satellite imagery.'],
    [gate('contested', 'SUEZ / BAB'), '<b>Same symbols as the flat map.</b> Gates, flashpoints, dispatches, nations and sites use the shapes and colours above, and stay the same size on screen as you zoom. Gate labels collapse to the glyph when you zoom far out.'],
    [`<div class="nation-pill" style="border:1.5px solid rgba(169,176,194,0.55);"><b>DEU</b></div> <div class="nation-dot" style="border-color:rgba(169,176,194,0.6);"></div>`, '<b>Nation labels on the globe.</b> Economies of $1T or more and the two corridor endpoints carry their ISO3 code; the rest are squares. Hover or tap for the name.'],
    [line('#E59A3A', '', 3), '<b>Active route on the globe.</b> A solid line lifted slightly off the surface (always bronze-gold; the red dashed baseline appears when it is diverted), with white markers travelling along it. The baseline is dashed red.'],
    [`<span class="kin-coords" style="color:#A9B0C2;min-width:0;">Alt 11,210 km</span>`, '<b>View readout.</b> The point the view is centred on and the eye altitude above the surface.'],
    [`<span class="kin-coords" style="color:#7B849B;min-width:0;">Not drawn</span>`, '<b>Flat map only.</b> Live AIS, GDELT events and simulated fleets are not drawn on the globe.']
  ] },
  { title: 'STATUS STRIP (BOTTOM BAR)', rows: [
    [`<span class="kin-coords" style="color:#4FB07C;min-width:0;">● OK</span>`, '<b>Green.</b> The feed answered recently.'],
    [`<span class="kin-coords" style="color:#E59A3A;min-width:0;">● Stale</span>`, '<b>Amber.</b> Refreshing, reconnecting, or older than it should be.'],
    [`<span class="kin-coords" style="color:#E2645C;min-width:0;">● Fail</span>`, '<b>Red.</b> The feed failed or returned nothing.'],
    [`<span class="kin-coords" style="color:#7B849B;min-width:0;">● OFF</span>`, '<b>Grey.</b> Not configured (for AIS: no key).']
  ] }
];

// ----------------------------------------------------------------------------
// 3. LEXICON (term, expansion, plain-language meaning, where it appears)
// ----------------------------------------------------------------------------
const TERMS = [
  { title: 'ROUTING & WAR-GAME', items: [
    ['Chokepoint', 'also: gate', 'A narrow passage that a large share of trade must use, such as a strait or canal. BASILISK models each one as a gate on the route network.', 'WAR-GAME GATES'],
    ['Interdiction', '', 'Stopping or denying movement through a place. Setting a gate to BLOCKADED is interdiction in the model.', 'WAR-GAME GATES'],
    ['Open / Contested / Blockaded', 'gate states', `Open: normal cost. Contested: passable at ${CONTESTED_COST_MULT}× cost with a security penalty. Blockaded: removed from the network.`, 'WAR-GAME GATES'],
    ['Reset', 'button', 'Clears your scenario and restores the manual gate baseline. When available, ship counts and recent incident headlines can adjust individual gates. The public events map does not set gate states.', 'WAR-GAME GATES'],
    ['Randomize', 'button', 'Sets every gate at random (mostly open, some contested, a few blockaded) to produce a crisis to study.', 'WAR-GAME GATES'],
    ['All open', 'button', 'Sets every gate to OPEN. This is the peacetime counterfactual, not the real world.', 'WAR-GAME GATES'],
    ['Dijkstra', 'shortest-path algorithm', 'The method that finds the cheapest path through a network. Here "cheapest" means lowest freight plus time cost, which is not always the shortest distance.', 'CORRIDOR CHEMISTRY'],
    ['Mesh', 'also: route network, graph', 'The set of ports, hubs and links the router can travel over: sea lanes, rail, road, river and pipeline.', 'header'],
    ['Node', '', 'A point on the network: a nation\'s port, an inland hub, or a site you registered.', 'ORIGIN / DESTINATION'],
    ['Baseline route', '', 'The cheapest route with every gate open. Used as the yardstick for a diversion.', 'CORRIDOR CHEMISTRY'],
    ['Active route', '', 'The cheapest route with the gate states as they are now.', 'CORRIDOR CHEMISTRY'],
    ['Diversion', 'also: reroute', 'The active route differs from the baseline. The banner shows the extra distance, days, fuel and freight.', 'CORRIDOR CHEMISTRY'],
    ['Severed', '', 'No route exists between the two endpoints with the current gate states.', 'CORRIDOR CHEMISTRY'],
    ['Overland fallback', '', 'The sea route is cut, so the router has fallen back to rail, road, river or pipeline.', 'CORRIDOR CHEMISTRY'],
    ['Mode shift', '', 'The sea route still exists but is now dearer than going overland.', 'CORRIDOR CHEMISTRY'],
    ['Waypoint chain', '', 'The ordered list of nodes the active route passes through, with a tag on each non-sea leg (RAIL, ROAD, RIVER, PIPELINE).', 'CORRIDOR CHEMISTRY'],
    ['Handoff', 'also: transshipment', `Cargo changing from one mode to another. Each one adds dwell time: about ${TRANSFER_DAYS.road} days at a road handoff and ${TRANSFER_DAYS.land} days elsewhere.`, 'CORRIDOR CHEMISTRY'],
    ['Sovereign node', 'BASILISK term', 'A site you add yourself. "Sovereign" here means "yours"; it does not refer to a state.', '+ IMPORT'],
    ['Sim speed', '1x, 15x, 45x', 'How fast the simulated fleets move. At 1x, one second of real time is three hours of simulated time.', 'bottom bar']
  ] },
  { title: 'SHIPPING & FREIGHT', items: [
    ['NM', 'nautical mile', 'The sea-distance unit: 1 NM = 1.852 km, one minute of latitude.', 'everywhere'],
    ['kts', 'knots', 'Speed in nautical miles per hour. 18 kts covers 432 NM in a day.', 'VESSEL KTS'],
    ['Great circle', 'also: geodesic, orthodromic', 'The shortest path between two points on a sphere. It looks curved on a flat map.', 'route lines'],
    ['FEU', 'forty-foot equivalent unit', 'One standard 40-foot shipping container. Freight is quoted here in $ per FEU.', 'ROUTE DISTANCE & FREIGHT'],
    ['TEU', 'twenty-foot equivalent unit', 'Half an FEU. Ship capacity is usually quoted in TEU.', 'vessel classes'],
    ['$/tonne', 'freight per metric tonne', `The $/FEU figure divided by ${TONNES_PER_FEU_EQUIV} tonnes per container, then scaled for the vessel class chosen.`, 'ROUTE DISTANCE & FREIGHT'],
    ['MT', 'metric tonne', '1,000 kg.', 'fuel, freight'],
    ['VLCC', 'very large crude carrier', 'A tanker carrying roughly two million barrels of crude. Slow and efficient.', 'VESSEL KTS'],
    ['ULCV', 'ultra large container vessel', 'The largest class of container ship.', 'VESSEL KTS'],
    ['Ro-Ro', 'roll-on / roll-off', 'A ship that vehicles drive on and off.', 'VESSEL KTS'],
    ['Sealift', '', 'Moving military or bulk cargo by sea. "Fast sealift" ships trade fuel economy for speed.', 'VESSEL KTS'],
    ['VLSFO', 'very low sulphur fuel oil', 'The standard marine fuel since the 2020 sulphur limit. The diversion banner estimates extra tonnes burned.', 'CORRIDOR CHEMISTRY'],
    ['bbl/d', 'barrels per day', 'The usual measure of oil flow through a chokepoint.', 'gate cards'],
    ['bps', 'basis points', 'Hundredths of a percent: 100 bps = 1%. "War risk +N bps" is a modelled indicator of the extra insurance cost, not a market quote.', 'WAR / SECURITY RISK'],
    ['War risk', '', 'Extra insurance charged for sailing through a dangerous area. The model starts at 12 bps, adds 65 for each contested gate crossed, and shows 450 when the corridor is severed.', 'WAR / SECURITY RISK'],
    ['Port handling', 'also: terminal handling', 'The cost of loading or unloading at a port, included wherever a sea leg starts or ends.', 'freight model']
  ] },
  { title: 'SCORING', items: [
    ['Corridor chemistry', 'BASILISK term', 'A 0 to 100 score for how well a trade pairing works under the current gate states. It is this tool\'s own heuristic, not an industry metric. See the SCORING tab.', 'CORRIDOR CHEMISTRY'],
    ['Tier', 'S, A, B, C, D', 'A letter grade for the chemistry score. S is 84 or more, A 72, B 58, C 45, D below 45.', 'CORRIDOR CHEMISTRY'],
    ['Pillar', '', 'One of the four sub-scores that make up chemistry: economic, alignment, security, logistics.', 'CORRIDOR CHEMISTRY'],
    ['Complementary flows', '', 'Commodity families that one side exports and the other imports, read from the two dossiers.', 'CORRIDOR CHEMISTRY'],
    ['Shared blocs', '', 'Alliances and trade bodies both nations belong to. Each raises the alignment pillar. Analyst groupings are listed but do not count.', 'CORRIDOR CHEMISTRY'],
    ['Strategic rivalry', '', 'A fixed deduction from the alignment pillar for a listed pair of rivals: 28 points for severe, 14 for moderate.', 'CORRIDOR CHEMISTRY']
  ] },
  { title: 'INTELLIGENCE & FEEDS', items: [
    ['OSINT', 'open-source intelligence', 'Information drawn from public sources: news, public data, commercial ship tracking. Nothing in this tool is classified or private.', 'header'],
    ['Flashpoint', 'also: theatre', 'A place where conflict is active or likely. The list is hand-curated.', 'FLASHPOINTS'],
    ['SEV', 'severity, 1 to 5', Object.keys(SEVERITY_LABELS).sort().reverse().map(k => `${k} = ${SEVERITY_LABELS[k]}`).join('; ') + '.', 'FLASHPOINTS'],
    ['Kinetic', '', 'Armed force is actually being used, as opposed to threats, sanctions or cyber activity.', 'FLASHPOINTS'],
    ['Gray-zone', '', 'Coercion kept deliberately below the level of open war: harassment, blockades by "militia", sabotage, pressure.', 'FLASHPOINTS'],
    ['RSS', 'also: wire, dispatch', 'A news feed format. The backend stores headlines and links only and matches them to theatres by keyword.', 'FLASHPOINTS'],
    ['Feed hit', '', 'A headline that mentions a gate. Three or more suggests the gate should be CONTESTED; you decide whether to apply it.', 'gate cards'],
    ['GDELT', 'Global Database of Events, Language, and Tone', 'A public project that machine-reads world news and codes it into events with a place. Fast and broad, and often wrong on location or category.', 'GDELT layer'],
    ['CAMEO', 'Conflict and Mediation Event Observations', 'The coding scheme GDELT uses. BASILISK keeps five categories: protest, coercion, assault, fight, mass violence.', 'GDELT layer'],
    ['AIS', 'Automatic Identification System', 'The radio transponder ships broadcast their position on. The free feed here comes from shore receivers, so coverage thins out at sea, and a ship can switch AIS off or falsify it.', 'LIVE AIS layer'],
    ['MMSI', 'Maritime Mobile Service Identity', 'The nine-digit number that identifies a ship\'s AIS transponder.', 'AIS popup'],
    ['SOG / COG / HDG', 'speed, course, heading', 'Speed over ground, course over ground (direction of travel), and heading (where the bow points).', 'AIS popup'],
    ['Domepolitical', 'BASILISK term', 'This tool\'s own label for domestic news that bears on your sites: grid, infrastructure, property. It is not a standard term.', '+ IMPORT'],
    ['HLS', '.m3u8', 'A common live-video stream format. A site can carry a link to one.', '+ IMPORT']
  ] },
  { title: 'ECONOMY & ALLIANCES', items: [
    ['Nominal GDP', '', 'Economic output at market exchange rates. Best for comparing financial weight.', 'NATION DOSSIER'],
    ['GDP (PPP)', 'purchasing power parity', 'Output adjusted for local prices. Best for comparing real size.', 'NATION DOSSIER'],
    ['ISO3', '', 'The three-letter country code, such as GHA or DEU.', 'everywhere'],
    ['Bloc', '', 'A group of states. Four kinds are shown: security alliances, trade and economic blocs, political and regional forums, and analyst groupings.', 'BLOCS & GDP'],
    ['Analyst grouping', '', 'A label analysts use for a set of countries that is not an institution and has no treaty behind it.', 'BLOCS & GDP'],
    ['Provenance tag', 'e.g. WB 2024, est.', 'Small grey text after a figure saying where it came from. "est." in amber is a hand-entered estimate; "no data" means nothing is held.', 'NATION DOSSIER'],
    ['Export vectors / import dependencies', '', 'The main goods a nation sells and the main goods it must buy.', 'NATION DOSSIER']
  ] },
  { title: 'DISPLAY', items: [
    ['DTG', 'date-time group', 'Day, hour, minute, Z, month, year in one string. 112213ZNOV26 is the 11th at 22:13 UTC, November 2026.', 'header'],
    ['Z', 'Zulu', 'UTC. All clock times in the app are UTC.', 'header'],
    ['HUD', 'head-up display', 'The side panels. The HUD button hides them to show the full map.', 'header'],
    ['Graticule', 'GRID', 'The latitude and longitude grid drawn on the map.', 'GRID layer'],
    ['Theatre', '', 'A region of operations. The buttons along the top jump the map to one.', 'header'],
    ['Geodesic cursor', '', 'The latitude and longitude under the pointer.', 'bottom bar'],
    ['Marking banner', '', 'The green strip at the top and bottom. It states that the display holds only open-source data and simulation, and that this is not a government system.', 'top, bottom'],
    ['SAT MAP / 3D EARTH', '', 'SAT MAP switches the basemap between the dark chart and satellite imagery, on the flat map and the globe. 3D EARTH switches the flat map to a globe that uses the same symbols.', 'header']
  ] }
];

// ----------------------------------------------------------------------------
// 4. SCORING AND DATA PANES (built from the live constants)
// ----------------------------------------------------------------------------
function scoringHtml() {
  const w = PILLAR_WEIGHTS;
  return `
    <div class="legend-note">Every number on this tab is a modelling choice made for this prototype. The score is useful for comparing one scenario with another inside the tool. It is not a forecast and has not been calibrated against real trade data.</div>
    <div class="legend-group"><h3>Corridor chemistry = weighted sum of four pillars (0 to 100)</h3>
      <table class="legend-table"><thead><tr><th>Pillar</th><th>Weight</th><th>How it is built</th></tr></thead><tbody>
        <tr><td>Economic complementarity</td><td class="n">${pct(w.econ)}</td><td>60% how many of the two sides' import needs the other side exports, 25% combined economic size (log scale), 15% combined growth. Capped at 98.</td></tr>
        <tr><td>Geopolitical &amp; bloc alignment</td><td class="n">${pct(w.geo)}</td><td>Starts at 58, plus 12 for each shared bloc (analyst groupings excluded), minus 28 for a severe rivalry or 14 for a moderate one. Held between 15 and 98.</td></tr>
        <tr><td>Chokepoint &amp; route security</td><td class="n">${pct(w.security)}</td><td>Starts at 92, minus 22 for each contested gate on the active route, minus 10 for each impaired gate the route had to avoid. Drops to 8 if the corridor is severed.</td></tr>
        <tr><td>Route logistics efficiency</td><td class="n">${pct(w.logistics)}</td><td>100 minus route length ÷ 210 NM (floor 25), then reduced in proportion to any diversion (floor 18).</td></tr>
      </tbody></table>
    </div>
    <div class="legend-group"><h3>Grades</h3>
      <table class="legend-table"><thead><tr><th>Grade</th><th>Score</th><th>Read it as</th></tr></thead><tbody>
        <tr><td class="n" style="color:#ECE6D8;">S</td><td class="n">84 – 100</td><td>Strong fit on every pillar.</td></tr>
        <tr><td class="n" style="color:#ECE6D8;">A</td><td class="n">72 – 83</td><td>Strong fit with one weaker pillar.</td></tr>
        <tr><td class="n" style="color:#ECE6D8;">B</td><td class="n">58 – 71</td><td>Workable.</td></tr>
        <tr><td class="n" style="color:#ECE6D8;">C</td><td class="n">45 – 57</td><td>Strained: usually a diversion or a rivalry.</td></tr>
        <tr><td class="n" style="color:#ECE6D8;">D</td><td class="n">0 – 44</td><td>Poor fit or severed.</td></tr>
      </tbody></table>
    </div>
    <div class="legend-group"><h3>Router cost model</h3>
      <p class="helper-copy">The router minimises cost units, not distance. One cost unit is one nautical mile of sea freight.</p>
      <table class="legend-table"><thead><tr><th>Item</th><th>Value</th><th>Meaning</th></tr></thead><tbody>
        <tr><td>Cost per NM by mode</td><td class="n">sea ${MODE_RATE.maritime} · pipeline ${MODE_RATE.pipeline} · river ${MODE_RATE.river} · rail ${MODE_RATE.land} · road ${MODE_RATE.road}</td><td>Road freight is taken as ${MODE_RATE.road}× sea freight per mile.</td></tr>
        <tr><td>Overland speed</td><td class="n">rail ${MODE_SPEED_KTS.land} · road ${MODE_SPEED_KTS.road} · river ${MODE_SPEED_KTS.river} · pipeline ${MODE_SPEED_KTS.pipeline} kts</td><td>Sea legs use the vessel speed you select.</td></tr>
        <tr><td>Contested gate</td><td class="n">× ${CONTESTED_COST_MULT}</td><td>Cost multiplier on any link through a contested gate.</td></tr>
        <tr><td>Port handling</td><td class="n">${PORT_HANDLING_NM.toLocaleString()} units</td><td>Added where a sea leg starts or ends.</td></tr>
        <tr><td>Mode change</td><td class="n">${TRANSFER_PENALTY_NM.toLocaleString()} units</td><td>Added at each handoff, plus dwell: road ${TRANSFER_DAYS.road} d, rail ${TRANSFER_DAYS.land} d, river ${TRANSFER_DAYS.river} d, pipeline ${TRANSFER_DAYS.pipeline} d.</td></tr>
        <tr><td>Value of time</td><td class="n">${TIME_VALUE_NM_PER_DAY} units / day</td><td>Inventory and capital cost of a day in transit.</td></tr>
        <tr><td>Freight conversion</td><td class="n">$${USD_PER_COST_NM} per unit</td><td>Turns cost units into an approximate $/FEU. $/tonne divides by ${TONNES_PER_FEU_EQUIV} t and scales by vessel class (0.68 at 14 kts, 1.25 at 22 kts).</td></tr>
      </tbody></table>
    </div>`;
}

function dataHtml() {
  return `
    <div class="legend-note"><b>Not for navigation or operational use.</b> BASILISK is a TTech Energy prototype built on public data and simulation. It is not affiliated with any government or armed force, and it holds no classified or private information.</div>
    <div class="legend-group"><h3>Where the data comes from</h3>
      <table class="legend-table"><thead><tr><th>What</th><th>Source</th><th>How fresh</th></tr></thead><tbody>
        <tr><td>Nation macro figures</td><td>World Bank Open Data; hand-entered where the Bank has none</td><td>Latest reported year, tagged per figure (${DATA_VINTAGE.nations} where tagged "est.")</td></tr>
        <tr><td>Chokepoint flows</td><td>${DATA_VINTAGE.chokepointFlows}</td><td>Static</td></tr>
        <tr><td>Flashpoints and gate baseline</td><td>${DATA_VINTAGE.conflicts}</td><td>Static until edited</td></tr>
        <tr><td>News dispatches</td><td>Public RSS feeds (headline and link only)</td><td>Private server only · checks every 10 minutes</td></tr>
        <tr><td>GDELT events</td><td>GDELT 2.0 event exports</td><td>Past 24 hours · public updates scheduled every 30 minutes, browser checks every 15 minutes</td></tr>
        <tr><td>Live ship positions</td><td>aisstream.io (shore-based AIS receivers)</td><td>Private server with AIS configured · about every 30 seconds</td></tr>
        <tr><td>Sea lanes</td><td>Derived with searoute from Eurostat MARNET</td><td>Static</td></tr>
        <tr><td>Vessel fuel burn</td><td>${DATA_VINTAGE.vesselBurn}</td><td>Static</td></tr>
        <tr><td>Basemaps</td><td>OpenStreetMap; Esri imagery</td><td>Provider-maintained</td></tr>
      </tbody></table>
    </div>
    <div class="legend-group"><h3>Known limits</h3>
      <table class="legend-table"><tbody>
        <tr><td class="n">SIM</td><td>Simulated fleets are scripted. They show how traffic would flow, not where any ship is.</td></tr>
        <tr><td class="n">AIS</td><td>Shore receivers miss most of the open ocean. Absence of a dot is not absence of a ship, and a transponder can be off or falsified.</td></tr>
        <tr><td class="n">GDELT</td><td>Machine-coded and machine-located from news text. Read the source before trusting the place or the category.</td></tr>
        <tr><td class="n">News</td><td>Headlines are matched to theatres by keyword. A marker sits on the theatre, not on the event.</td></tr>
        <tr><td class="n">Gates</td><td>Gate states are simulation inputs. The baseline is set manually. Gates influenced by traffic or news show their source. Only a person can set a blockade.</td></tr>
        <tr><td class="n">Score</td><td>Chemistry, freight, transit days, fuel and war risk are heuristics with the constants shown on the SCORING tab.</td></tr>
      </tbody></table>
    </div>`;
}

// ----------------------------------------------------------------------------
// 5. RENDER
// ----------------------------------------------------------------------------
function symbolsHtml() {
  return SYMBOLS.map(g => `
    <div class="legend-group"><h3>${g.title}</h3>
      ${g.rows.map(([sample, text]) => `<div class="legend-row"><div class="legend-sample">${sample}</div><div>${text}</div></div>`).join('')}
    </div>`).join('');
}

function termsHtml(query = '') {
  const q = query.trim().toLowerCase();
  const groups = TERMS.map(g => ({
    title: g.title,
    items: g.items.filter(it => !q || it.slice(0, 3).join(' ').toLowerCase().includes(q))
  })).filter(g => g.items.length);
  if (!groups.length) return `<div class="legend-empty">No term matches "${query.replace(/[<>&"]/g, '')}". Try a shorter word.</div>`;
  return groups.map(g => `
    <div class="legend-group"><h3>${g.title}</h3><dl>
      ${g.items.map(([term, alt, text, where]) => `
        <div class="legend-term"><dt>${term}${alt ? `<small>${alt}</small>` : ''}</dt>
        <dd>${text} <span class="where">[${where}]</span></dd></div>`).join('')}
    </dl></div>`).join('');
}

// ----------------------------------------------------------------------------
// 6. WIRING: open / close, tabs, search, keyboard
// ----------------------------------------------------------------------------
function initLegend() {
  const backdrop = document.getElementById('legendBackdrop');
  if (!backdrop) return;
  const panes = {
    symbols: document.getElementById('legend-pane-symbols'),
    terms: document.getElementById('legend-pane-terms'),
    scoring: document.getElementById('legend-pane-scoring'),
    data: document.getElementById('legend-pane-data')
  };
  const search = document.getElementById('legendSearch');
  const tabs = [...backdrop.querySelectorAll('[data-legend-tab]')];
  let lastFocus = null;

  panes.symbols.innerHTML = symbolsHtml();
  panes.terms.innerHTML = termsHtml();
  panes.scoring.innerHTML = scoringHtml();
  panes.data.innerHTML = dataHtml();

  const show = name => {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.legendTab === name));
    Object.entries(panes).forEach(([k, el]) => { el.hidden = k !== name; });
    backdrop.querySelector('.legend-body').scrollTop = 0;
  };
  const open = (tab = 'symbols') => {
    lastFocus = document.activeElement;
    /* phones: the legend is opened from the LAYERS drop-down, so fold that menu away first */
    if (document.body.classList.contains('menu-layers')) document.getElementById('btnPhoneLayers')?.click();
    backdrop.hidden = false;
    show(tab);
    search.focus({ preventScroll: true });
  };
  const close = () => {
    backdrop.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  };

  tabs.forEach(t => t.addEventListener('click', () => show(t.dataset.legendTab)));
  search.addEventListener('input', () => {
    panes.terms.innerHTML = termsHtml(search.value);
    if (search.value.trim()) show('terms');
  });
  document.getElementById('btnOpenLegend')?.addEventListener('click', () => open());
  document.getElementById('btnCloseLegend')?.addEventListener('click', close);
  backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (e.key === 'Escape' && !backdrop.hidden) { close(); return; }
    if (e.key === '?' && !typing) { e.preventDefault(); backdrop.hidden ? open() : close(); }
  });

  /* Add-ons (private layers) add their own symbols and terms. */
  const addGroup = ({ symbols, terms } = {}) => {
    if (symbols) { SYMBOLS.push(symbols); panes.symbols.innerHTML = symbolsHtml(); }
    if (terms) { TERMS.push(terms); panes.terms.innerHTML = termsHtml(search.value); }
  };
  (window.STRATCOM_LEGEND_QUEUE || []).forEach(addGroup);
  window.STRATCOM_LEGEND_QUEUE = [];
  window.STRATCOM_LEGEND = { open, close, addGroup };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initLegend);
else initLegend();
