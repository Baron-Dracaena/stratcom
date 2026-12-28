# ============================================================================
# BASILISK v4.5 // FASTAPI + SQLITE OSINT & SOVEREIGN TELEMETRY CORE (+ live feeds: live_feeds.py)
# ============================================================================

import hashlib
import importlib.util
import ipaddress
import json
import os
import re
import socket
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Dict, List, Literal, Optional

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

PORT = 8080
BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "stratcom.db"
OSINT_TTL_SECONDS = 600  # 10-minute SQLite cache TTL
# Optional private add-ons (gitignored): <stratcom>/private/addons.py + private/web/. Override with STRATCOM_ADDONS.
ADDON_DIR = Path(os.environ.get("STRATCOM_ADDONS") or BASE_DIR / "private")

GateId = Literal["bab_el_mandeb", "hormuz", "malacca", "taiwan_strait", "turkish_straits", "panama",
                 "benin_niger", "kamba", "jnim_bamako", "hidrovia",
                 "danish_straits", "danube", "black_sea_war", "odesa_corridor", "russia_rail", "sudan_war"]
GateState = Literal["open", "contested", "blockaded"]

app = FastAPI(title="BASILISK v4.4 // FastAPI & SQLite OSINT Core")

# ----------------------------------------------------------------------------
# 2. THEATER LEXICON (whole-word keyword matching + Domepolitical/Economic)
# ----------------------------------------------------------------------------
THEATER_LEXICON = [
    {
        "theater": "Bab el-Mandeb & Red Sea",
        "gate": "bab_el_mandeb",
        "lat": 13.8, "lng": 43.1,
        "keywords": ["red sea", "houthi", "bab el-mandeb", "suez", "gulf of aden", "aden", "yemen"]
    },
    {
        "theater": "Strait of Hormuz & Persian Gulf",
        "gate": "hormuz",
        "lat": 26.4, "lng": 56.3,
        "keywords": ["hormuz", "persian gulf", "irgc", "gulf of oman", "tanker seized", "tanker seizure",
                     "iranian navy", "fujairah", "bandar abbas", "iran", "iranian", "tehran", "revolutionary guard"]
    },
    {
        "theater": "Cuba & Florida Straits",
        "gate": None,
        "lat": 23.1, "lng": -82.4,
        "keywords": ["cuba", "cuban", "havana", "guantanamo", "florida straits", "southern command", "southcom"]
    },
    {
        "theater": "Taiwan Strait & First Island Chain",
        "gate": "taiwan_strait",
        "lat": 24.2, "lng": 119.6,
        "keywords": ["taiwan", "taipei", "pla", "adiz", "median line", "kinmen", "okinawa"]
    },
    {
        "theater": "South China Sea & Malacca Approach",
        "gate": "malacca",
        "lat": 9.8, "lng": 114.2,
        "keywords": ["south china sea", "spratly", "scarborough", "paracel", "malacca", "philippine",
                     "china coast guard", "sabina", "second thomas", "luzon"]
    },
    {
        "theater": "Turkish Straits",
        "gate": "turkish_straits",
        "lat": 41.1, "lng": 29.1,
        "keywords": ["bosphorus", "bosporus", "dardanelles", "montreux", "turkish straits"]
    },
    {
        "theater": "Black Sea & Eastern Europe",
        "gate": "black_sea_war",
        "lat": 45.3, "lng": 34.1,
        "keywords": ["ukraine", "ukrainian", "kyiv", "black sea", "crimea", "novorossiysk", "sevastopol", "kerch", "caspian pipeline",
                     "cpc terminal", "naval drone"]
    },
    {
        "theater": "Ukrainian Grain Corridor",
        "gate": "odesa_corridor",
        "lat": 46.3, "lng": 30.7,
        "keywords": ["odesa", "odessa", "chornomorsk", "pivdennyi", "izmail", "reni", "grain corridor",
                     "ukraine grain"]
    },
    {
        "theater": "Middle Corridor & Caspian",
        "gate": None,
        "lat": 42.0, "lng": 50.0,
        "keywords": ["middle corridor", "trans-caspian", "aktau", "baku", "kazakhstan", "poti", "kars"]
    },
    {
        "theater": "Eastern Med & Levant",
        "gate": None,
        "lat": 33.2, "lng": 35.1,
        "keywords": ["israeli", "beirut", "lebanese", "syrian", "levant", "israel", "lebanon", "gaza", "syria", "eastern mediterranean", "hezbollah"]
    },
    {
        "theater": "Panama & Caribbean Basin",
        "gate": "panama",
        "lat": 9.1, "lng": -79.7,
        "keywords": ["panama canal", "gatun", "neopanamax", "draft limit"]
    },
    {
        "theater": "Niger–Benin Corridor",
        "gate": "benin_niger",
        "lat": 11.9, "lng": 3.4,
        "keywords": ["benin", "cotonou", "malanville", "kamba", "niamey"]
    },
    {
        "theater": "Mali / Bamako Supply Routes",
        "gate": "jnim_bamako",
        "lat": 13.1, "lng": -8.9,
        "keywords": ["bamako", "jnim", "kayes", "mali fuel", "fuel blockade"]
    },
    {
        "theater": "Baltic Sea & Danish Straits",
        "gate": "danish_straits",
        "lat": 57.6, "lng": 19.5,
        "keywords": ["baltic", "shadow fleet", "danish straits", "oresund", "øresund", "skagen",
                     "gulf of finland", "subsea cable", "undersea cable", "baltic sentry"]
    },
    {
        "theater": "Danube Corridor",
        "gate": "danube",
        "lat": 43.65, "lng": 25.2,
        "keywords": ["danube", "constanta", "constanța", "iron gates"]
    },
    {
        "theater": "Sudan War",
        "gate": "sudan_war",
        "lat": 15.5, "lng": 32.5,
        "keywords": ["sudan", "port sudan", "rsf", "rapid support forces", "el fasher", "kordofan", "south sudan oil"]
    },
    {
        "theater": "Southern & East African Corridors",
        "gate": None,
        "lat": -12.0, "lng": 32.0,
        "keywords": ["tazara", "dar es salaam", "beira", "nacala", "maputo", "walvis bay", "copperbelt", "katanga",
                     "kolwezi", "zambia", "mozambique", "cabo delgado", "mombasa", "northern corridor", "zimbabwe", "harare"]
    },
    {
        "theater": "Paraná–Paraguay Hidrovía",
        "gate": "hidrovia",
        "lat": -27.4, "lng": -58.8,
        "keywords": ["hidrovia", "hidrovía", "paraguay river", "parana river", "paraná river",
                     "asuncion", "asunción", "rosario"]
    },
    {
        "theater": "Andes & Southern Cone",
        "gate": None,
        "lat": -20.0, "lng": -68.0,
        "keywords": ["chancay", "callao", "guayaquil", "ecuador", "peru", "chile", "bolivia", "argentina",
                     "uruguay", "montevideo", "antofagasta", "lithium triangle", "vaca muerta", "mercosur"]
    },
    {
        "theater": "Sahel & Atlantic Africa Corridor",
        "gate": None,
        "lat": 14.5, "lng": -1.2,
        "keywords": ["sahel", "niger", "mali", "burkina faso", "lobito", "angola", "drc", "congo",
                     "cobalt", "gulf of guinea", "ghana", "tema", "lomé", "lome", "abidjan", "ouagadougou", "ecowas"]
    },
    {
        "theater": "Suez Canal & Eastern Med Approaches",
        "gate": "bab_el_mandeb",
        "lat": 30.58, "lng": 32.34,
        "keywords": ["suez canal", "port said", "sca", "evergreen", "trans-mediterranean", "alexandria port"]
    },
    {
        "theater": "Cape of Good Hope & Lobito Corridor",
        "gate": None,
        "lat": -34.35, "lng": 18.47,
        "keywords": ["cape of good hope", "good hope", "durban", "richards bay", "transnet", "lobito corridor", "benguela"]
    },
    {
        "theater": "Arctic & Northern Sea Route",
        "gate": None,
        "lat": 69.0, "lng": 33.1,
        "keywords": ["northern sea route", "arctic", "murmansk", "icebreaker", "svalbard", "barents", "yamal"]
    },
    {
        "theater": "Global Central Banks, Sovereign Debt & FX",
        "gate": None,
        "lat": 40.71, "lng": -74.01,
        "keywords": ["imf", "world bank", "sovereign debt", "bond yield", "treasury", "rate cut", "rate hike",
                     "inflation", "brics", "de-dollarization", "swift", "sanction", "export control", "tariff"]
    },
    {
        "theater": "Strategic Energy, LNG & Critical Minerals",
        "gate": None,
        "lat": 25.3, "lng": 51.5,
        "keywords": ["opec", "brent crude", "wti", "lng terminal", "vlsfo", "bunker fuel", "rare earth",
                     "lithium", "copper", "uranium", "cobalt", "bauxite", "smelter", "refinery"]
    },
    {
        "theater": "Indo-Pacific Semiconductor & Fab Supply Chain",
        "gate": None,   # a chip-export story is not evidence about the strait
        "lat": 24.8, "lng": 121.0,
        "keywords": ["tsmc", "semiconductor", "asml", "wafer", "foundry", "hbm", "chip export", "fab"]
    },
    {
        "theater": "North America Domepolitical & Grid",
        "gate": None,
        "lat": 38.91, "lng": -77.04,
        "keywords": ["pjm", "ferc", "power grid", "substation", "tariff", "port of baltimore", "norfolk",
                     "pennsylvania", "microgrid", "solar", "transformer", "freight rail", "federal reserve"]
    }
]

