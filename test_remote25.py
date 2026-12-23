"""Local HTTP regression tests. Provider processes and the Internet are simulated."""
import contextlib
import http.client
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import server
import tunnel

NGROK = "https://pulse-test.ngrok-free.dev"
CF = "https://pulse-test.trycloudflare.com"

class FakeProcess:
    def __init__(self, log):
        self.stdout = io.StringIO(log)
        self.exit = None
    def poll(self): return self.exit
    def terminate(self): self.exit = 0
    def kill(self): self.exit = -9
    def wait(self, timeout=None): return self.exit

def until(predicate, seconds=4):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if predicate(): return True
        time.sleep(.03)
    return False

class ProviderTests(unittest.TestCase):
    def test_missing_binary_safe(self):
        lesson=tunnel.Lesson(SimpleNamespace(server_port=8765))
        with patch.object(tunnel.shutil,"which",return_value=None), patch.object(tunnel.os,"access",return_value=False):
            state=lesson.start("ngrok")
        self.assertEqual(state["state"],"error")
        self.assertEqual(state["provider"],"ngrok")
        self.assertEqual(state["origin"],"")
        self.assertFalse(lesson.proof)
        self.assertIn("ngrok",state["message"])

    def test_unverified_address_never_published(self):
        lesson=tunnel.Lesson(SimpleNamespace(server_port=8765))
        proc=FakeProcess(json.dumps({"msg":"started tunnel","url":NGROK})+"\n")
        with patch.object(tunnel.shutil,"which",return_value="/fake/ngrok"), patch.object(tunnel.subprocess,"Popen",return_value=proc), patch.object(tunnel,"reachable",return_value=False) as probe:
            try:
                lesson.start("ngrok")
                self.assertTrue(until(lambda: probe.called))
                self.assertEqual(lesson.status()["state"],"starting")
                self.assertEqual(lesson.status()["origin"],"")
                self.assertFalse(lesson.grants)
            finally: lesson.stop()
        self.assertIsNotNone(proc.exit)

    def test_only_known_https_hosts_accepted(self):
        lesson=tunnel.Lesson(SimpleNamespace(server_port=8765))
        proc=FakeProcess("\n".join(json.dumps({"url":x}) for x in [
            "http://fake.ngrok-free.dev","https://fake.ngrok-free.dev.evil.example",
            "https://fake.ngrok-free.dev/path","https://evil.example",NGROK]))
        lesson.process=proc
        lesson._read(proc,lesson.cancel,"ngrok")
        self.assertEqual(lesson.origin,NGROK)

    def test_probe_uses_no_redirect_and_ngrok_header(self):
        class Response:
            status=200
            def __enter__(self): return self
            def __exit__(self,*_): pass
            def read(self,n): return b"proof"
        opener=SimpleNamespace(open=lambda req,timeout: Response())
        with patch.object(tunnel.urllib.request,"build_opener",return_value=opener) as build:
            self.assertTrue(tunnel.reachable(NGROK,"/proof",b"proof"))
            self.assertIsInstance(build.call_args.args[0],tunnel.NoRedirect)
        seen={}
        def capture(req,timeout):
            seen.update(dict(req.header_items()))
            return Response()
        with patch.object(tunnel.urllib.request,"build_opener",return_value=SimpleNamespace(open=capture)):
            self.assertFalse(tunnel.reachable(NGROK,"/proof",b"other"))
            self.assertEqual(seen["Ngrok-skip-browser-warning"],"1")

