"""Longitudinal profiles over actual SQLite/HTTP; no external endpoints."""
import contextlib
import http.client
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
import server
import knowledge
import tunnel

class KnowledgeHTTP(unittest.TestCase):
    def setUp(self):
        self.stack=contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        self.path=Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        for k,v in {"DATA":self.path,"DB":self.path/"pulse.sqlite3","PREVIEW":False,"URLS":[]}.items():
            self.stack.enter_context(patch.object(server,k,v,create=True))
        server.initialize()
        self.teacher=server.Server(("127.0.0.1",0),server.Handler)
        self.pupil=server.Server(("127.0.0.1",0),server.StudentHandler)
        for httpd in (self.teacher,self.pupil):
            threading.Thread(target=httpd.serve_forever,daemon=True).start()
            self.stack.callback(httpd.server_close)
            self.stack.callback(httpd.shutdown)
        self.lesson=tunnel.Lesson(self.pupil)
        self.lesson.provider="ngrok"
        self.lesson.origin="https://pulse-test.ngrok-free.dev"
        self.lesson.state="ready"
        self.stack.enter_context(patch.object(server,"LESSON",self.lesson))
        _,h=self.req("/api/teacher/login","POST",{"password":(self.path/"teacher.txt").read_text().strip()})
        self.auth={"Cookie":h["Set-Cookie"].split(";")[0]}
    def req(self,url,method="GET",data=None,headers=None,wanted=200,httpd=None):
        h=httpd or self.teacher
        c=http.client.HTTPConnection("127.0.0.1",h.server_port,timeout=5)
        try:
            c.request(method,url,None if data is None else json.dumps(data),
                      {"Content-Type":"application/json",**(headers or {})})
            r=c.getresponse()
            b=r.read()
            self.assertEqual(r.status,wanted,b[:300])
            return json.loads(b) if "json" in r.getheader("Content-Type","") else b,dict(r.getheaders())
        finally:c.close()
    def t(self,path,method="GET",data=None,wanted=200):
        b,_=self.req("/api/"+path,method,data,self.auth,wanted)
        return b
    def create_attempt(self,title,group,name,grades,topic="Some / Any",subject="English",same_work=None,submit=True):
        questions=[dict(type="short",prompt=f"Question {i+1}",answer="yes",options=[],points=1,topic=topic,difficulty="Easy") for i in range(4)]
        w=same_work or self.t("works","POST",dict(title=title,group=group,subject=subject,status="active",questions=questions))
        url="/api/join/"+w["code"]
        data,h=self.req(url+"/login","POST",{"name":name,"pin":"1234"})
        sid=data["student"]["id"]
        cookie={"Cookie":h["Set-Cookie"].split(";")[0]}
        if submit:
            self.req(url,"PATCH",{"studentId":sid,"answers":["yes"]*4,"submit":True},cookie)
            self.t("works/"+w["id"]+"/students/"+sid,"PATCH",{"grades":grades})
        return w,sid
    def test_link_explicit_identity_persistence_conflicts_and_manual_grades(self):
        w,a=self.create_attempt("A","Group A","Alex",[1,0.02,0,1])
        w2,b=self.create_attempt("B","Group A","Alex",[1,1,1,0])
        _,other=self.create_attempt("Other","Group B","Alex",[0]*4)
        _,same=self.create_attempt("A","Group A","Other pupil",[1]*4,same_work=w)
        _,pending=self.create_attempt("Pending","Group A","Alex",[0]*4,submit=False)
        c=self.t("knowledge");self.assertEqual(len(c["profiles"]),0);self.assertEqual(len(c["attempts"]),4)
        self.assertTrue(all(x["profileId"] is None for x in c["attempts"]))
        p=self.t("knowledge/profiles","POST",{"name":"Alex","group":"Group A","attemptIds":[a,b]})
        pid=p["id"];route="knowledge/profiles/"+pid
        report=self.t(route);self.assertEqual(len(report["history"]),2)
        self.assertEqual(report["history"][0]["items"][1]["grade"],0.02)
        self.assertEqual(report["history"][0]["items"][0]["fingerprint"],report["history"][1]["items"][0]["fingerprint"])
        self.assertNotIn("answer",report["history"][0]["items"][0])
        self.t(route+"/link","POST",{"attemptIds":[same]},409)
        self.t(route+"/link","POST",{"attemptIds":[pending]},409)
        # Same name in another group remains independent. A linked attempt cannot be reassigned implicitly.
        p2=self.t("knowledge/profiles","POST",{"name":"Alex","group":"Group B","attemptIds":[other]})
        self.t("knowledge/profiles/"+p2["id"]+"/link","POST",{"attemptIds":[a]},409)
        self.t(route,"PATCH",{"name":"Alex Renamed"})
        self.assertEqual(self.t(route)["profile"]["name"],"Alex Renamed")
        # Migration/initialize can run repeatedly without losing links.
        server.initialize()
        self.assertEqual(len(self.t(route)["history"]),2)
        self.t("works/"+w2["id"]+"/students/"+b,"PATCH",{"reopen":True})
        h=self.t(route)["history"]
        self.assertEqual(len(h),2);self.assertEqual(next(x for x in h if x["id"]==b)["items"],[])
        self.t(route,"DELETE",wanted=409)
        self.t(route+"/unlink","POST",{"attemptIds":[a]})
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"][1],0.02)
        self.t("works/"+w2["id"],"DELETE")
        self.assertTrue(self.t(route)["history"])
        removed=self.t("works/"+w2["id"])
        self.t("trash/"+w2["id"]+"/purge","POST",dict(title=removed["title"],questions=len(removed["questions"]),students=len(removed["students"]),confirm=True))
        self.assertEqual(self.t(route)["history"],[])
        self.t(route,"DELETE")
        self.t(route,wanted=404)
    def test_auth_remote_isolation_and_atomic_create(self):
        self.req("/api/knowledge",wanted=401)
        self.req("/api/knowledge/profiles","POST",{"name":"unauthorized"},wanted=401)
        h={"Host":"pulse-test.ngrok-free.dev","X-Forwarded-Proto":"https","Cookie":self.auth["Cookie"]}
        for path in ["/knowledge.html","/knowledge.js","/knowledge-core.js","/api/knowledge"]:
            self.req(path,headers=h,wanted=404,httpd=self.pupil)
        self.t("knowledge/profiles","POST",{"name":"Error","attemptIds":["a"*24]},409)
        self.assertEqual(self.t("knowledge")["profiles"],[])
    def test_fingerprint_choice_reorder_and_distinct_options(self):
        q={"type":"choice","prompt":" Choose  the answer. ","options":[" yes","no"]}
        r={"type":"choice","prompt":"choose the answer.","options":["NO","YES"]}
        self.assertEqual(knowledge.fingerprint(q),knowledge.fingerprint(r))
        r["options"]=["no","maybe"]
        self.assertNotEqual(knowledge.fingerprint(q),knowledge.fingerprint(r))

if __name__=="__main__":unittest.main()