for _item in THEATER_LEXICON:
    _item["patterns"] = [re.compile(r"\b" + re.escape(kw) + r"(?:s|es)?\b", re.IGNORECASE)
                         for kw in _item["keywords"]]

RSS_FEEDS = [
    ("USNI NAVAL INTEL", "https://news.usni.org/feed", None, None),
    ("GCAPTAIN MARITIME", "https://gcaptain.com/feed/", None, None),
    ("DEFENSE ONE", "https://www.defenseone.com/rss/all/", None, None),
    ("CNBC WORLD ECONOMY", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100727362", None, None),
    ("YAHOO FINANCE MACRO", "https://finance.yahoo.com/news/rssindex", None, None),
    ("AL JAZEERA GLOBAL", "https://www.aljazeera.com/xml/rss/all.xml", None, None),
    ("BBC WORLD SECURITY", "https://feeds.bbci.co.uk/news/world/rss.xml", None, None),
]


def init_db():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS gate_states (
                gate_id TEXT PRIMARY KEY,
                state TEXT NOT NULL,
                updated_at REAL NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS osint_cache (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source TEXT,
                title TEXT,
                link TEXT,
                theater TEXT,
                gate TEXT,
                lat REAL,
                lng REAL,
                fetched_at REAL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS sovereign_sites (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                host TEXT NOT NULL,
                lat REAL NOT NULL,
                lng REAL NOT NULL,
                stream_url TEXT,
                notes TEXT,
                created_at REAL NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS custom_rss_feeds (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_name TEXT NOT NULL,
                url TEXT NOT NULL,
                default_lat REAL,
                default_lng REAL
            )
        """)
        if "published" not in {r[1] for r in conn.execute("PRAGMA table_info(osint_cache)")}:
            conn.execute("ALTER TABLE osint_cache ADD COLUMN published REAL")     # 28 Dec 2026
        conn.commit()


init_db()

import live_feeds  # noqa: E402  GDELT events, AIS ships
GDELT_FEED, AIS_FEED = live_feeds.register(app, DB_PATH, BASE_DIR)


def classify_headline(title: str) -> Optional[Dict]:
    best, best_hits = None, 0
    for item in THEATER_LEXICON:
        hits = sum(1 for p in item["patterns"] if p.search(title))
        if hits > best_hits:
            best, best_hits = item, hits
    return best


def stable_jitter(title: str):
    h = hashlib.sha1(title.encode("utf-8")).digest()
    return (h[0] - 128) / 128 * 0.9, (h[1] - 128) / 128 * 0.9


MAX_FEED_BYTES = 2_000_000   # an RSS feed bigger than this is refused, not truncated


def is_public_url(url: str) -> bool:
    """True only for http(s) URLs whose host resolves exclusively to public internet addresses."""
    try:
        u = urllib.parse.urlsplit(url)
        if u.scheme not in ("http", "https") or not u.hostname:
            return False
        infos = socket.getaddrinfo(u.hostname, u.port or (443 if u.scheme == "https" else 80))
        return bool(infos) and all(ipaddress.ip_address(i[4][0].split("%")[0]).is_global for i in infos)
    except (OSError, ValueError):
        return False


class PublicOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """Follow redirects only to public hosts, so a feed cannot bounce the server into the LAN."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_public_url(newurl):
            raise urllib.error.URLError(f"redirect to non-public address refused: {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


FEED_OPENER = urllib.request.build_opener(PublicOnlyRedirects)


def read_capped(resp):
    """Read at most MAX_FEED_BYTES; None if the body is larger."""
    data = resp.read(MAX_FEED_BYTES + 1)
    return None if len(data) > MAX_FEED_BYTES else data


NEWS_MAX_AGE_S = 7 * 24 * 3600   # older stories are dropped, so the wire never shows last month's news
NEWS_MAX_EVENTS = 120
FEED_STATUS: List[Dict] = []     # what each feed did on the last fetch; returned with the wire


def published_at(item) -> Optional[float]:
    """The story's own publication time (RSS pubDate or dc:date), or None if it has none."""
    text = (item.findtext("pubDate") or item.findtext("{http://purl.org/dc/elements/1.1/}date") or "").strip()
    if not text:
        return None
    for parse in (parsedate_to_datetime, lambda t: datetime.fromisoformat(t.replace("Z", "+00:00"))):
        try:
            when = parse(text)
            return (when if when.tzinfo else when.replace(tzinfo=timezone.utc)).timestamp()   # no zone given: UTC
        except (TypeError, ValueError):
            continue
    return None


def fetch_one_feed(feed, now):
    """(events, status) for one feed. Never raises: a dead feed is reported, not hidden."""
    source_name, url, def_lat, def_lng = feed
    status = {"source": source_name, "ok": False, "stories": 0, "matched": 0, "error": None}
    events = []
    try:
        if not is_public_url(url):
            raise ValueError("not a public address")          # file://, LAN and localhost URLs are never fetched
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; BASILISK-GeoOSINT/5.8; local research terminal)"})
        with FEED_OPENER.open(req, timeout=8) as resp:
            xml_bytes = read_capped(resp)
        if xml_bytes is None:
            raise ValueError("feed is larger than the size limit")
        for item in ET.fromstring(xml_bytes).findall(".//item")[:60]:
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            when = published_at(item)
            if not title or (when and now - when > NEWS_MAX_AGE_S):
                continue
            status["stories"] += 1
            match = classify_headline(title)
            jitter_lat, jitter_lng = stable_jitter(title)
            if match:
                theater, gate, lat, lng = match["theater"], match["gate"], match["lat"], match["lng"]
            elif def_lat is not None and def_lng is not None:
                theater, gate, lat, lng = "Custom OSINT / Domepolitical Wire", None, def_lat, def_lng
            else:
                continue
            events.append({"source": source_name, "title": title, "link": link, "theater": theater, "gate": gate,
                           "lat": round(lat + jitter_lat, 3), "lng": round(lng + jitter_lng, 3),
                           "fetched_at": now, "published": min(when, now) if when else None})
        status.update(ok=True, matched=len(events))
    except Exception as e:
        status["error"] = f"{type(e).__name__}: {e}"[:160]
    return events, status


def fetch_live_rss_events() -> List[Dict]:
    """Every feed at once, newest story first."""
    now = time.time()
    with sqlite3.connect(DB_PATH) as conn:
        custom = conn.execute("SELECT source_name, url, default_lat, default_lng FROM custom_rss_feeds").fetchall()
    feeds = [tuple(r) for r in custom] + list(RSS_FEEDS)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda f: fetch_one_feed(f, now), feeds))
    FEED_STATUS[:] = [st for _, st in results]
    seen, events = set(), []
    for ev in sorted((e for evs, _ in results for e in evs), key=lambda e: -(e["published"] or 0)):
        key = ev["title"].lower()
        if key not in seen:
            seen.add(key)
            events.append(ev)
    return events[:NEWS_MAX_EVENTS]


class GateUpdatePayload(BaseModel):
    gate_id: GateId
    state: GateState


class SovereignSitePayload(BaseModel):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,40}$")   # ids end up in HTML attributes
    name: str = Field(min_length=1, max_length=80)
    host: str = Field("USA", max_length=40)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    streamUrl: Optional[str] = Field("", max_length=500)
    notes: Optional[str] = Field("", max_length=500)


class CustomFeedPayload(BaseModel):
    source_name: str = Field(min_length=1, max_length=80)
    url: str = Field(pattern=r"^https?://\S+$", max_length=500)
    default_lat: Optional[float] = Field(38.91, ge=-90, le=90)
    default_lng: Optional[float] = Field(-77.04, ge=-180, le=180)


@app.get("/api/health")
def health_check():
    return {"status": "ONLINE", "engine": "BASILISK FastAPI + SQLite v4.4", "timestamp": time.time()}


@app.get("/api/wargame/gates")
def get_gate_states():
    with sqlite3.connect(DB_PATH) as conn:
        rows = conn.execute("SELECT gate_id, state FROM gate_states").fetchall()
    return {"gates": {r[0]: r[1] for r in rows}}


@app.post("/api/wargame/gates")
def set_gate_state(payload: GateUpdatePayload):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT INTO gate_states (gate_id, state, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(gate_id) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at",
            (payload.gate_id, payload.state, time.time())
        )
        conn.commit()
    return {"ok": True, "gate_id": payload.gate_id, "state": payload.state}


@app.post("/api/wargame/reset")
def reset_gate_states():
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("DELETE FROM gate_states")
        conn.commit()
    return {"ok": True}


@app.get("/api/sovereign/sites")
def get_sovereign_sites():
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM sovereign_sites ORDER BY created_at ASC").fetchall()
    return {
        "sites": [
            {
                "id": r["id"],
                "name": r["name"],
                "host": r["host"],
                "lat": r["lat"],
                "lng": r["lng"],
                "streamUrl": r["stream_url"] or "",
                "notes": r["notes"] or ""
            }
            for r in rows
        ]
    }


@app.post("/api/sovereign/sites")
def add_sovereign_site(payload: SovereignSitePayload):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO sovereign_sites (id, name, host, lat, lng, stream_url, notes, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (payload.id, payload.name, payload.host, payload.lat, payload.lng, payload.streamUrl, payload.notes, time.time())
        )
        conn.commit()
    return {"ok": True, "site": payload.model_dump()}


@app.post("/api/osint/feeds")
def add_custom_rss_feed(payload: CustomFeedPayload):
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute(
            "INSERT INTO custom_rss_feeds (source_name, url, default_lat, default_lng) VALUES (?, ?, ?, ?)",
            (payload.source_name, payload.url, payload.default_lat, payload.default_lng)
        )
        conn.commit()
    return {"ok": True}


@app.get("/api/osint/live")
def get_live_osint(force: bool = False):
    now = time.time()
    with sqlite3.connect(DB_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM osint_cache ORDER BY id ASC").fetchall()

        if rows and not force and (now - rows[0]["fetched_at"] < OSINT_TTL_SECONDS):
            return {"cached": True, "count": len(rows), "events": [dict(r) for r in rows], "feeds": FEED_STATUS}

        fresh_events = fetch_live_rss_events()
        if fresh_events:
            conn.execute("DELETE FROM osint_cache")
            for ev in fresh_events:
                conn.execute(
                    "INSERT INTO osint_cache (source, title, link, theater, gate, lat, lng, fetched_at, published) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (ev["source"], ev["title"], ev["link"], ev["theater"], ev["gate"], ev["lat"], ev["lng"], ev["fetched_at"], ev["published"])
                )
            conn.commit()
            return {"cached": False, "count": len(fresh_events), "events": fresh_events, "feeds": FEED_STATUS}

        return {"cached": True, "count": len(rows), "events": [dict(r) for r in rows], "feeds": FEED_STATUS}


@app.middleware("http")
async def no_stale_frontend(request, call_next):
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.get("/", include_in_schema=False)
def serve_index():
    return FileResponse(BASE_DIR / "index.html")


# ----------------------------------------------------------------------------
# OPTIONAL ADD-ONS (private/addons.py): extra API routes, startup notes and browser modules.
# Basilisk runs the same without them.
# ----------------------------------------------------------------------------
ADDON_MODULES: List[str] = []
ADDON_NOTES: List[str] = []
ADDON_ERROR: Optional[str] = None
if (ADDON_DIR / "addons.py").is_file():
    try:
        _spec = importlib.util.spec_from_file_location("stratcom_private_addons", ADDON_DIR / "addons.py")
        _addons = importlib.util.module_from_spec(_spec)
        _spec.loader.exec_module(_addons)
        _info = _addons.register(app, base_dir=BASE_DIR, db_path=DB_PATH) or {}
        ADDON_MODULES = list(_info.get("modules", []))
        ADDON_NOTES = list(_info.get("notes", []))
        if (ADDON_DIR / "web").is_dir():
            app.mount("/addons", StaticFiles(directory=str(ADDON_DIR / "web")), name="addons")
    except Exception as e:  # a broken add-on must not take the console down
        ADDON_ERROR = f"{type(e).__name__}: {e}"


@app.get("/api/addons")
def list_addons():
    """Browser modules the front end should load (empty without private/)."""
    return {"modules": ADDON_MODULES, "error": ADDON_ERROR}


for _folder in ("css", "js", "data"):
    app.mount(f"/{_folder}", StaticFiles(directory=str(BASE_DIR / _folder)), name=_folder)


# Localhost by default: reach it remotely through Tailscale Serve, not by opening it to the LAN.
# Set STRATCOM_HOST=0.0.0.0 only if you really want every device on your Wi-Fi to reach it.
HOST = os.environ.get("STRATCOM_HOST", "127.0.0.1")


def get_lan_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
        except Exception:
            return "127.0.0.1"


# Requests must name this machine: localhost, a Tailscale Serve name (*.ts.net), or the LAN IP when
# STRATCOM_HOST opens the LAN. Add others with STRATCOM_ALLOWED_HOSTS="name1,name2".
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "*.ts.net"]
ALLOWED_HOSTS += [h.strip() for h in os.environ.get("STRATCOM_ALLOWED_HOSTS", "").split(",") if h.strip()]
if HOST not in ("127.0.0.1", "localhost"):
    ALLOWED_HOSTS.append(get_lan_ip())
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)


