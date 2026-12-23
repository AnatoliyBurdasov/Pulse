"""Local regressions for the economical ngrok mode (no live external traffic)."""
import contextlib
import gzip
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

class MeterTests(unittest.TestCase):
    def test_concurrent_persistence_and_month_rollover(self):
        with tempfile.TemporaryDirectory() as td:
            key = ["2026-12"]
            path = Path(td) / "meter.sqlite"
            meter = UsageMeter(path, lambda: key[0])
            def writer():
                for _ in range(30):
                    meter.record(123)
            threads = [threading.Thread(target=writer) for _ in range(4)]
            for t in threads: t.start()
            for t in threads: t.join()
            restored = UsageMeter(path, lambda: key[0])
            self.assertEqual(restored.snapshot()["requests"], 120)
            self.assertEqual(restored.snapshot()["bodyBytes"], 14760)
            self.assertEqual(restored.snapshot()["requestLimit"], 20000)
            self.assertFalse(restored.snapshot()["incomplete"])
            key[0] = "2027-01"
            self.assertEqual(restored.snapshot()["requests"], 0)
            restored.record(50)
            self.assertEqual(restored.snapshot()["requests"], 1)
            key[0] = "2026-12"
            self.assertEqual(restored.snapshot()["requests"], 120)

    def test_meter_error_is_nonfatal(self):
        with tempfile.TemporaryDirectory() as td:
            meter = UsageMeter(Path(td) / "missing" / "meter.sqlite")
            meter.record(123)
            self.assertTrue(meter.snapshot()["incomplete"])
            self.assertIsNone(meter.snapshot()["requests"])

    def test_presence_windows(self):
        s = server.new_student("test", 1)
        w = {"status": "active"}
        server.mark_presence(s, w, True)
        self.assertEqual(s["presenceTimeoutMs"], 85000)
        s["submittedAt"] = server.now()
        server.mark_presence(s, w, True)
        self.assertEqual(s["presenceTimeoutMs"], 150000)
        server.mark_presence(s, w, False)
        self.assertEqual(s["presenceTimeoutMs"], 20000)

