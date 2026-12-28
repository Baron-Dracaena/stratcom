"""tools/publish_events.py: what goes into the public event file, and when it refuses."""
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import publish_events as pe  # noqa: E402

AT = datetime(2026, 12, 28, 9, 0, tzinfo=timezone.utc).timestamp()


def snap(**kw):
    p = {"lat": 23.1, "lng": -82.3, "label": "FIGHT", "name": "Havana, Cuba", "count": 1, "mentions": 9,
         "last": "20261228084500", "articles": [{"title": "a.com", "url": f"https://a.com/{i}"} for i in range(5)]}
    return {"events": 900, "latest_file": "20261228084500", "error": None, "points": [p] * 900, **kw}


def test_trims_and_dates_by_the_data_not_the_run():
    d = pe.compact(snap(), AT)
    assert (d["count"], len(d["points"][0]["articles"])) == (pe.MAX_POINTS, pe.MAX_ARTICLES)
    assert d["fetched_at"] == AT - 900
    assert "gdeltproject.org" in d["source"]


@pytest.mark.parametrize("bad", [{"events": 0}, {"latest_file": None}, {"latest_file": "20261228010000"}])
def test_refuses_empty_or_old_data(bad):
    with pytest.raises(ValueError):
        pe.compact(snap(**bad), AT)
