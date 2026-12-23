"""Local HTTP integration test, using a fresh temporary database."""
import contextlib
import copy
import http.cookiejar
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT=Path(__file__).resolve().parent
RAW=(ROOT/"public"/"Pulse_Example_Test.json").read_text(encoding="utf-8")

class ImportHTTP(unittest.TestCase):
    def test_import_and_student_flow(self):
        with tempfile.TemporaryDirectory(prefix="pulse-import-") as td:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0))
                port=sock.getsockname()[1]
            base=f"http://127.0.0.1:{port}"
            with subprocess.Popen([sys.executable,"server.py","--port",str(port)],
                   cwd=ROOT,env={**os.environ,"PULSE_DATA":td},stdout=subprocess.DEVNULL,
                   stderr=subprocess.PIPE) as proc:
                try:
                    teacher=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                    student=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                    def request(path,method="GET",body=None,expected=200,client=teacher,parse=True,headers=None):
                        req=urllib.request.Request(base+path,method=method,data=None if body is None else json.dumps(body).encode("utf-8"),
                                                   headers={"Content-Type":"application/json",**(headers or {})})
                        try:
                            res=client.open(req,timeout=10)
                        except urllib.error.HTTPError as exc:
                            res=exc
                        with res:
                            result=res.read()
                            self.assertEqual(res.status,expected,result[:300])
                            return json.loads(result) if parse else result
                    for _ in range(80):
                        if proc.poll() is not None:
                            self.fail("Server did not start")
                        try:
                            request("/api/teacher/session")
                            if (Path(td)/"teacher.txt").exists():break
                        except (OSError, urllib.error.URLError):
                            time.sleep(.05)
                    else:self.fail("Server timeout")
                    request("/api/works/import","POST",{"text":RAW},401)
                    password=(Path(td)/"teacher.txt").read_text().strip()
                    request("/api/teacher/login","POST",{"password":password})
                    before=request("/api/works")["works"]
                    # Add an existing, separately created work before import.
                    old=request("/api/works","POST",{"title":"Existing teacher work","questions":[{"type":"choice","prompt":"A question","options":["A","B"],"answer":"B"}]})
                    baseworks=request("/api/works")["works"]
                    self.assertEqual(len(baseworks),len(before)+1)
                    request("/api/works/import-preview","POST",{"text":"invalid JSON"},400)
                    request("/api/works/import","POST",{"text":"invalid JSON"},400)
                    request("/api/works/import","POST",{"text":RAW},403,headers={"Sec-Fetch-Site":"cross-site"})
                    preview=request("/api/works/import-preview","POST",{"text":RAW})
                    self.assertEqual(len(preview["work"]["questions"]),10)
                    self.assertEqual(request("/api/works")["works"],baseworks)
                    self.assertEqual(preview["work"]["status"],"draft")
                    manual=request("/api/works/import","POST",{"text":RAW})
                    draft=request("/api/works/"+manual["id"])
                    self.assertTrue(all(q["review"]["state"]=="manual" for q in draft["questions"]))
                    request("/api/works/"+draft["id"],"PATCH",{"status":"active"},400)
                    request("/api/join/"+draft["code"],expected=404)
                    confirmed=request("/api/works/import","POST",{"text":RAW,"reviewed":True})
                    active=request("/api/works/"+confirmed["id"])
                    self.assertEqual(active["status"],"draft")
                    self.assertTrue(all(q["review"]["state"]=="reviewed" for q in active["questions"]))
                    for original, saved in zip(json.loads(RAW)["questions"],active["questions"]):
                        for k,v in original.items():self.assertEqual(saved[k],v)
                    self.assertEqual(request("/api/works/"+old["id"]),old)
                    self.assertEqual(len(request("/api/works")["works"]),len(baseworks)+2)
                    request("/api/works/"+active["id"],"PATCH",{"status":"active"})
                    code=active["code"]
                    pupil=request("/api/join/"+code+"/login","POST",{"name":"Test student","pin":"1212"},client=student)
                    self.assertTrue(all("answer" not in q and "explanation" not in q and "key" not in q for q in pupil["work"]["questions"]))
                    request("/api/works/import","POST",{"text":RAW},401,client=student)
                    answers=[q["answer"] for q in active["questions"]]
                    submitted=request("/api/join/"+code,"PATCH",{"answers":answers,"submit":True},client=student)
                    self.assertTrue(all("answer" not in q for q in submitted["work"]["questions"]))
                    result=request("/api/works/"+active["id"])
                    self.assertEqual(sum(result["students"][0]["grades"]),10)
                    # Verify served UI/links/assets instead of using a mock HTTP server.
                    for path in ["/", "/ai", "/import.html", "/import.js", "/import.css", "/Pulse_Example_Test.json", "/Pulse_Test_Format.txt", "/app.js"]:
                        self.assertTrue(request(path,parse=False))
                    self.assertIn(b'/import.html',request("/app.js",parse=False))
                    self.assertEqual(request("/Pulse_Example_Test.json"),json.loads(RAW))
                finally:
                    proc.terminate()
                    try:proc.wait(timeout=4)
                    except subprocess.TimeoutExpired:proc.kill();proc.wait()

if __name__=="__main__":
    unittest.main()
