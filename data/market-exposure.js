// ============================================================================
// MARKET EXPOSURE MAP (5 Dec 2026; regions and new sectors 6 Dec 2026)
//    What each war-game gate exposes, by market sector (sector ids from
//    data/market-catalog.json), and the region whose events relate to it
//    (region ids from the catalog's "regions"). Flows are structured versions
//    of the gate's dailyFlow text in intel-store.js. rank: 5 = global-scale,
//    1 = local. Exposed sectors are listed first in the Market impact tables.
// ============================================================================

export const MARKET_EXPOSURE = {
  bab_el_mandeb:   { rank: 5, region: 'red_sea', sectors: ['crude', 'tankers', 'containers', 'insurers', 'refiners', 'dry_bulk', 'grain'], flows: { crude_mbd: 8.8, trade_share: 0.12 } },
  hormuz:          { rank: 5, region: 'gulf', sectors: ['crude', 'gas', 'lng', 'tankers', 'insurers', 'refiners', 'energy_equities', 'fertilizer', 'water'], flows: { crude_mbd: 20.9, lng_share: 0.20 }, note: 'About a third of traded fertilizer also moves through the strait; Gulf desalination plants sit on its shores.' },
  malacca:         { rank: 5, region: 'east_asia', sectors: ['crude', 'tankers', 'containers', 'dry_bulk', 'asia_equities', 'asia_fx'], flows: { crude_mbd: 23.7, container_share: 0.30 } },
  taiwan_strait:   { rank: 5, region: 'east_asia', sectors: ['semis', 'asia_equities', 'asia_fx', 'containers', 'insurers'], flows: { container_fleet_share: 0.48 } },
  panama:          { rank: 4, region: 'americas', sectors: ['containers', 'lng', 'gas', 'grain', 'dry_bulk'], flows: { trade_share: 0.06 }, note: 'Gas exposure is US LNG to Asia; grain is US Gulf exports to Asia.' },
  turkish_straits: { rank: 3, region: 'black_sea', sectors: ['crude', 'tankers', 'grain', 'dry_bulk'], flows: { crude_mbd: 3.4 } },
  danish_straits:  { rank: 3, region: 'north_europe', sectors: ['crude', 'tankers', 'containers', 'europe'], flows: { crude_mbd: 1.5 } },
  black_sea_war:   { rank: 3, region: 'black_sea', sectors: ['grain', 'fertilizer', 'crude', 'tankers', 'dry_bulk', 'insurers', 'europe'], flows: {} },
  odesa_corridor:  { rank: 2, region: 'black_sea', sectors: ['grain', 'grain_traders', 'dry_bulk', 'insurers'], flows: {} },
  russia_rail:     { rank: 2, region: 'north_europe', sectors: ['containers', 'europe', 'fertilizer'], flows: {}, note: 'Rail freight; container lines are the nearest listed exposure. Belarus potash moves by rail.' },
  sudan_war:       { rank: 1, region: 'red_sea', sectors: ['crude', 'metals'], flows: {}, note: 'South Sudan oil exports via Port Sudan; Sudan is a large gold producer.' },
  benin_niger:     { rank: 1, region: 'west_africa', sectors: ['metals', 'bond_funds'], flows: {}, note: 'Niger mines uranium; EMB stands in for regional sovereign risk.' },
  kamba:           { rank: 1, region: 'west_africa', sectors: ['bond_funds'], flows: {}, note: 'Regional overland trade; EMB stands in for regional sovereign risk.' },
  jnim_bamako:     { rank: 1, region: 'west_africa', sectors: ['metals', 'bond_funds'], flows: {}, note: 'Mali is a large gold producer; EMB stands in for regional sovereign risk.' },
  hidrovia:        { rank: 1, region: 'americas', sectors: ['grain', 'grain_traders', 'dry_bulk'], flows: {}, note: 'Soy and ore barges to the River Plate.' },
  danube:          { rank: 1, region: 'black_sea', sectors: ['grain', 'grain_traders', 'europe'], flows: {}, note: 'Ukrainian grain has used Danube ports since 2022.' }
};
