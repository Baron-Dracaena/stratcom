"""
test_market_boundary.py - StratCom outputs scenarios only; nothing in it can trade (5 Dec 2026).

Scans the app's own code for any route to a brokerage: Alpaca's trading hosts, order or
position paths, trading SDKs, and Schwab (licensed content that must stay out of a public repo).
Also checks that key files and the raw market-data cache are gitignored.

    python -m unittest tests.test_market_boundary -v
"""

# =============================================================================
# 1. SETUP
# =============================================================================
import re
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
SKIP_DIRS = {".venv", "venv", "tests", "__pycache__", ".market_cache", "node_modules", "docs"}
FORBIDDEN = [
    r"api\.alpaca\.markets",          # trading host (data.alpaca.markets is allowed)
    r"paper-api",
    r"/v2/orders",
    r"/v2/positions",
    r"alpaca[-_]trade[-_]api",
    r"TradingClient",
    r"schwab",
]
PATTERN = re.compile("|".join(FORBIDDEN), re.IGNORECASE)


def code_files():
    for p in APP.rglob("*"):
        if p.suffix in {".py", ".js", ".mjs", ".html", ".json"} and not (SKIP_DIRS & set(p.relative_to(APP).parts)):
            yield p


# =============================================================================
# 2. NO PATH TO A TRADE
# =============================================================================
class TestNoTradingPath(unittest.TestCase):
    def test_no_trading_hosts_paths_or_sdks(self):
        hits = []
        for p in code_files():
            for n, line in enumerate(p.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
                # data.alpaca.markets is the one allowed Alpaca host
                if PATTERN.search(line.replace("data.alpaca.markets", "")):
                    hits.append(f"{p.relative_to(APP)}:{n}: {line.strip()[:120]}")
        self.assertEqual(hits, [])

    def test_scanner_catches_a_trading_host(self):
        self.assertTrue(PATTERN.search("https://paper-api.alpaca.markets/v2/orders"))
        self.assertFalse(PATTERN.search("https://data.alpaca.markets/v2/stocks/bars".replace("data.alpaca.markets", "")))


# =============================================================================
# 3. SECRETS AND RAW DATA STAY OUT OF THE REPO
# =============================================================================
class TestGitignore(unittest.TestCase):
    def test_keys_env_and_raw_cache_are_ignored(self):
        lines = {l.strip() for l in (APP / ".gitignore").read_text(encoding="utf-8").splitlines()}
        for rule in ("*.key", ".env", "tools/.market_cache/"):
            self.assertIn(rule, lines)

    def test_owner_watchlist_and_its_results_are_ignored(self):
        lines = {l.strip() for l in (APP / ".gitignore").read_text(encoding="utf-8").splitlines()}
        for rule in ("watchlist.txt", "data/*.local.json"):
            self.assertIn(rule, lines)

    def test_the_build_writes_watchlist_results_to_an_ignored_path(self):
        sys.path.insert(0, str(APP / "tools"))
        import build_analogs as ba
        self.assertEqual(ba.WATCHLIST.name, "watchlist.txt")
        self.assertTrue(ba.WATCH_OUTPUT.name.endswith(".local.json") and ba.WATCH_OUTPUT.parent.name == "data")


if __name__ == "__main__":
    unittest.main()
