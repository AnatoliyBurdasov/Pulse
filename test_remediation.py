"""Regression tests for local error remediation and actual teacher API."""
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
import remediation

ROOT=Path(__file__).resolve().parent

def q(prompt,topic="A",points=1,state="reviewed",**extra):
    return dict(type="choice",prompt=prompt,topic=topic,points=points,options=["a","b"],answer="a",
                review={"state":state,"focus":"focus","notes":[]}, **extra)

def work(qs,**extra):
    return dict(id="source",title="Source",subject="English",group="Adults A2",questions=qs,**extra)

class Plans(unittest.TestCase):
    def test_weighted_sort_partial_and_ungraded(self):
        w=work([q("A1",points=4),q("A2"),q("B1"," B "),q("B2","b"),q("B3","B"),
                q("Unmarked",""),q("No grade","C"),q("Correct","D")])
        st={"grades":[1,1,0,1,1,0,None,1]}
        snapshot=copy.deepcopy(w)
        p=remediation.build_plan(w,st,(),10,0)
        self.assertEqual([t["name"] for t in p["topics"]],["A","B"])
        self.assertEqual([t["percent"] for t in p["topics"]],[40,100*2/3])
        self.assertEqual((p["count"],p["repeat"],p["ignoredUngraded"],p["ignoredUntagged"]),(2,2,1,1))
        self.assertEqual([x["question"]["prompt"] for x in p["items"]],["A1","B1"])
        self.assertEqual(w,snapshot)
    def test_same_group_reviewed_bank_and_no_duplicates(self):
        w=work([q("A1"),q("A2"),q("B1","B")])
        accepted=work([q("New A"),q("  a1 "),q("New B","B"),q("NEW a"),q("Not approved",state="manual"),q("Other topic","C")])
        accepted.update(id="bank",group=" adults  a2 ",subject=" ENGLISH ")
        wrong=copy.deepcopy(accepted);wrong.update(id="wrong",group="Kids A1");wrong["questions"]=[q("Wrong group")]
        demo=copy.deepcopy(accepted);demo.update(id="demo",demo=True);demo["questions"]=[q("Demo")]
        wrongsubject=copy.deepcopy(accepted);wrongsubject.update(id="math",subject="Math");wrongsubject["questions"]=[q("Wrong subject")]
        p=remediation.build_plan(w,{"grades":[0,1,0]},[wrong,demo,wrongsubject,accepted],10,3)
        self.assertEqual([x["question"]["prompt"] for x in p["items"]],["New B","New A","B1","A1"])
        self.assertEqual((p["new"],p["repeat"],p["count"]),(2,2,4))
        r=remediation.build_plan(w,{"grades":[0,1,0]},[accepted],10,3,False)
        self.assertEqual((r["new"],r["repeat"]),(0,2))
        w["group"]=""
        self.assertEqual(remediation.build_plan(w,{"grades":[0,1,0]},[accepted],10,3)["new"],0)
    def test_topic_limit_and_count(self):
        w=work([q("Q"+str(i),"T"+str(i)) for i in range(8)])
        p=remediation.build_plan(w,{"grades":[0]*8},(),10,3)
        self.assertEqual((p["count"],p["otherErrorTopics"]),(3,5))
        p=remediation.build_plan(w,{"grades":[0]*8},(),5,0)
        self.assertEqual((p["count"],len(p["topics"])),(5,8))
        p=remediation.build_plan(w,{"grades":[1]*8},(),5,0)
        self.assertFalse(p["count"])
    def test_all_seven_types_copied_exactly(self):
        qs=[q("Q"+str(i)) for i in range(7)]
        for i,kind in enumerate(["choice","tf","blank","short","open","match","multi"]):
            qs[i]["type"]=kind
            if kind=="match":qs[i].update(left=["x","y"],key=[1,0])
            if kind=="multi":qs[i].update(options=["a","b","c"],key=[1,2])
            if kind=="blank":qs[i].update(alternatives=["other"])
        p=remediation.build_plan(work(qs),{"grades":[0]*7},(),10,0)
        self.assertEqual([x["question"] for x in p["items"]],qs)
        p["items"][0]["question"]["answer"]="changed"
        self.assertEqual(qs[0]["answer"],"a")

