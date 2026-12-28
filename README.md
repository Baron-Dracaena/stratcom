# BASILISK // GEO-OSINT

*Formerly StratCom, renamed 28 Dec 2026. The repository, database and settings keep the old name so existing copies keep working.*

**A maritime chokepoint war-game and open-source-intelligence console.** You close a strait and watch global shipping reroute. Each nation has its own dossier, and live open-source feeds run in a side strip.

> **Status: early prototype (v5.9).** This is a self-directed learning project and part of the TTech Energy tooling line. It is not an operational intelligence product. The scores are heuristic, and the constants they depend on are listed in the source.

## What it does

- **Chokepoint rerouting.** A Dijkstra router runs over a great-circle shipping graph (`js/math-geodesic.js`). If you mark a gate as contested or closed (Hormuz, Suez, Malacca and others), the router recomputes the cheapest sea route. A contested gate costs more to cross, and a closed one is removed from the graph.
- **Corridor chemistry score.** `js/chemistry-engine.js` compares the rerouted voyage with the baseline route: extra distance, extra days at a set vessel speed, and how exposed the route is to chokepoints. It condenses the comparison into a single corridor score.
- **Nation dossiers.** Each country has a profile with macro indicators pulled live from the World Bank API.
- **2D map and 3D globe.** It uses Leaflet for the flat map and a 3D globe view for routes and markers.
- **OSINT backend.** A FastAPI and SQLite server (`launch.py`) caches RSS feeds and GDELT event files. The feeds in `live_feeds.py` are optional: GDELT events and live AIS ship positions (aisstream.io).

## v5.8 (28 Dec 2026): current Flashpoints

- **Flashpoints** is built from the last 24 hours of [GDELT](https://www.gdeltproject.org/) event reports, plus recent headlines when you run your own copy. Hand-written notes are kept apart as background. If the data stops, the list empties instead of going stale.
- **The public site has live events.** It has no server, so `.github/workflows/live-events.yml` publishes the event file to the `live-data` branch about every 30 minutes (`tools/publish_events.py`).
- **Gates** can follow ship counts and incident headlines where a copy has them, and each card says why it has its state. On the public site they are set by hand. Changing a gate starts your own scenario, which live data never alters.

## v5.7 (11 Dec 2026): add-on host

- Optional modules in a gitignored `private/` folder can now add theatre presets, routable sites (listed in the origin and destination menus and costed by the same router), palette entries and keyboard shortcuts, on top of layers, panels, Legend groups and globe overlays. The public console runs the same without them.
- Globe overlays can draw routable site discs: click one to set it as the destination.

## v5.1 (7 Dec 2026): Flow

- **Never stuck:** `Esc`, the Back button or a click outside closes whatever is on top. Mouse wheel scrolls the theatre and layer rows; popups scroll and stay clear of the panels.
- **Phone:** map details open as a swipe-away card; pull a panel down to close it, up to expand it.
- **Desktop:** collapse either side panel (`[` `]`) to give the map room. **Monitor mode** (`a`, or `/?monitor`) turns Basilisk into a wall display. `f` fullscreen. Installable as an app from Chrome/Edge.

## v5.0 (7 Dec 2026)

- **Command palette:** press Ctrl/⌘+K or `/` and type: a strait, a country, "close Malacca".
- **Shortcuts:** `1`-`9` theatres · `g i b` left tabs · `c d m` right tabs · `h` hide panels · `k` shortcut list · `?` legend.
- **Look:** glass panels over the night chart, a route that flows, gates that breathe when they are shut. `prefers-reduced-motion` turns motion off.

## Run it

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows  (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
python launch.py                # then open http://localhost:8080
```

The SQLite database is created automatically on the first run.

### Optional: live AIS

Get a free key from aisstream.io. Then set it as an environment variable before launching:

```powershell
$env:AISSTREAM_API_KEY = "your-key"
```

You can also save it in a file named `aisstream.key` next to `launch.py`. That file is gitignored, so **never commit it**.

## Layout

```
launch.py            FastAPI server, SQLite cache, RSS/OSINT endpoints
live_feeds.py        GDELT events, AIS websocket
index.html, css/     HUD shell
js/                  router, chemistry engine, globe, live layers, add-on host
data/                nations, blocs, sea lanes, chokepoint graph
tools/               scripts that rebuild the nation and sea-lane datasets
private/             optional add-ons (gitignored): private/addons.py + private/web/
```

### Optional private add-ons

If `private/addons.py` exists (or the folder named by `STRATCOM_ADDONS`), `launch.py` calls its `register(app, base_dir, db_path)`, which may add API routes and returns the browser modules to load from `private/web` (served at `/addons/`). Each module exports `register(host)` and touches the console only through `host` (`js/main.js`, section 8E): layers, panels, theatres, routable sites, Legend groups, globe overlays, palette entries and keys. `private/` is gitignored; keep it in its own private repository.

### Market impact tab

When a gate is contested or blockaded, the **Market impact** tab shows how markets reacted the last time the same gate was in the same state. This public version has figures for crude, gas, the dollar, currencies and Treasuries, at +1, +5 and +20 trading days. Rows for equities, ETFs and the VIX say "not included in public version": their data isn't republished here. A grey value was within the normal range for that series. A gate with no past event says so; it never borrows another gate's numbers. These are historical reactions, not forecasts.

The analogs are measured offline and committed as derived numbers only:

```bash
python tools/build_analogs.py     # writes data/market-analogs.json
```

- FRED works without a key (public CSV). With `FRED_API_KEY` set, it uses the API.
- Equity and ETF rows and the VIX are not included in public version, and a rebuild skips them.
- Funds on your own watchlist (below) need Alpaca market-data keys: `APCA_API_KEY_ID` and `APCA_API_SECRET_KEY`, or a gitignored `alpaca.key` file (key id on line 1, secret on line 2). Without them those rows stay empty.
- Raw downloads are cached in `tools/.market_cache/`, which is gitignored.
- Events, series and baskets live in `data/market-catalog.json`. Gate exposure and each gate's region are in `data/market-exposure.js`.
- Events are gate closures, other events at a gate, regional shocks (e.g. a desalination plant hit) or global reference shocks (e.g. tariff announcements). Only events marked `"status": "approved"` are measured, so the event list is fixed before anyone sees its numbers.

**By rung** reads the whole disruption picture as a maritime value chain: cargo, freight rates, carriers, risk and credit, producers, end markets and the macro backdrop. It opens with the selected corridor's effect (extra days, freight per tonne, war-risk) and shows every past event as its own dot per series, with no averaging. Pin up to four series or funds to compare them event by event. View settings stay in your browser.

**Your own watchlist.** Copy `watchlist.example.txt` to `watchlist.txt` and list your funds, one per line (`SYMBOL, label`, or `fred:SERIES, label, bp` for a FRED yield). Run `python tools/build_analogs.py`. Your funds appear as a "Your watchlist" rung and as rows in every table. `watchlist.txt` and its results (`data/*.local.json`) are gitignored and never leave your machine. If you publish by copying files rather than with git, leave those out too.

Basilisk outputs scenarios only. It uses Alpaca's market-data host and nothing else, and `tests/test_market_boundary.py` fails if any trading host, order path or trading SDK appears in the code.

## Data sources

World Bank Open Data; FRED (Federal Reserve Bank of St. Louis); Alpaca market data (your own watchlist only, measured on your machine); GDELT; public RSS feeds (only headlines and links are cached); aisstream.io; sea lanes derived with `searoute` (Eurostat MARNET).
