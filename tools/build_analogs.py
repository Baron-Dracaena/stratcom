"""
build_analogs.py - measure how markets reacted to past chokepoint disruptions (5 Dec 2026).

Reads data/market-catalog.json (sectors, series, analog events), downloads daily data,
and writes data/market-analogs.json: derived reactions only (percent / basis-point moves,
excess over SPY, z-scores against normal noise). Raw downloads stay in tools/.market_cache/,
which is gitignored: Alpaca's terms don't allow redistributing raw bars.

    python tools/build_analogs.py

Keys (never commit them; *.key and .env are gitignored):
    FRED    FRED_API_KEY, or fred.key next to launch.py. Without a key, the public
            fredgraph.csv download is used instead.
    Alpaca  APCA_API_KEY_ID + APCA_API_SECRET_KEY, or alpaca.key (line 1 key id, line 2 secret).
            Without keys, the equity rows are written as null with the reason.

Market data only: the one Alpaca host used is data.alpaca.markets. This script has no
route to a brokerage, and tests/test_market_boundary.py keeps it that way.
"""

# =============================================================================
# 1. SETUP
# =============================================================================
import csv
import io
import json
import os
import re
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
CATALOG = APP / "data" / "market-catalog.json"
OUTPUT = APP / "data" / "market-analogs.json"
WATCHLIST = APP / "watchlist.txt"                         # the owner's funds: gitignored, never committed
WATCH_OUTPUT = APP / "data" / "market-watchlist.local.json"  # their measured reactions: gitignored too
CACHE = Path(__file__).resolve().parent / ".market_cache"

WINDOWS = (1, 5, 20)            # trading days after the base close; 1 is the t0 close
Z_THRESHOLD = 2.0               # |z| below this is shown as "within normal range"
LOOKBACK = 250                  # trading days of normal noise...
GAP = 10                        # ...ending this many trading days before the event
MIN_CHANGES = 60                # fewer noise samples than this gives no z
FETCH_BEFORE_DAYS = 450         # calendar days fetched before t0 (covers LOOKBACK + GAP)
FETCH_AFTER_DAYS = 45           # calendar days fetched after t0 (covers +20 trading days)
BASKET_BEFORE_DAYS = 400        # a basket member must have data from t0 - this...
BASKET_AFTER_DAYS = 40          # ...to t0 + this, or it is dropped (covers +20 trading days over holidays)
END_SLACK_DAYS = 4              # a member whose last bar is this close to the window end still counts
USER_AGENT = "StratCom-analogs/1.0"
WATCH_MAX = 40                  # most funds a watchlist may hold
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,11}$")


# =============================================================================
# 2. THE MATHS (pure functions; tests/test_build_analogs.py)
# =============================================================================
def change(a, b, unit):
    """Percent change for prices, basis points for yields and spreads quoted in percent,
    points for index levels such as the VIX."""
    if unit == "pct":
        return (b / a - 1) * 100
    return (b - a) * 100 if unit == "bp" else b - a


def base_index(obs, t0):
    """Index of the last observation strictly before t0, or None."""
    idx = None
    for i, (d, _) in enumerate(obs):
        if d < t0:
            idx = i
        else:
            break
    return idx


def reaction(obs, t0, k, unit):
    """Move from the base close to the close k observations later."""
    b = base_index(obs, t0)
    if b is None or b + k >= len(obs):
        return None
    return change(obs[b][1], obs[b + k][1], unit)


def noise_sd(obs, t0, k, unit, lookback=LOOKBACK, gap=GAP):
    """Typical size of ordinary k-step moves before the event, as a robust standard deviation.

    1.4826 x the median absolute deviation: equal to the standard deviation for normal noise,
    but a few extreme days (WTI below zero in Apr 2020, the Feb 2021 Texas gas spike) can't
    inflate it and hide a real reaction.
    """
    b = base_index(obs, t0)
    if b is None:
        return None
    end = b - gap
    start = max(0, end - lookback)
    moves = [change(obs[i][1], obs[i + k][1], unit) for i in range(start, end - k + 1)]
    if len(moves) < MIN_CHANGES:
        return None
    mid = statistics.median(moves)
    return 1.4826 * statistics.median(abs(m - mid) for m in moves)


