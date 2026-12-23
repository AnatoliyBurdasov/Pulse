"""Program files are remembered by the browser; API answers never are."""
import contextlib
import gzip
import http.client
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import server


class StaticCacheTests(unittest.TestCase):
    def test_repeat_visit_downloads_nothing(self):
        with tempfile.TemporaryDirectory() as td, contextlib.ExitStack() as stack:
            path = Path(td)
            for k, v in {"DATA": path, "DB": path / "pulse.sqlite3", "PREVIEW": False, "URLS": []}.items():
                stack.enter_context(patch.object(server, k, v, create=True))
            server.initialize()
            httpd = server.Server(("127.0.0.1", 0), server.Handler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            stack.callback(httpd.server_close)
            stack.callback(httpd.shutdown)

            def get(url, headers=None):
                c = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=10)
                try:
                    c.request("GET", url, headers=headers or {})
                    r = c.getresponse()
                    return r.status, r.headers, r.read()
                finally:
                    c.close()

            status, first, body = get("/pupil.js")
            self.assertEqual((status, first["Cache-Control"]), (200, "no-cache"))
            self.assertEqual(body, (server.PUBLIC / "pupil.js").read_bytes())
            status, again, body = get("/pupil.js", {"If-None-Match": first["ETag"]})
            self.assertEqual((status, body), (304, b""))
            self.assertIn("Content-Security-Policy", again)
            self.assertEqual(get("/pupil.js", {"If-None-Match": 'W/"old"'})[0], 200)
            font = next(server.PUBLIC.glob("*.woff2")).name
            self.assertEqual(get("/" + font)[1]["Cache-Control"], "max-age=604800")
            status, api, _ = get("/api/teacher/session", {"If-None-Match": first["ETag"]})
            self.assertEqual((status, api["Cache-Control"], api["ETag"]), (200, "no-store", None))


if __name__ == "__main__":
    unittest.main()