class HttpUsageTests(unittest.TestCase):
    def test_full_100_question_work_submission_feedback_reopen_and_meter(self):
        with tempfile.TemporaryDirectory() as td, contextlib.ExitStack() as stack:
            path = Path(td)
            for k,v in {"DATA":path,"DB":path/"pulse.sqlite3","PREVIEW":False,"URLS":[]}.items():
                stack.enter_context(patch.object(server,k,v,create=True))
            server.initialize()
            teacher = server.Server(("127.0.0.1",0),server.Handler)
            pupil = server.Server(("127.0.0.1",0),server.StudentHandler)
            meter = UsageMeter(path/"ngrok_usage.sqlite3", lambda:"2026-12")
            lesson = tunnel.Lesson(pupil,meter)
            origin = "https://pulse-test.ngrok-free.dev"
            lesson.origin,lesson.provider,lesson.state=origin,"ngrok","ready"
            stack.enter_context(patch.object(server,"LESSON",lesson))
            for httpd in (teacher,pupil):
                threading.Thread(target=httpd.serve_forever,daemon=True).start()
                stack.callback(httpd.server_close)
                stack.callback(httpd.shutdown)
            def req(httpd, url, method="GET", data=None, headers=None, wanted=200):
                c = http.client.HTTPConnection("127.0.0.1",httpd.server_port,timeout=5)
                try:
                    c.request(method,url,None if data is None else json.dumps(data),
                              {"Content-Type":"application/json",**(headers or {})})
                    r=c.getresponse()
                    b=r.read()
                    h=dict(r.getheaders())
                    self.assertEqual(r.status,wanted,b[:200])
                    return b,h
                finally: c.close()
            _,h=req(teacher,"/api/teacher/login","POST",{"password":(path/"teacher.txt").read_text().strip()})
            auth={"Cookie":h["Set-Cookie"].split(";")[0]}
            def t(url, method="GET", data=None, wanted=200):
                b,_=req(teacher,"/api/"+url,method,data,auth,wanted)
                return json.loads(b)
            questions=[dict(type="short",prompt=f"Question {i}: write the word example.",answer="example",options=[],points=1) for i in range(100)]
            w=t("works","POST",dict(title="100 questions",status="active",showResults=True,questions=questions))
            url="/join/"+w["code"]
            t("tunnel/share","POST",dict(id=w["id"],origin=origin))
            self.assertEqual(t("tunnel")["usage"]["requests"],0)
            remote_headers={"Host":origin[8:],"Origin":origin,"X-Forwarded-Proto":"https",
                            "X-Forwarded-For":"192.0.2.1","Accept-Encoding":"gzip"}
            recorded=[]
            def r(url,method="GET",data=None,extra=None,wanted=200):
                b,h=req(pupil,url,method,data,{**remote_headers,**(extra or {})},wanted)
                recorded.append(len(b))
                return (gzip.decompress(b) if h.get("Content-Encoding")=="gzip" else b),h
            b,h=r("/pupil.js")
            self.assertEqual(h["Content-Encoding"],"gzip")
            # The compressed answer must be exactly the shipped pupil bundle. Idle intervals
            # are checked by behaviour in test_usage251_ui.js and test_critical_ui.js.
            self.assertEqual(b,(server.PUBLIC/"pupil.js").read_bytes())
            self.assertIn(b"ngrok-skip-browser-warning",b)
            b,h=r("/pupil.js",extra={"Accept-Encoding":"gzip;q=0"})
            self.assertNotIn("Content-Encoding",h)
            b,h=r(url)
            self.assertIn(b"pupil.js",b)
            b,h=r("/api"+url+"/login","POST",{"name":"Student","pin":"123456"})
            data=json.loads(b)
            self.assertEqual(len(data["work"]["questions"]),100)
            self.assertNotIn("answer",data["work"]["questions"][0])
            self.assertEqual(data["student"]["presenceTimeoutMs"],85000)
            cookie={"Cookie":h["Set-Cookie"].split(";")[0]}
            sid=data["student"]["id"]
            b,h=r("/api"+url,"PATCH",{"studentId":sid,"revisionNumber":0,"answers":["example"]*100,"submit":True},cookie)
            result=json.loads(b)
            self.assertTrue(result["student"]["submittedAt"])
            self.assertEqual(sum(result["student"]["grades"]),100)
            self.assertEqual(result["student"]["presenceTimeoutMs"],150000)
            self.assertEqual(h["Content-Encoding"],"gzip")
            self.assertLess(recorded[-1],len(b))
            # Teacher changes score and feedback while pupil remains on review screen.
            grades=[1]*99+[0.5]
            t("works/"+w["id"]+"/students/"+sid,"PATCH",{"grades":grades,"feedback":"Review question 100"})
            b,_=r("/api"+url,"PATCH",{"studentId":sid},cookie)
            self.assertEqual(json.loads(b)["student"]["grades"][-1],0.5)
            self.assertEqual(json.loads(b)["student"]["feedback"],"Review question 100")
            # Reopening does not reset answers; review refresh sees editable state.
            t("works/"+w["id"]+"/students/"+sid,"PATCH",{"reopen":True})
            b,_=r("/api"+url,"PATCH",{"studentId":sid},cookie)
            self.assertIsNone(json.loads(b)["student"]["submittedAt"])
            self.assertEqual(json.loads(b)["student"]["presenceTimeoutMs"],85000)
            r("/api/tunnel",wanted=404)
            # Teacher’s own monitoring and usage calls must not consume tunnel quota.
            t("works/"+w["id"])
            snap=t("tunnel")["usage"]
            self.assertEqual(snap["requests"],len(recorded))
            self.assertEqual(snap["bodyBytes"],sum(recorded))
            # Stopped tunnel cannot serve old sessions or increment meter.
            t("tunnel/stop","POST",{})
            req(pupil,url,headers=remote_headers,wanted=403)
            self.assertEqual(t("tunnel")["usage"],snap)
            self.assertEqual(t("works/"+w["id"])["students"][0]["answers"],["example"]*100)
if __name__=="__main__": unittest.main()