def basket_series(members, start, end):
    """Equal-weight index (100 at the first shared date) from members covering [start, end].

    A member that doesn't cover the whole window (not yet listed, delisted, no data) is
    dropped for this event rather than nulling the basket. The end may fall on a weekend
    or holiday, so a last bar up to END_SLACK_DAYS before it counts as covering it.
    """
    used, dropped = [], []
    last_needed = shift(end, -END_SLACK_DAYS)
    for sym, obs in members.items():
        if obs and obs[0][0] <= start and obs[-1][0] >= last_needed:
            used.append(sym)
        else:
            dropped.append(sym)
    if not used:
        return [], [], dropped
    by_sym = {s: dict(members[s]) for s in used}
    dates = sorted(set.intersection(*(set(d for d in m if start <= d <= end) for m in by_sym.values())))
    out, level = [], 100.0
    for i, d in enumerate(dates):
        if i:
            prev = dates[i - 1]
            level *= 1 + statistics.fmean(by_sym[s][d] / by_sym[s][prev] - 1 for s in used)
        out.append((d, level))
    return out, used, dropped


def build_event(event, catalog_series, data, missing_reason, members=None):
    """Reactions for one event across every catalog series."""
    members = members or {}
    t0 = event["t0"]
    results, base_date = {}, None

    for s in catalog_series:
        obs = data.get(s["id"])
        used, dropped = members.get(s["id"], (None, None))
        notes = [n for n in (s.get("note"),) if n]
        if dropped:
            notes.append(f"{', '.join(dropped)} have no data for the whole window; basket uses {', '.join(used)}."
                         if used else f"No member covers the window ({', '.join(dropped)}).")
        if not obs:
            reason = missing_reason.get(s["id"], "no data")
            results[s["id"]] = {"h": None, "x": None, "z": None, "used": used, "dropped": dropped,
                                "note": " ".join([reason] + notes)}
            continue
        if base_date is None:
            b = base_index(obs, t0)
            base_date = obs[b][0] if b is not None else None
        h, z = {}, {}
        for k in WINDOWS:
            h[str(k)] = reaction(obs, t0, k, s["unit"])
            sd = noise_sd(obs, t0, k, s["unit"])
            z[str(k)] = h[str(k)] / sd if h[str(k)] is not None and sd else None
        results[s["id"]] = {"h": h, "x": None, "z": z, "used": used, "dropped": dropped,
                            "note": " ".join(notes) or None}

    market = results.get("market", {}).get("h")
    for s in catalog_series:
        row = results[s["id"]]
        if s["source"] == "alpaca" and s["id"] != "market" and not s.get("no_excess") and row["h"] and market:
            row["x"] = {k: (row["h"][k] - market[k]) if row["h"][k] is not None and market[k] is not None else None
                        for k in row["h"]}

    return {**event, "base_date": base_date, "results": results}


def parse_watchlist(text):
    """Watchlist lines -> (series, errors).

    One fund per line: SYMBOL[, label[, unit]]. Prefix fred: for a FRED series
    (e.g. fred:DGS30, 30Y yield, bp). Blank lines and lines starting with # are skipped.
    """
    series, errors, seen = [], [], set()
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = [x.strip() for x in line.split(",")]
        sym, source = parts[0].upper(), "alpaca"
        if sym.startswith("FRED:"):
            sym, source = sym[5:].strip(), "fred"
        unit = (parts[2].lower() if len(parts) > 2 and parts[2] else "pct")
        if not SYMBOL_RE.match(sym):
            errors.append(f"line {n}: '{parts[0]}' is not a ticker or FRED id")
            continue
        if unit not in ("pct", "bp", "pt"):
            errors.append(f"line {n}: unit must be pct, bp or pt")
            continue
        sid = "w_" + re.sub(r"[^a-z0-9]", "_", f"{source}_{sym}".lower())
        if sid in seen:
            continue
        if len(series) >= WATCH_MAX:
            errors.append(f"line {n}: more than {WATCH_MAX} funds; the rest are skipped")
            break
        seen.add(sid)
        series.append({"id": sid, "label": (parts[1] if len(parts) > 1 and parts[1] else sym), "sector": "watchlist",
                       "unit": unit, "source": source, "symbols": [sym], "watch": True})
    return series, errors


# =============================================================================
# 3. KEYS (environment first, then gitignored *.key files; never printed)
# =============================================================================
def key_value(line):
    """Bare key, or the value of a NAME=value / $env:NAME = "value" line."""
    line = line.strip()
    if "=" in line:
        line = line.split("=", 1)[1].strip()
    return line.rstrip("; ").strip("\"'").strip()


def read_key_file(name):
    p = APP / name
    if not p.exists():
        return []
    return [v for v in (key_value(l) for l in p.read_text(encoding="utf-8-sig").splitlines()) if v]


def fred_key():
    return os.environ.get("FRED_API_KEY") or next(iter(read_key_file("fred.key")), None)


