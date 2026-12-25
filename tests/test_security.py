"""
test_security.py - STRATCOM server hardening (24 Nov 2026).

Runs the real launch.py from a throwaway copy of the app, so the real stratcom.db is never touched.

    python -m unittest tests.test_security -v
"""

# =============================================================================
# 1. SETUP: import launch.py from a temporary copy of the app
# =============================================================================
import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
TMP = Path(tempfile.mkdtemp(prefix="stratcom_test_"))
for name in ("launch.py", "live_feeds.py", "index.html"):
    shutil.copy2(APP / name, TMP / name)
for folder in ("css", "js", "data"):          # static mounts only need to exist
    (TMP / folder).mkdir()
(TMP / "js" / "main.js").write_text("// test")
(TMP / "css" / "hud.css").write_text("/* test */")
sys.path.insert(0, str(TMP))

import launch                                   # noqa: E402
from fastapi.testclient import TestClient       # noqa: E402

if Path(launch.DB_PATH).parent != TMP:
    raise RuntimeError("refusing to run: tests would write to the real stratcom.db")

client = TestClient(launch.app, base_url="http://localhost")
SITE = {"id": "SOV_123", "name": "Field Office", "host": "GHA", "lat": 5.6, "lng": -0.19}
FEED = {"source_name": "Test Feed", "url": "https://example.org/rss.xml"}


# =============================================================================
# 2. SOVEREIGN SITES: ids and text the browser will render
# =============================================================================
class SovereignSiteTests(unittest.TestCase):
    def test_valid_site_accepted(self):
        self.assertEqual(client.post("/api/sovereign/sites", json=SITE).status_code, 200)

    def test_id_with_markup_refused(self):
        bad = dict(SITE, id='x"><img src=x onerror=alert(1)>')
        self.assertEqual(client.post("/api/sovereign/sites", json=bad).status_code, 422)

    def test_overlong_name_refused(self):
        self.assertEqual(client.post("/api/sovereign/sites", json=dict(SITE, name="A" * 500)).status_code, 422)

    def test_out_of_range_coordinates_refused(self):
        self.assertEqual(client.post("/api/sovereign/sites", json=dict(SITE, lat=123.0)).status_code, 422)


# =============================================================================
# 3. CUSTOM FEEDS: only public http(s) URLs, bounded reads
# =============================================================================
class FeedTests(unittest.TestCase):
    def test_https_feed_accepted(self):
        self.assertEqual(client.post("/api/osint/feeds", json=FEED).status_code, 200)

    def test_file_url_refused(self):
        bad = dict(FEED, url="file:///C:/Windows/win.ini")
        self.assertEqual(client.post("/api/osint/feeds", json=bad).status_code, 422)

    def test_private_and_loopback_hosts_are_not_public(self):
        for url in ("http://127.0.0.1:8080/", "http://localhost/", "http://192.168.1.1/feed",
                    "http://10.0.0.5/", "http://169.254.169.254/latest", "http://[::1]/"):
            self.assertFalse(launch.is_public_url(url), url)

    def test_public_ip_is_public(self):
        self.assertTrue(launch.is_public_url("https://1.1.1.1/rss"))

    def test_redirect_to_private_host_blocked(self):
        import urllib.error
        import urllib.request
        req = urllib.request.Request("https://1.1.1.1/rss")
        with self.assertRaises(urllib.error.URLError):
            launch.PublicOnlyRedirects().redirect_request(req, None, 302, "Found", {}, "http://127.0.0.1:8080/")

    def test_oversized_feed_body_rejected(self):
        big = io.BytesIO(b"x" * (launch.MAX_FEED_BYTES + 1))
        self.assertIsNone(launch.read_capped(big))

    def test_normal_feed_body_returned(self):
        self.assertEqual(launch.read_capped(io.BytesIO(b"<rss/>")), b"<rss/>")


# =============================================================================
# 4. HOST HEADER: blocks DNS rebinding; keeps localhost and Tailscale Serve working
# =============================================================================
class HostTests(unittest.TestCase):
    def test_foreign_host_refused(self):
        r = client.get("/api/health", headers={"host": "evil.example"})
        self.assertEqual(r.status_code, 400)

    def test_localhost_allowed(self):
        self.assertEqual(client.get("/api/health", headers={"host": "localhost:8080"}).status_code, 200)

    def test_tailscale_serve_host_allowed(self):
        r = client.get("/api/health", headers={"host": "example-pc.tail1a2b3c.ts.net"})
        self.assertEqual(r.status_code, 200)


# =============================================================================
# 5. CACHING: app files are revalidated on every load, so a new main.js never meets old modules
# =============================================================================
class CacheTests(unittest.TestCase):
    def test_app_scripts_and_styles_must_be_revalidated(self):
        for path in ("/", "/js/main.js", "/css/hud.css"):
            r = client.get(path, headers={"host": "localhost"})
            self.assertEqual(r.status_code, 200, path)
            self.assertIn("no-cache", r.headers.get("cache-control", ""), path)

    def test_api_responses_are_not_changed_by_the_cache_rule(self):
        r = client.get("/api/health", headers={"host": "localhost"})
        self.assertNotIn("no-cache", r.headers.get("cache-control", ""))


if __name__ == "__main__":
    unittest.main()
