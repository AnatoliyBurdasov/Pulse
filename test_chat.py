"""Messages between the teacher and one pupil: private, only during the test, also through the tunnel."""
import base64
import contextlib
import io
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
import wave
from unittest.mock import patch
import chat
import server
import tunnel
from usage_meter import UsageMeter


def recording(seconds, rate=16000):
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x01" * int(rate * seconds))
    return base64.b64encode(out.getvalue()).decode()


class ChatTests(unittest.TestCase):
    def test_private_thread_during_test_only(self):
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
            w = json.loads(t("works", "POST", dict(title="Chat", status="active", questions=[question]))[0])
            wid, join = w["id"], "/api/join/" + w["code"]
            lesson.grants.add(w["code"])
            remote = {"Host": "pulse-test.ngrok-free.dev", "X-Forwarded-Proto": "https", "Origin": origin,
                      "X-Forwarded-For": "203.0.113.5"}

            def p(url, method="GET", data=None, cookie=None, wanted=200):
                b, h = req(pupil, join + url, method, data, {**remote, **({"Cookie": cookie} if cookie else {})}, wanted)
                return json.loads(b), h

            def sign_in(name):
                view, h = p("/login", "POST", {"name": name, "pin": "1234"})
                return view["student"]["id"], h["Set-Cookie"].split(";")[0]

            first, one = sign_in("Test One")
            second, two = sign_in("Test Two")
            p("/chat", wanted=401)
            p("/chat", "POST", {"text": "hi"}, wanted=401)
            p("/chat", "POST", {"text": "question"}, one)
            t("works/" + wid + "/chat/" + first, "POST", {"text": "answer"})
            self.assertEqual([(m["teacher"], m["text"]) for m in p("/chat", cookie=one)[0]["messages"]],
                             [(False, "question"), (True, "answer")])
            self.assertEqual(len(p("", cookie=one)[0]["work"]["chat"]), 2)
            self.assertEqual(p("/chat", cookie=two)[0]["messages"], [])
            self.assertEqual(p("", cookie=two)[0]["work"]["chat"], [])
            threads = json.loads(t("works/" + wid)[0])["chat"]
            self.assertEqual((list(threads), threads[first]["unread"]), ([first], 1))
            waiting = json.loads(t("chat/unread")[0])["items"]
            self.assertEqual([(x["work"], x["student"], x["name"], x["count"]) for x in waiting],
                             [(wid, first, "Test One", 1)])
            req(teacher, "/api/chat/unread", wanted=401)
            req(pupil, "/api/chat/unread", headers=remote, wanted=404)
            t("works/" + wid + "/chat/" + first, "PATCH", {})
            self.assertEqual(json.loads(t("chat/unread")[0])["items"], [])
            self.assertEqual(json.loads(t("works/" + wid)[0])["chat"][first]["unread"], 0)

            for bad in ({"text": "  "}, {"text": "x" * 501}, {"text": 5}, {"text": "a", "teacher": True}):
                p("/chat", "POST", bad, one, 400)
            t("works/" + wid + "/chat/unknown", "POST", {"text": "x"}, 404)
            req(teacher, "/api/works/" + wid + "/chat/" + first, "POST", {"text": "x"}, wanted=401)
            # A pupil cannot reach the teacher routes through the tunnel, or write from another site.
            req(pupil, "/api/works/" + wid + "/chat/" + first, "POST", {"text": "x"}, remote, wanted=404)
            req(pupil, join + "/chat", "POST", {"text": "x"},
                {**remote, "Origin": "https://evil.example", "Cookie": one}, wanted=403)

            sent = p("/chat/voice", "POST", {"voice": recording(2)}, one)[0]["messages"][-1]
            self.assertEqual((sent["voice"], sent["text"], sent["teacher"]), (2, "", False))
            mine = "/voice/" + str(sent["id"])
            sound, h = req(pupil, join + mine, headers={**remote, "Cookie": one})
            self.assertIn(h["Content-Type"], ("audio/mp4", "audio/wav"))
            self.assertGreater(len(sound), 100)
            req(pupil, join + mine, headers={**remote, "Cookie": two}, wanted=404)
            req(pupil, join + mine, headers=remote, wanted=401)
            reply = json.loads(t("works/" + wid + "/chat/" + first + "/voice", "POST", {"voice": recording(60)})[0])
            self.assertEqual((reply["messages"][-1]["voice"], reply["messages"][-1]["teacher"]), (60, True))
            t("works/" + wid + "/chat/" + first + "/" + str(sent["id"]))
            t("works/" + wid + "/chat/" + second + "/" + str(sent["id"]), wanted=404)
            req(teacher, "/api/works/" + wid + "/chat/" + first + "/" + str(sent["id"]), wanted=401)
            self.assertEqual(json.loads(t("works/" + wid)[0])["chat"][first]["messages"][-2]["voice"], 2)
            # The pupil page opened directly on the teacher's computer uses the other server.
            local = "/api/join/" + w["code"] + "/chat/voice"
            req(teacher, local, "POST", {"voice": recording(2)}, {"Cookie": one, "Origin":
                "http://127.0.0.1:%d" % teacher.server_port, "X-Pulse": "1"})
            for bad in ({"voice": "????"}, {"voice": base64.b64encode(b"not a sound").decode()},
                        {"voice": recording(2, 8000)}, {"voice": recording(0.1)}, {"text": "x"}):
                p("/chat/voice", "POST", bad, one, 400)
            p("/chat/voice", "POST", {"voice": recording(61.02)}, one, 413)
            p("/chat/voice", "POST", {"voice": recording(2)}, wanted=401)
            p("/chat", "POST", {"voice": recording(0.6)}, one, 413)

            p("", "PATCH", {"studentId": first, "answers": ["ok"], "submit": True, "revisionNumber": 0}, one)
            p("/chat", "POST", {"text": "late"}, one, 409)
            p("/chat", cookie=one, wanted=409)
            self.assertNotIn("chat", p("", cookie=one)[0]["work"])
            p("/chat/voice", "POST", {"voice": recording(2)}, one, 409)
            req(pupil, join + mine, headers={**remote, "Cookie": one}, wanted=409)
            t("works/" + wid + "/chat/" + first + "/" + str(sent["id"]))
            t("works/" + wid + "/chat/" + first, "POST", {"text": "late"}, 409)
            self.assertEqual(len(json.loads(t("works/" + wid)[0])["chat"][first]["messages"]), 5)

            for _ in range(20):
                p("/chat", "POST", {"text": "again"}, two)
            p("/chat", "POST", {"text": "too fast"}, two, 429)

            self.assertNotIn("order", json.loads(t("works/" + wid)[0]))
            t("works/" + wid, "DELETE")
            with server.database() as db:
                self.assertGreater(db.execute("SELECT count(*) FROM messages").fetchone()[0], 0)
            removed=json.loads(t("works/"+wid)[0])
            t("trash/"+wid+"/purge","POST",dict(title=removed["title"],questions=len(removed["questions"]),students=len(removed["students"]),confirm=True))
            with server.database() as db:
                self.assertEqual(db.execute("SELECT count(*) FROM messages").fetchone()[0], 0)
                self.assertEqual(db.execute("SELECT count(*) FROM voices").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
