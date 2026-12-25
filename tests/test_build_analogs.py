"""
test_build_analogs.py - the analog maths, on fixed numbers, with no network (5 Dec 2026).

    python -m unittest tests.test_build_analogs -v
"""

# =============================================================================
# 1. SETUP
# =============================================================================
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import build_analogs as ba  # noqa: E402


def weekdays(start, n):
    d, out = date.fromisoformat(start), []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def series(start, values):
    return list(zip(weekdays(start, len(values)), values))


# =============================================================================
# 2. CHANGE AND REACTION
# =============================================================================
class TestReaction(unittest.TestCase):
    def test_change_units(self):
        self.assertAlmostEqual(ba.change(100, 103, "pct"), 3.0)
        self.assertAlmostEqual(ba.change(4.10, 4.25, "bp"), 15.0)
        self.assertAlmostEqual(ba.change(21.51, 30.02, "pt"), 8.51)

    def test_base_is_last_close_before_t0_across_a_weekend(self):
        obs = [("2021-03-19", 100.0), ("2021-03-22", 110.0), ("2021-03-23", 121.0), ("2021-03-24", 99.0)]
        # t0 on a Saturday: base is Friday 19th, +1 is Monday 22nd
        self.assertAlmostEqual(ba.reaction(obs, "2021-03-20", 1, "pct"), 10.0)
        # t0 Tuesday: base is Monday 22nd, +1 is the t0 close, +2 the day after
        self.assertAlmostEqual(ba.reaction(obs, "2021-03-23", 1, "pct"), 10.0)
        self.assertAlmostEqual(ba.reaction(obs, "2021-03-23", 2, "pct"), -10.0)

    def test_reaction_is_none_past_the_data_or_before_it(self):
        obs = series("2021-03-01", [100, 101, 102])
        self.assertIsNone(ba.reaction(obs, "2021-03-02", 5, "pct"))
        self.assertIsNone(ba.reaction(obs, "2021-02-01", 1, "pct"))


# =============================================================================
# 3. NOISE
# =============================================================================
class TestNoise(unittest.TestCase):
    def test_noise_sd_of_alternating_series(self):
        # bp series alternating 1.00, 1.01: every 1-step change is +-1bp, MAD = 1
        obs = series("2019-01-01", [1.00 + 0.01 * (i % 2) for i in range(400)])
        t0 = obs[380][0]
        self.assertAlmostEqual(ba.noise_sd(obs, t0, 1, "bp"), 1.4826, places=4)

    def test_a_few_extreme_days_do_not_inflate_the_noise(self):
        vals = [1.00 + 0.01 * (i % 2) for i in range(400)]
        vals[200] = 9.0                                   # one crash-and-recover day in the lookback
        obs = series("2019-01-01", vals)
        self.assertAlmostEqual(ba.noise_sd(obs, obs[380][0], 1, "bp"), 1.4826, places=4)

    def test_noise_sd_none_when_history_is_short(self):
        obs = series("2019-01-01", [100 + i for i in range(50)])
        self.assertIsNone(ba.noise_sd(obs, obs[45][0], 1, "pct"))


# =============================================================================
# 4. BASKETS
# =============================================================================
class TestBasket(unittest.TestCase):
    def test_late_listed_member_is_dropped_and_rest_averaged(self):
        a = series("2021-01-01", [100, 110, 121])      # +10%, +10%
        b = series("2021-01-01", [100, 90, 81])        # -10%, -10%
        late = series("2021-01-05", [50, 60])          # listed after the window starts
        obs, used, dropped = ba.basket_series({"A": a, "B": b, "LATE": late}, a[0][0], a[-1][0])
        self.assertEqual(used, ["A", "B"])
        self.assertEqual(dropped, ["LATE"])
        self.assertEqual([round(v, 6) for _, v in obs], [100.0, 100.0, 100.0])

    def test_window_ending_on_a_sunday_keeps_members_that_close_friday(self):
        a = series("2021-01-04", [100, 101, 102, 103, 104])   # Mon 4 .. Fri 8 Jan
        obs, used, dropped = ba.basket_series({"A": a}, "2021-01-04", "2021-01-10")
        self.assertEqual((used, dropped, obs[-1][0]), (["A"], [], "2021-01-08"))

    def test_basket_window_reaches_plus_20_trading_days_over_year_end(self):
        # Red Sea: base Fri 15 Dec 2023; +20 trading days (Christmas, New Year, MLK off) is 17 Jan
        end = ba.shift("2023-12-18", ba.BASKET_AFTER_DAYS - ba.END_SLACK_DAYS)
        self.assertGreaterEqual(end, "2024-01-17")
        self.assertLessEqual(ba.BASKET_AFTER_DAYS, ba.FETCH_AFTER_DAYS)

    def test_empty_basket(self):
        obs, used, dropped = ba.basket_series({"A": None}, "2021-01-01", "2021-01-05")
        self.assertEqual((obs, used, dropped), ([], [], ["A"]))