if __name__ == "__main__":
    lan_ip = get_lan_ip()
    print("\n" + "=" * 66)
    print(" BASILISK v4.5 // FASTAPI + SQLITE GEOPOLITICAL COMMAND ONLINE")
    print(f" -> Desktop Terminal : http://localhost:{PORT}")
    if HOST not in ("127.0.0.1", "localhost"):
        print(f" -> Mobile Wi-Fi HUD : http://{lan_ip}:{PORT}")
    print(f" -> Live OSINT JSON  : http://localhost:{PORT}/api/osint/live")
    for _note in ADDON_NOTES:
        print(f" -> {_note}")
    if ADDON_ERROR:
        print(f" -> Add-ons failed   : {ADDON_ERROR}")
    print(f" -> Live AIS         : {AIS_FEED.status}" + (f" ({AIS_FEED.error})" if AIS_FEED.error else "")
          + ("  [set AISSTREAM_API_KEY or create aisstream.key to enable]" if AIS_FEED.status == "no_key" else ""))
    print("=" * 66 + "\n")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        if probe.connect_ex(("127.0.0.1", PORT)) == 0:
            sys.exit(f"\nPort {PORT} is already in use (probably an earlier BASILISK window).\n"
                     f"Close it with Ctrl+C, or in PowerShell run:\n"
                     f"  Stop-Process -Id (Get-NetTCPConnection -LocalPort {PORT} -State Listen).OwningProcess -Force\n")
    uvicorn.run(app, host=HOST, port=PORT, log_level="warning")
