"""News wire: dates, the Cuba keywords, dead feeds reported, and the silent-AIS status. No network."""
import io
import sys
import time
import unittest
from email.utils import formatdate
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_security import launch  # noqa: E402  runs launch.py from a throwaway copy, never the real database

live_feeds = sys.modules["live_feeds"]


def rss(*items):
    body = "".join(f"<item><title>{t}</title><link>https://x.com/{i}</link>{f'<pubDate>{formatdate(w)}</pubDate>' if w else ''}</item>"
                   for i, (t, w) in enumerate(items))
    return f"<rss><channel>{body}</channel></rss>".encode()


class NewsTest(unittest.TestCase):
    def fetch(self, xml):
        with mock.patch.object(launch, "is_public_url", return_value=True), \
             mock.patch.object(launch.FEED_OPENER, "open", return_value=io.BytesIO(xml)):
            return launch.fetch_one_feed(("TEST", "https://x.com/rss", None, None), time.time())

    def test_cuba_is_on_the_wire_with_its_time(self):
        now = int(time.time())
        events, status = self.fetch(rss(("Trump says US hit military targets in Cuba", now - 600)))
        self.assertEqual(events[0]["theater"], "Cuba & Florida Straits")
        self.assertEqual(int(events[0]["published"]), now - 600)
        self.assertTrue(status["ok"])

    def test_old_stories_are_dropped(self):
        events, _ = self.fetch(rss(("Cuba blackout", time.time() - 30 * 86400), ("Cuba strike", time.time())))
        self.assertEqual([e["title"] for e in events], ["Cuba strike"])

    def test_chip_exports_are_not_a_taiwan_strait_signal(self):
        self.assertIsNone(launch.classify_headline("Trump will not sign bill on AI chip exports")["gate"])

    def test_a_dead_feed_is_reported(self):
        events, status = self.fetch(b"<html>blocked")
        self.assertEqual(events, [])
        self.assertFalse(status["ok"])
        self.assertIn("ParseError", status["error"])

    def test_connected_but_silent_ais_is_not_live(self):
        ais = live_feeds.Ais.__new__(live_feeds.Ais)
        ais.vessels, ais.lock, ais.connected, ais.error, ais.msgs = {}, live_feeds.threading.Lock(), True, None, 0
        ais.status, ais.since = "live", 1798440000
        with mock.patch.object(live_feeds.time, "time", return_value=1798440000 + 600):
            self.assertEqual(ais.snapshot()["status"], "silent")
        with mock.patch.object(live_feeds.time, "time", return_value=live_feeds.AIS_ENDS + 5):
            self.assertEqual(ais.snapshot()["status"], "ended")


if __name__ == "__main__":
    unittest.main()