# =============================================================================
# 5. ONE EVENT
# =============================================================================
class TestBuildEvent(unittest.TestCase):
    def setUp(self):
        self.closes = series("2020-01-01", [100.0] * 300 + [102.0] * 30)
        self.t0 = self.closes[300][0]
        self.event = {"id": "e", "t0": self.t0}
        self.catalog = [
            {"id": "brent", "unit": "pct", "source": "fred", "symbols": ["X"]},
            {"id": "tankers", "unit": "pct", "source": "alpaca", "symbols": ["T1"]},
            {"id": "market", "unit": "pct", "source": "alpaca", "symbols": ["SPY"]},
        ]

    def test_only_fred_data_nulls_alpaca_rows_with_the_reason(self):
        out = ba.build_event(self.event, self.catalog, {"brent": self.closes},
                             {"tankers": "no Alpaca keys", "market": "no Alpaca keys"})
        self.assertAlmostEqual(out["results"]["brent"]["h"]["1"], 2.0)
        self.assertIsNone(out["results"]["brent"]["x"])
        self.assertIsNone(out["results"]["tankers"]["h"])
        self.assertEqual(out["results"]["tankers"]["note"], "no Alpaca keys")
        self.assertEqual(out["base_date"], self.closes[299][0])

    def test_excess_is_versus_market_for_alpaca_series_only(self):
        spy = series("2020-01-01", [100.0] * 300 + [101.0] * 30)
        out = ba.build_event(self.event, self.catalog,
                             {"brent": self.closes, "tankers": self.closes, "market": spy}, {})
        self.assertAlmostEqual(out["results"]["tankers"]["x"]["5"], 1.0)
        self.assertIsNone(out["results"]["market"]["x"])
        self.assertIsNone(out["results"]["brent"]["x"])

    def test_bond_funds_and_gold_get_no_excess(self):
        spy = series("2020-01-01", [100.0] * 300 + [101.0] * 30)
        cat = self.catalog + [{"id": "tlt", "unit": "pct", "source": "alpaca", "symbols": ["TLT"], "no_excess": True}]
        out = ba.build_event(self.event, cat, {"tlt": self.closes, "market": spy}, {})
        self.assertIsNotNone(out["results"]["tlt"]["h"])
        self.assertIsNone(out["results"]["tlt"]["x"])


class TestMain(unittest.TestCase):
    def test_only_approved_events_are_measured(self):
        import json, tempfile
        cat = {"sectors": [], "regions": {"gulf": "Gulf"}, "series": [], "events": [
            {"id": "ok", "status": "approved", "t0": "2021-03-23"},
            {"id": "wait", "status": "proposed", "label": "Not yet", "scope": "region", "region": "gulf",
             "kind": "attack", "t0": "2021-03-24"}]}
        with tempfile.TemporaryDirectory() as d:
            cpath, opath = Path(d) / "c.json", Path(d) / "o.json"
            cpath.write_text(json.dumps(cat), encoding="utf-8")
            saved = (ba.CATALOG, ba.OUTPUT, ba.APP, ba.fred_key, ba.alpaca_keys, ba.WATCHLIST, ba.WATCH_OUTPUT)
            ba.CATALOG, ba.OUTPUT, ba.APP = cpath, opath, Path(d)
            ba.WATCHLIST, ba.WATCH_OUTPUT = Path(d) / "watchlist.txt", Path(d) / "w.json"
            ba.fred_key, ba.alpaca_keys = (lambda: None), (lambda: None)
            try:
                ba.main()
            finally:
                ba.CATALOG, ba.OUTPUT, ba.APP, ba.fred_key, ba.alpaca_keys, ba.WATCHLIST, ba.WATCH_OUTPUT = saved
            out = json.loads(opath.read_text(encoding="utf-8"))
        self.assertEqual([e["id"] for e in out["events"]], ["ok"])
        self.assertEqual([p["id"] for p in out["pending"]], ["wait"])
        self.assertNotIn("results", out["pending"][0])
        self.assertEqual(out["regions"], {"gulf": "Gulf"})


