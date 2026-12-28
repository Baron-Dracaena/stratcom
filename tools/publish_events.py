"""
publish_events.py - write the last 24 h of GDELT events to one JSON file (28 Dec 2026).

    python tools/publish_events.py --db .events/gdelt.db --out site/events.json

The hosted copy of Basilisk has no server, so a scheduled GitHub job
(.github/workflows/live-events.yml) runs this and publishes the file for js/live-layers.js.
It uses the same code as launch.py (live_feeds.py). GDELT only: no RSS headlines, ship
positions, ship counts or keys go into the file. Standard library only.

Exit 1 without writing anything if there are no events or GDELT's newest file is old, so a
bad run leaves the previous file in place and its age keeps showing on the page.
"""

# ============================================================================
# 1. IMPORTS & SETTINGS
# ============================================================================
import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from live_feeds import Gdelt  # noqa: E402

MAX_POINTS = 800
MAX_ARTICLES = 4
MAX_AGE_S = 3 * 3600


# ============================================================================
# 2. BUILD
# ============================================================================
def compact(snap, now=None):
    """Gdelt.snapshot() -> the published document. Raises ValueError if it isn't worth publishing."""
    now = now or time.time()
    if not snap["events"] or not snap["latest_file"]:
        raise ValueError(f"no events ({snap['error']})")
    data_at = datetime.strptime(snap["latest_file"], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc).timestamp()
    if now - data_at > MAX_AGE_S:
        raise ValueError(f"newest GDELT file is {(now - data_at) / 3600:.1f} h old ({snap['error']})")
    points = [{**p, "articles": p["articles"][:MAX_ARTICLES]} for p in snap["points"][:MAX_POINTS]]
    return {"status": "ok", "fetched_at": int(data_at), "latest_file": snap["latest_file"], "timespan": "24h",
            "events": snap["events"], "count": len(points),
            "source": "The GDELT Project (https://www.gdeltproject.org/), 2.0 event exports. Machine-coded and "
                      "geocoded from news; expect mistakes and duplicates",
            "points": points}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    Path(a.db).parent.mkdir(parents=True, exist_ok=True)
    g = Gdelt(a.db)
    g._refresh()
    g.last_poll = time.time()          # already fetched: snapshot() must not start its own thread
    try:
        doc = compact(g.snapshot())
    except ValueError as e:
        print(f"Not published: {e}")
        return 1
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{doc['events']} events, {doc['count']} places, {out.stat().st_size // 1024} KB, newest {doc['latest_file']}; {g.error or 'no errors'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