def alpaca_keys():
    kid, sec = os.environ.get("APCA_API_KEY_ID"), os.environ.get("APCA_API_SECRET_KEY")
    if kid and sec:
        return kid, sec
    lines = read_key_file("alpaca.key")
    return (lines[0], lines[1]) if len(lines) >= 2 else None


# =============================================================================
# 4. DOWNLOADS (cached raw in tools/.market_cache/)
# =============================================================================
class FetchError(Exception):
    """A download failed. The message never contains a URL, so it never contains a key."""


def http_get(url, headers=None):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        raise FetchError(f"HTTP {e.code}") from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise FetchError(type(e).__name__) from None


def cached(name, fetch):
    CACHE.mkdir(exist_ok=True)
    p = CACHE / f"{name}.json"
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    data = fetch()
    p.write_text(json.dumps(data), encoding="utf-8")
    return data


def fred_series(symbol, start, end, key):
    def fetch():
        if key:
            q = urllib.parse.urlencode({"series_id": symbol, "api_key": key, "file_type": "json",
                                        "observation_start": start, "observation_end": end})
            rows = json.loads(http_get(f"https://api.stlouisfed.org/fred/series/observations?{q}"))["observations"]
            return [[r["date"], float(r["value"])] for r in rows if r["value"] not in (".", "")]
        q = urllib.parse.urlencode({"id": symbol, "cosd": start, "coed": end})
        reader = csv.reader(io.StringIO(http_get(f"https://fred.stlouisfed.org/graph/fredgraph.csv?{q}")))
        next(reader)
        return [[d, float(v)] for d, v in reader if v not in (".", "")]
    return [tuple(r) for r in cached(f"fred_{symbol}_{start}_{end}", fetch)]


def alpaca_bars(symbols, start, end, keys, feed):
    """Daily closes (split- and dividend-adjusted) for several symbols, all pages."""
    def fetch():
        out, token = {s: [] for s in symbols}, None
        while True:
            params = {"symbols": ",".join(symbols), "timeframe": "1Day", "start": start, "end": end,
                      "adjustment": "all", "feed": feed, "limit": 10000}
            if token:
                params["page_token"] = token
            body = json.loads(http_get("https://data.alpaca.markets/v2/stocks/bars?" + urllib.parse.urlencode(params),
                                       {"APCA-API-KEY-ID": keys[0], "APCA-API-SECRET-KEY": keys[1]}))
            for sym, bars in (body.get("bars") or {}).items():
                out[sym].extend([b["t"][:10], b["c"]] for b in bars)
            token = body.get("next_page_token")
            if not token:
                return out
    raw = cached(f"alpaca_{feed}_{'-'.join(symbols)}_{start}_{end}", fetch)
    return {s: [tuple(r) for r in raw.get(s, [])] or None for s in symbols}


# =============================================================================
# 5. ONE EVENT: download everything it needs, then measure
# =============================================================================
def shift(d, days):
    return (date.fromisoformat(d) + timedelta(days=days)).isoformat()


def gather(event, catalog_series, fkey, akeys, status):
    t0 = event["t0"]
    start, end = shift(t0, -FETCH_BEFORE_DAYS), min(shift(t0, FETCH_AFTER_DAYS), date.today().isoformat())
    data, missing, members = {}, {}, {}

    for s in (s for s in catalog_series if s["source"] == "fred"):
        try:
            data[s["id"]] = fred_series(s["symbols"][0], start, end, fkey) or None
        except FetchError as e:
            missing[s["id"]] = f"FRED download failed ({e})."

    alp = [s for s in catalog_series if s["source"] == "alpaca"]
    if not akeys:
        for s in alp:
            missing[s["id"]] = "No Alpaca keys (set APCA_API_KEY_ID and APCA_API_SECRET_KEY, then rebuild)."
        return data, missing, members

    symbols = sorted({sym for s in alp for sym in s["symbols"]})
    try:
        bars = alpaca_bars(symbols, start, end, akeys, status["alpaca_feed"])
    except FetchError as e:
        if status["alpaca_feed"] == "sip" and str(e) == "HTTP 403":
            status["alpaca_feed"] = "iex"           # plan without SIP history: IEX-only closes
            bars = alpaca_bars(symbols, start, end, akeys, "iex")
        else:
            for s in alp:
                missing[s["id"]] = f"Alpaca download failed ({e})."
            return data, missing, members

    wstart, wend = shift(t0, -BASKET_BEFORE_DAYS), shift(t0, BASKET_AFTER_DAYS)
    for s in alp:
        if len(s["symbols"]) == 1:
            data[s["id"]] = bars.get(s["symbols"][0])
            if not data[s["id"]]:
                missing[s["id"]] = f"No Alpaca data for {s['symbols'][0]}."
        else:
            obs, used, dropped = basket_series({sym: bars.get(sym) for sym in s["symbols"]}, wstart, wend)
            data[s["id"]] = obs or None
            members[s["id"]] = (used, dropped)
            if not obs:
                missing[s["id"]] = "No basket member has data for the whole window."
    return data, missing, members