class TestWatchlist(unittest.TestCase):
    def test_parse_tickers_labels_units_and_fred(self):
        series, errors = ba.parse_watchlist("# my funds\nxop\nBNO, Brent fund\n\nfred:DGS30, 30Y yield, bp\nxop\n")
        self.assertEqual(errors, [])
        self.assertEqual([(s["id"], s["label"], s["unit"], s["source"], s["symbols"]) for s in series], [
            ("w_alpaca_xop", "XOP", "pct", "alpaca", ["XOP"]),
            ("w_alpaca_bno", "Brent fund", "pct", "alpaca", ["BNO"]),
            ("w_fred_dgs30", "30Y yield", "bp", "fred", ["DGS30"])])
        self.assertTrue(all(s["sector"] == "watchlist" and s["watch"] for s in series))

    def test_bad_lines_are_reported_not_fetched(self):
        series, errors = ba.parse_watchlist("../etc/passwd\nSPY, x, percent\nhttps://evil\nOK1")
        self.assertEqual([s["symbols"][0] for s in series], ["OK1"])
        self.assertEqual(len(errors), 3)
        self.assertIn("line 1", errors[0])

    def test_list_is_capped(self):
        series, errors = ba.parse_watchlist("\n".join(f"T{i}" for i in range(ba.WATCH_MAX + 5)))
        self.assertEqual(len(series), ba.WATCH_MAX)
        self.assertEqual(len(errors), 1)

    def test_build_writes_only_the_local_file_and_empties_it_with_the_list(self):
        import json, tempfile
        with tempfile.TemporaryDirectory() as d:
            saved = (ba.WATCHLIST, ba.WATCH_OUTPUT, ba.APP, ba.gather)
            ba.APP = Path(d)
            ba.WATCHLIST, ba.WATCH_OUTPUT = Path(d) / "watchlist.txt", Path(d) / "w.json"
            closes = series("2020-01-01", [100.0] * 300 + [103.0] * 30)
            ba.gather = lambda ev, ser, *a: ({s["id"]: closes for s in ser}, {}, {})
            try:
                ba.WATCHLIST.write_text("XOP, E&P fund", encoding="utf-8")
                ev = {"id": "e1", "t0": closes[300][0]}
                cat = {"series": [{"id": "market", "unit": "pct", "source": "alpaca", "symbols": ["SPY"]}]}
                ba.build_watchlist([ev], cat, None, ("k", "s"), {"alpaca_feed": "sip"})
                out = json.loads(ba.WATCH_OUTPUT.read_text(encoding="utf-8"))
                self.assertEqual(list(out["results"]["e1"]), ["w_alpaca_xop"])
                self.assertAlmostEqual(out["results"]["e1"]["w_alpaca_xop"]["h"]["1"], 3.0)
                self.assertEqual(out["rung"]["id"], "watchlist")
                ba.WATCHLIST.unlink()
                ba.build_watchlist([ev], cat, None, None, {})
                out = json.loads(ba.WATCH_OUTPUT.read_text(encoding="utf-8"))
                self.assertEqual((out["series"], out["results"]["e1"]), ([], {}))
            finally:
                ba.WATCHLIST, ba.WATCH_OUTPUT, ba.APP, ba.gather = saved


class TestKeyFile(unittest.TestCase):
    def test_bare_env_and_powershell_lines_all_give_the_value(self):
        self.assertEqual(ba.key_value("PKABC123"), "PKABC123")
        self.assertEqual(ba.key_value("APCA_API_KEY_ID=PKABC123"), "PKABC123")
        self.assertEqual(ba.key_value('$env:APCA_API_SECRET_KEY = "s3cr/et+x"'), "s3cr/et+x")
        self.assertEqual(ba.key_value("  'quoted'  "), "quoted")
        self.assertEqual(ba.key_value('$env:APCA_API_KEY_ID = "PKABC123";'), "PKABC123")


if __name__ == "__main__":
    unittest.main()
