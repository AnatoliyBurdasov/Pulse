"""Recording for a work: teacher uploads, only a signed-in pupil downloads, also through the tunnel."""
import base64
import contextlib
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import server
import tunnel
from usage_meter import UsageMeter

SOUND = b"ID3" + bytes(range(256)) * 40


class AudioTests(unittest.TestCase):
    def test_upload_access_and_removal(self):
        with tempfile.TemporaryDirectory() as td, contextlib.ExitStack() as stack:
            path = Path(td)
            for k, v in {"DATA": path, "DB": path / "pulse.sqlite3", "PREVIEW": False, "URLS": []}.items():
                stack.enter_context(patch.object(server, k, v, create=True))
            # Login limits are process-wide: keep this test's attempts out of other tests.
            stack.enter_context(patch.object(server, "ATTEMPTS", {}))
            server.initialize()
            teacher = server.Server(("127.0.0.1", 0), server.Handler)
            pupil = server.Server(("127.0.0.1", 0), server.StudentHandler)
            lesson = tunnel.Lesson(pupil, UsageMeter(path / "ngrok_usage.sqlite3"))
            origin = "https://pulse-test.ngrok-free.dev"
            lesson.origin, lesson.provider, lesson.state = origin, "ngrok", "ready"
            stack.enter_context(patch.object(server, "LESSON", lesson))
            for httpd in (teacher, pupil):
                threading.Thread(target=httpd.serve_forever, daemon=True).start()
                stack.callback(httpd.server_close)
                stack.callback(httpd.shutdown)

            def req(httpd, url, method="GET", data=None, headers=None, wanted=200):
                c = http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=10)
                try:
                    c.request(method, url, None if data is None else json.dumps(data),
                              {"Content-Type": "application/json", **(headers or {})})
                    r = c.getresponse()
                    b = r.read()
                    self.assertEqual(r.status, wanted, (url, b[:200]))
                    return b, dict(r.getheaders())
                finally:
                    c.close()

            _, h = req(teacher, "/api/teacher/login", "POST", {"password": (path / "teacher.txt").read_text().strip()})
            auth = {"Cookie": h["Set-Cookie"].split(";")[0]}

            def t(url, method="GET", data=None, wanted=200):
                return req(teacher, "/api/" + url, method, data, auth, wanted)

            question = dict(type="short", prompt="Demo", answer="ok", options=[], points=1)
            w = json.loads(t("works", "POST", dict(title="Listening", status="active", questions=[question]))[0])
            upload = {"data": base64.b64encode(SOUND).decode()}
            req(teacher, "/api/audio/" + w["id"], "POST", upload, wanted=401)
            t("audio/" + w["id"], "POST", {"data": base64.b64encode(b"not audio").decode()}, 400)
            t("audio/unknown", "POST", upload, 404)
            t("audio/" + w["id"], "POST", upload)
            self.assertEqual(json.loads(t("audio")[0])["works"], {w["id"]: [1]})
            body, h = t("audio/" + w["id"] + "/1")
            self.assertEqual((body, h["Content-Type"]), (SOUND, "audio/mpeg"))
            self.assertIn("media-src 'self' blob:", h["Content-Security-Policy"])

            t("tunnel/share", "POST", dict(id=w["id"], origin=origin))
            remote = {"Host": origin[8:], "Origin": origin, "X-Forwarded-Proto": "https", "X-Forwarded-For": "192.0.2.1"}
            join = "/api/join/" + w["code"]
            req(pupil, join + "/audio/1", headers=remote, wanted=401)
            req(pupil, "/api/audio/" + w["id"] + "/1", headers={**remote, **auth}, wanted=404)
            req(pupil, "/audio.html", headers=remote, wanted=404)
            body, h = req(pupil, join + "/login", "POST", {"name": "Demo Pupil", "pin": "123456"}, remote)
            self.assertEqual(json.loads(body)["work"]["audio"], [1])
            signed = {**remote, "Cookie": h["Set-Cookie"].split(";")[0]}
            body, h = req(pupil, join + "/audio/1", headers=signed)
            self.assertEqual((body, h["Content-Type"]), (SOUND, "audio/mpeg"))
            req(pupil, join + "/audio/1", "POST", {}, signed, 404)

            # A second recording is added after the first, not instead of it.
            second = SOUND + b"two"
            t("audio/" + w["id"], "POST", {"data": base64.b64encode(second).decode()})
            self.assertEqual(json.loads(req(pupil, join, headers=signed)[0])["work"]["audio"], [1, 2])
            self.assertEqual(req(pupil, join + "/audio/2", headers=signed)[0], second)
            t("audio/" + w["id"] + "/1", "DELETE")
            req(pupil, join + "/audio/1", headers=signed, wanted=404)
            self.assertEqual(json.loads(req(pupil, join, headers=signed)[0])["work"]["audio"], [2])

            # The file saved by the previous version (no number) is still played.
            (path / "audio" / (w["id"] + ".mp3")).write_bytes(SOUND)
            self.assertEqual(json.loads(t("audio")[0])["works"], {w["id"]: [0, 2]})
            self.assertEqual(req(pupil, join + "/audio/0", headers=signed)[0], SOUND)
            t("audio/" + w["id"], "DELETE")
            self.assertNotIn("audio", json.loads(req(pupil, join, headers=signed)[0])["work"])
            t("audio/" + w["id"], "POST", upload)
            t("works/" + w["id"], "DELETE")
            self.assertEqual(list((path / "audio").iterdir()), [])


if __name__ == "__main__":
    unittest.main()