class HTTP(unittest.TestCase):
    def test_real_preview_create_security_and_grading(self):
        with tempfile.TemporaryDirectory(prefix="pulse-remediation-") as td:
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
            base=f"http://127.0.0.1:{port}"
            proc=subprocess.Popen([sys.executable,"server.py","--port",str(port)],cwd=ROOT,
                 env={**os.environ,"PULSE_DATA":td},stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
            def client():
                return urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            teacher,pupil,unfinished=client(),client(),client()
            def req(path,method="GET",body=None,expected=200,who=teacher,headers=None):
                r=urllib.request.Request(base+path,method=method,data=None if body is None else json.dumps(body).encode(),
                    headers={"Content-Type":"application/json",**(headers or {})})
                try:res=who.open(r,timeout=10)
                except urllib.error.HTTPError as e:res=e
                with res:
                    raw=res.read();self.assertEqual(res.status,expected,raw[:500]);return json.loads(raw)
            def imp(title,qs,group="Adults A2",reviewed=True):
                # Import deliberately ignores any review state from the caller.
                for x in qs:
                    x.pop("review",None)
                    x.setdefault("studentTip","This fixture checks remediation using the supplied answer key.")
                spec={"format":"pulse-test","version":1,"title":title,"group":group,"subject":"English","questions":qs,"showResults":False}
                return req("/api/works/import","POST",{"text":json.dumps(spec),"reviewed":reviewed})["id"]
            try:
                for _ in range(160):
                    if proc.poll() is not None:self.fail("server stopped")
                    try:
                        req("/api/teacher/session")
                        if (Path(td)/"teacher.txt").is_file():break
                    except OSError:time.sleep(.05)
                else:self.fail("server timeout")
                req("/api/teacher/login","POST",{"password":(Path(td)/"teacher.txt").read_text().strip()})
                source=imp("Original",[q("A1"),q("A2"),q("B1","B"),q("B2","B"),q("No topic",""),q("C1","C")])
                bank=imp("Approved collection",[q("Different A"),q("Different B","B"),q("A1"),q("Different C","C")])
                imp("Unapproved",[q("Unapproved A")],reviewed=False)
                imp("Children",[q("Wrong group")],group="Kids A1")
                w=req("/api/works/"+source,"PATCH",{"status":"active"});code=w["code"]
                req("/api/join/"+code+"/login","POST",{"name":"Student One","pin":"1234"},who=pupil)
                req("/api/join/"+code,"PATCH",{"answers":["b","a","b","a","b","a"],"submit":True},who=pupil)
                req("/api/join/"+code+"/login","POST",{"name":"Student Two","pin":"1234"},who=unfinished)
                state=req("/api/works/"+source);sid=state["students"][0]["id"];sid2=state["students"][1]["id"]
                prefix="/api/works/"+source+"/remediation"
                args=dict(studentId=sid,count=10,topics=3,mode="mixed")
                req(prefix+"-preview","POST",args,401,who=pupil)
                req(prefix+"-preview","POST",args,403,headers={"X-Forwarded-For":"192.0.2.1"})
                req(prefix+"-preview","POST",{**args,"studentId":sid2},409)
                req(prefix+"-preview","POST",{**args,"studentId":"other"},404)
                req(prefix+"-preview","POST",{**args,"count":41},400)
                bank_before=req("/api/works/"+bank)
                all_before=req("/api/works")
                plan=req(prefix+"-preview","POST",args)
                self.assertEqual(req("/api/works"),all_before)
                self.assertEqual((plan["new"],plan["repeat"],plan["count"],plan["ignoredUntagged"]),(2,2,4,1))
                self.assertEqual({p["question"]["prompt"] for p in plan["items"]},{"A1","B1","Different A","Different B"})
                # Stale preview is rejected following a teacher grade; no work created.
                req("/api/works/"+source+"/students/"+sid,"PATCH",{"grades":[0.02,1,0,1,0,1]})
                create_args={**args,"nonce":plan["nonce"],"token":plan["token"]}
                req(prefix,"POST",create_args,409)
                req(prefix,"POST",{**create_args,"token":"ё"*64},400)
                plan=req(prefix+"-preview","POST",args)
                create_args={**args,"nonce":plan["nonce"],"token":plan["token"]}
                req(prefix,"POST",{**create_args,"questions":[]},400)
                state=req("/api/works/"+source)
                created=req(prefix,"POST",create_args)
                self.assertEqual(req(prefix,"POST",create_args)["id"],created["id"])
                draft=req("/api/works/"+created["id"])
                self.assertEqual((draft["status"],draft["showResults"],len(draft["students"]),len(draft["questions"])),("draft",False,0,4))
                self.assertEqual(req("/api/works/"+source),state)
                self.assertEqual(req("/api/works/"+bank),bank_before)
                req("/api/join/"+draft["code"],expected=404,who=pupil)
                req("/api/works/"+draft["id"],"PATCH",{"status":"active"})
                req("/api/join/"+draft["code"]+"/login","POST",{"name":"Student One","pin":"1234"},who=pupil)
                result=req("/api/join/"+draft["code"],"PATCH",{"answers":["a"]*4,"submit":True},who=pupil)
                self.assertTrue(all("answer" not in x and "key" not in x and "review" not in x for x in result["work"]["questions"]))
                actual=req("/api/works/"+draft["id"])
                self.assertEqual(actual["students"][0]["grades"],[1]*4)
                # Created work only; original remains untouched.
                self.assertEqual(req("/api/works/"+source),state)
            finally:
                proc.terminate()
                try:proc.wait(timeout=4)
                except subprocess.TimeoutExpired:proc.kill();proc.wait()
                proc.stderr.close()

if __name__=="__main__":unittest.main()
