"""Exercise the unchanged teacher API, real grading and client analytics together."""
import http.cookiejar
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import threading
from types import SimpleNamespace
import unittest
import urllib.error
import urllib.request

ROOT=Path(__file__).resolve().parent

@unittest.skipUnless(shutil.which("node"),"Node is needed for the analytics math test")
class AnalyticsHTTP(unittest.TestCase):
    def test_monitor_results_and_permissions(self):
        with tempfile.TemporaryDirectory(prefix="pulse-analytics-") as td:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0))
                port=sock.getsockname()[1]
            base=f"http://127.0.0.1:{port}"
            proc=subprocess.Popen([sys.executable,"server.py","--port",str(port)],cwd=ROOT,
                env={**os.environ,"PULSE_DATA":td},stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
            try:
                def client():
                    return urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                teacher,pupil,pupil2=client(),client(),client()
                def req(path, method="GET", body=None, expected=200, who=teacher, parse=True, headers=None):
                    r=urllib.request.Request(base+path,method=method,data=None if body is None else json.dumps(body).encode(),
                        headers={"Content-Type":"application/json",**(headers or {})})
                    try:res=who.open(r,timeout=8)
                    except urllib.error.HTTPError as e:res=e
                    with res:
                        raw=res.read();self.assertEqual(res.status,expected,raw[:300])
                        return json.loads(raw) if parse else raw
                for _ in range(100):
                    if proc.poll() is not None:self.fail("Server stopped")
                    try:
                        req("/api/teacher/session")
                        if (Path(td)/"teacher.txt").is_file():break
                    except OSError:time.sleep(.05)
                else:self.fail("Server timeout")
                req("/api/teacher/login","POST",{"password":(Path(td)/"teacher.txt").read_text().strip()})
                # All legacy teacher API calls are unchanged; no migrations or analytics writes.
                before=req("/api/works")
                self.assertTrue(before["works"])
                qs=[{"type":"choice","prompt":f"Choose answer {i+1}","options":["a","b"],"answer":"a",
                     "points":1,"topic":"There is" if i<3 else "Some / Any" if i<6 else ""}
                    for i in range(7)]
                qs[5]={"type":"open","prompt":"Write a sentence","points":2,"topic":"Some / Any"}
                spec={"format":"pulse-test","version":1,"title":"Analytics example","subject":"English","questions":qs}
                # Work created as in Stage 2.2 and then published explicitly.
                wid=req("/api/works/import","POST",{"text":json.dumps(spec),"reviewed":True})["id"]
                w=req("/api/works/"+wid,"PATCH",{"status":"active"});code=w["code"]
                req("/api/join/"+code+"/login","POST",{"name":"Student One","pin":"1234"},who=pupil)
                result=req("/api/join/"+code,"PATCH",{"answers":["a","b","a","b","a","My sentence","a"],"submit":True},who=pupil)
                self.assertTrue(all("answer" not in q and "topic" not in q for q in result["work"]["questions"]))
                req("/api/join/"+code+"/login","POST",{"name":"Student Two","pin":"1234"},who=pupil2)
                req("/api/join/"+code,"PATCH",{"answers":["b","a","","","","",""],"submit":False},who=pupil2)
                req("/api/works/"+wid,expected=401,who=pupil)
                req("/api/works/"+wid,expected=403,headers={"X-Forwarded-For":"192.0.2.1"})
                initial=req("/api/works/"+wid)
                sid=initial["students"][0]["id"]
                def analyze(data, opts):
                    js="const A=require('./public/analytics-core.js');let d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify(A.analyze(d.work,d.opts)));"
                    return json.loads(subprocess.check_output(["node","-e",js],cwd=ROOT,input=json.dumps({"work":data,"opts":opts}).encode()))
                g=analyze(initial,{})["overall"]
                self.assertEqual((g["checked"],g["pending"],g["earned"],g["possible"]),(6,1,4,6))
                req("/api/works/"+wid+"/students/"+sid,"PATCH",{"grades":[1,0,1,0,1,0.02,1]})
                final=req("/api/works/"+wid)
                g=analyze(final,{})["overall"]
                self.assertEqual((g["checked"],g["pending"],g["earned"],g["possible"]),(7,0,4.02,8))
                self.assertAlmostEqual(g["percent"],50.25)
                r=analyze(final,{"all":True})
                self.assertEqual((r["overall"]["checked"],r["overall"]["earned"],r["overall"]["possible"],r["overall"]["blank"]),(9,5.02,10,5))
                # A read-only analytics view and assets do not change stored results.
                for p in ["/analytics.html?work="+wid,"/analytics-core.js","/analytics.js","/analytics.css","/work/"+wid]:
                    self.assertTrue(req(p,parse=False))
                self.assertIn(b"/analytics.html?work=",req("/app.js",parse=False))
                self.assertEqual(req("/api/works/"+wid),final)
                for old in before["works"]:
                    # Participation is derived teacher-list metadata, not stored work data.
                    self.assertEqual(req("/api/works/"+old["id"]),{k:v for k,v in old.items() if k!="participation"})
            finally:
                proc.terminate()
                try:proc.wait(timeout=4)
                except subprocess.TimeoutExpired:proc.kill();proc.wait()
                proc.stderr.close()
class RemoteIsolation(unittest.TestCase):
    def test_analytics_not_exposed_on_student_port(self):
        import server
        old = server.LESSON
        had_preview=hasattr(server,"PREVIEW")
        old_preview=getattr(server,"PREVIEW",False)
        server.PREVIEW=False
        server.LESSON=SimpleNamespace(origin="https://example.invalid",probe="/proof",proof="test",grants=set())
        http=server.Server(("127.0.0.1",0),server.StudentHandler)
        thread=threading.Thread(target=http.serve_forever,daemon=True)
        thread.start()
        try:
            client=urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for path in ["/analytics.html?work=abc","/analytics.js","/analytics-core.js","/analytics.css","/api/works/abc","/work/abc"]:
                req=urllib.request.Request(f"http://127.0.0.1:{http.server_port}"+path,headers={"X-Forwarded-Proto":"https","Host":"example.invalid"})
                with self.assertRaises(urllib.error.HTTPError) as cm:client.open(req,timeout=5)
                self.assertEqual(cm.exception.code,404)
                cm.exception.close()
        finally:
            http.shutdown();http.server_close();thread.join(timeout=3);server.LESSON=old
            if had_preview:server.PREVIEW=old_preview
            else:del server.PREVIEW

if __name__=="__main__":unittest.main()