# =============================================================================
# 6. MAIN: write data/market-analogs.json
# =============================================================================
def main():
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    every_series = catalog["series"]          # withheld ones keep their row but are never downloaded
    catalog["series"] = [s for s in every_series if not s.get("withheld")]
    fkey, akeys = fred_key(), alpaca_keys()
    status = {"fred": "api" if fkey else "csv", "alpaca": bool(akeys), "alpaca_feed": "sip"}

    # Only approved events are measured: the list is fixed before anyone sees its numbers.
    approved = [ev for ev in catalog["events"] if ev.get("status") == "approved"]
    pending = [{k: ev.get(k) for k in ("id", "label", "scope", "kind", "gate", "region", "t0")}
               for ev in catalog["events"] if ev.get("status") != "approved"]
    events = []
    for ev in approved:
        print(f"  {ev['id']} (t0 {ev['t0']}) ...", flush=True)
        data, missing, members = gather(ev, catalog["series"], fkey, akeys, status)
        events.append(build_event(ev, catalog["series"], data, missing, members))

    out = {
        "about": "Derived from data/market-catalog.json by tools/build_analogs.py. Historical reactions, not forecasts.",
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "method": {"windows": list(WINDOWS), "z_threshold": Z_THRESHOLD, "lookback": LOOKBACK, "gap": GAP,
                   "reaction": "change from the last close before t0 to the close 1, 5 and 20 trading days later",
                   "excess": "equity reaction minus SPY over the same window (not for bond funds or gold)",
                   "events": "approved events only; proposed events are listed under 'pending' without numbers",
                   "z": f"reaction / robust std dev (1.4826 x MAD) of same-length moves over {LOOKBACK} trading days ending {GAP} before the event"},
        "sources": {"fred": status["fred"], "alpaca": status["alpaca"],
                    "alpaca_feed": status["alpaca_feed"] if akeys else None},
        "sectors": catalog["sectors"],
        "regions": catalog.get("regions", {}),
        "rungs": catalog.get("rungs", []),
        "series": every_series,
        "events": events,
        "pending": pending,
    }
    OUTPUT.write_text(json.dumps(out, indent=1), encoding="utf-8")
    filled = sum(1 for e in events for r in e["results"].values() if r["h"] and any(v is not None for v in r["h"].values()))
    total = sum(len(e["results"]) for e in events)
    print(f"Wrote {OUTPUT.relative_to(APP)}: {filled}/{total} event-series rows filled "
          f"(FRED via {status['fred']}; Alpaca {'on, feed ' + status['alpaca_feed'] if akeys else 'off: no keys'}). "
          f"{len(pending)} proposed events not measured until approved.")
    build_watchlist(approved, catalog, fkey, akeys, status)
    return 0


# =============================================================================
# 7. WATCHLIST: the owner's own funds, measured into a gitignored local file
# =============================================================================
def build_watchlist(approved, catalog, fkey, akeys, status):
    # No list: write an empty file, so old numbers don't linger and the tab gets no 404.
    series, errors = parse_watchlist(WATCHLIST.read_text(encoding="utf-8-sig")) if WATCHLIST.exists() else ([], [])
    for msg in errors:
        print(f"  watchlist {msg}")
    market = [s for s in catalog["series"] if s["id"] == "market"]   # for the "vs SPY" figure
    results = {}
    for ev in approved:
        data, missing, members = gather(ev, series + market, fkey, akeys, status)
        out = build_event(ev, series + market, data, missing, members)["results"]
        results[ev["id"]] = {s["id"]: out[s["id"]] for s in series}
    WATCH_OUTPUT.write_text(json.dumps({
        "about": "LOCAL ONLY (gitignored). The owner's watchlist, measured against the approved events by tools/build_analogs.py.",
        "generated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "rung": {"id": "watchlist", "label": "Your watchlist", "question": "How did your own funds react?"},
        "series": series, "results": results, "errors": errors,
    }, indent=1), encoding="utf-8")
    if series:
        print(f"Watchlist: {len(series)} funds measured into {WATCH_OUTPUT.relative_to(APP)} (gitignored, stays on this machine).")


if __name__ == "__main__":
    sys.exit(main())