class HttpTests(unittest.TestCase):
    def test_switch_ngrok_cloudflare_isolation_and_results(self):
        with tempfile.TemporaryDirectory(prefix="pulse-remote25-") as td, contextlib.ExitStack() as stack:
            for k,v in {"DATA":Path(td),"DB":Path(td)/"pulse.sqlite3","PREVIEW":False,"URLS":[]}.items():
                stack.enter_context(patch.object(server,k,v,create=True))
            server.initialize()
            teacher=server.Server(("127.0.0.1",0),server.Handler)
            pupil=server.Server(("127.0.0.1",0),server.StudentHandler)
            lesson=tunnel.Lesson(pupil)
            stack.enter_context(patch.object(server,"LESSON",lesson))
            for httpd in (teacher,pupil):
                threading.Thread(target=httpd.serve_forever,daemon=True).start()
                stack.callback(httpd.server_close)
                stack.callback(httpd.shutdown)
            stack.callback(lesson.stop)
            # Real local HTTP requests model the headers set by the trusted tunnels.
            def request(httpd,path,method="GET",data=None,headers=None,expected=200):
                client=http.client.HTTPConnection("127.0.0.1",httpd.server_port,timeout=4)
                try:
                    client.request(method,path,None if data is None else json.dumps(data),
                                   {"Content-Type":"application/json",**(headers or {})})
                    response=client.getresponse()
                    raw=response.read()
                    self.assertEqual(response.status,expected,raw[:300])
                    return raw,response.getheader("Set-Cookie","")
                finally: client.close()
            def remote(origin,path,method="GET",data=None,expected=200,extra=None):
                return request(pupil,path,method,data,
                    {"Host":origin.removeprefix("https://"),"Origin":origin,
                     "X-Forwarded-Proto":"http, https","X-Forwarded-For":"192.0.2.5, 198.51.100.9",
                     **(extra or {})},expected)
            commands=[]
            children=[]
            def start_process(cmd,**kw):
                commands.append(cmd)
                self.assertNotIn("NGROK_AUTHTOKEN",kw["env"])
                origin=NGROK if cmd[0].endswith("ngrok") else CF
                proc=FakeProcess(json.dumps({"msg":"started tunnel","url":origin})+"\n" if origin==NGROK else "Visit "+origin+" |\n")
                children.append(proc)
                return proc
            def proof(origin,path,expected):
                try:
                    body,_=remote(origin,path)
                    return body==expected
                except Exception:
                    return False
            stack.enter_context(patch.object(tunnel.shutil,"which",side_effect=lambda name:"/fake/"+name))
            stack.enter_context(patch.object(tunnel.subprocess,"Popen",side_effect=start_process))
            stack.enter_context(patch.object(tunnel,"reachable",side_effect=proof))
            stack.enter_context(patch.dict(tunnel.os.environ,{"NGROK_AUTHTOKEN":"dummy-test-only"}))
            pwd=(Path(td)/"teacher.txt").read_text().strip()
            _,cookie=request(teacher,"/api/teacher/login","POST",{"password":pwd})
            auth={"Cookie":cookie.split(";")[0]}
            def t(path,method="GET",data=None,expected=200,headers=None):
                raw,_=request(teacher,"/api/"+path,method,data,{**auth,**(headers or {})},expected)
                return json.loads(raw)
            self.assertEqual(t("tunnel")["state"],"off")
            request(teacher,"/api/tunnel/start-ngrok","POST",{},expected=401)
            w=t("works","POST",{"title":"Remote test","status":"active","questions":[
                {"type":"short","prompt":"2+3","answer":"5","options":[],"points":1}]})
            path="/join/"+w["code"]
            api="/api"+path
            self.assertEqual(t("tunnel/start-ngrok","POST",{})["provider"],"ngrok")
            self.assertTrue(until(lambda:lesson.status()["state"]=="ready"))
            self.assertEqual(t("tunnel")["origin"],NGROK)
            self.assertEqual(commands[0][2],f"http://127.0.0.1:{pupil.server_port}")
            self.assertNotIn(str(teacher.server_port), " ".join(commands[0]))
            self.assertIn("--inspect=false",commands[0])
            t("tunnel/start-cloudflare","POST",{},409)
            self.assertEqual(len(children),1)
            remote(NGROK,path,expected=404)
            t("tunnel/share","POST",{"id":w["id"],"origin":CF},409)
            self.assertEqual(t("tunnel/share","POST",{"id":w["id"],"origin":NGROK})["url"],NGROK+path)
            self.assertIn(b"pupil.js",remote(NGROK,path)[0])
            for closed in ("/","/app.js","/api/teacher/session","/api/works","/api/tunnel","/api/ai/models","/analytics.html","/api/works/"+w["id"]+"/remediation"):
                remote(NGROK,closed,expected=404)
            remote(NGROK,path,expected=403,extra={"X-Forwarded-Proto":"https, http"})
            remote(CF,path,expected=403)
            remote(NGROK,api+"/login","POST",{"name":"Remote tester","pin":"123456"},expected=403,extra={"Origin":CF})
            raw,student_cookie=remote(NGROK,api+"/login","POST",{"name":"Remote tester","pin":"123456"})
            self.assertIn("Secure",student_cookie)
            self.assertIn("HttpOnly",student_cookie)
            self.assertNotIn("answer",json.loads(raw)["work"]["questions"][0])
            remote(NGROK,api,"PATCH",{"answers":["5"],"submit":True},extra={"Cookie":student_cookie.split(";")[0]})
            scored=t("works/"+w["id"])["students"][0]
            self.assertEqual(scored["grades"],[1])
            self.assertEqual(t("tunnel/stop","POST",{})["state"],"off")
            self.assertIsNotNone(children[0].poll())
            remote(NGROK,path,expected=403)
            t("tunnel/start-cloudflare","POST",{})
            self.assertTrue(until(lambda:lesson.status()["state"]=="ready"))
            self.assertEqual(t("tunnel")["origin"],CF)
            self.assertIn(f"http://127.0.0.1:{pupil.server_port}",commands[1])
            remote(CF,path,expected=404)
            remote(NGROK,path,expected=403)
            t("tunnel/share","POST",{"id":w["id"],"origin":CF})
            remote(CF,path)
            raw,_=remote(CF,api+"/login","POST",{"name":"Remote tester","pin":"123456"})
            self.assertEqual(json.loads(raw)["student"]["grades"],[1])
            t("tunnel/stop","POST",{})
            self.assertEqual(t("works/"+w["id"])["students"][0]["grades"],[1])

if __name__=="__main__": unittest.main()
