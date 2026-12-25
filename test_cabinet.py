"""Exercise cabinet routes over SQLite and real local/remote HTTP handlers."""
import json
import unittest
from unittest.mock import patch
from test_knowledge_http import KnowledgeHTTP
import server

class CabinetHTTP(unittest.TestCase):
    fixture_setup=KnowledgeHTTP.setUp
    req=KnowledgeHTTP.req
    t=KnowledgeHTTP.t
    create_attempt=KnowledgeHTTP.create_attempt
    def setUp(self):
        limiter=patch.object(server,"ATTEMPTS",{})
        limiter.start();self.addCleanup(limiter.stop);self.fixture_setup()
    def profile(self,name="Alex",ids=None):
        p=self.t("knowledge/profiles","POST",{"name":name,"group":"Adults","attemptIds":ids or []})
        c=self.t("knowledge/profiles/"+p["id"]+"/access","POST",{"confirm":True})["code"]
        return p,c
    def work(self,status="draft",show=False):
        return self.t("works","POST",{"title":"Private lesson","subject":"English","status":status,
            "showResults":show,"questions":[{"type":"choice","prompt":"Choose plural","options":["child","children"],"answer":"children","topic":"Plurals","points":1}]})
    def login(self,c,remote=False):
        headers=self.remote() if remote else {}
        d,h=self.req("/api/cabinet/login","POST",{"profileCode":c},headers,httpd=self.pupil if remote else None)
        return d,h["Set-Cookie"].split(";")[0],h
    def remote(self,cookie=""):
        return {"Host":self.lesson.origin[8:],"Origin":self.lesson.origin,"X-Forwarded-Proto":"https",
                "X-Forwarded-For":"203.0.113.1","Cookie":cookie}
    def c(self,path,method="GET",data=None,cookie="",wanted=200,remote=False):
        return self.req("/api/"+path,method,data,self.remote(cookie) if remote else {"Cookie":cookie},wanted,self.pupil if remote else None)
    def assign(self,p,w,method="POST",wanted=200):
        return self.t("assignments/"+p["id"],method,{"workId":w["id"]},wanted)
    def launch(self,pupil,w,remote=False):
        r,h=self.c("cabinet/open","POST",{"workId":w["id"]},pupil,remote=remote)
        self.assertEqual(r["url"],"/join/"+w["code"]+"?cabinet=1")
        return pupil+"; "+h["Set-Cookie"].split(";")[0]
    def test_assignment_visibility_submission_and_reveal(self):
        p,c=self.profile();p2,c2=self.profile();w=self.work()
        self.assign(p,w)
        d,ck,_=self.login(c);self.assertEqual(d["works"],[])
        self.c("cabinet/open","POST",{"workId":w["id"]},ck,404)
        self.t("works/"+w["id"],"PATCH",{"status":"active"})
        d,_=self.c("cabinet/session",cookie=ck);self.assertEqual(d["works"][0]["status"],"new")
        d2,ck2,_=self.login(c2);self.assertEqual(d2["works"],[])
        self.c("cabinet/open","POST",{"workId":w["id"]},ck2,403)
        url="join/"+w["code"]
        self.c(url+"/login","POST",{"name":"Guest","pin":"1234"},"",403)
        self.c(url+"/login","POST",{"profileCode":c},ck,403)
        joined=self.launch(ck,w)
        d,_=self.c(url,cookie=joined)
        self.assertNotIn("answer",d["work"]["questions"][0]);sid=d["student"]["id"]
        self.assign(p,w,"DELETE",409)
        self.c(url,"PATCH",{"studentId":sid,"answers":["children"],"submit":True},joined)
        d,_=self.c("cabinet/session",cookie=ck);entry=d["works"][0]
        self.assertEqual(entry["status"],"submitted");self.assertIsNone(entry["score"]);self.assertEqual(d["topics"],[])
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        self.t("works/"+w["id"]+"/students/"+sid,"PATCH",{"feedback":"Excellent progress!"})
        self.t("works/"+w["id"],"PATCH",{"showResults":True})
        d,_=self.c("cabinet/session",cookie=ck);self.assertEqual(d["works"][0]["score"]["percent"],100)
        self.assertEqual(d["works"][0]["feedback"],"Excellent progress!")
        self.assertEqual(d["topics"][0]["percent"],100)
        self.assertEqual(d["trend"][0]["percent"],100)
        # Second named pupil can only see own work even after being assigned same test.
        self.assign(p2,w);second=self.launch(ck2,w)
        d2,_=self.c(url,cookie=second);self.assertNotEqual(d2["student"]["id"],sid)
        self.assertNotIn("answer",d2["work"]["questions"][0])
        self.c(url,cookie=ck2+"; "+joined.split("; ")[1],wanted=401)
        self.t("works/"+w["id"],"PATCH",{"showResults":False})
        self.assertIsNone(self.c("cabinet/session",cookie=ck)[0]["works"][0]["score"])
        self.assertEqual(self.c("cabinet/session",cookie=ck)[0]["topics"],[])
    def test_remote_private_no_grant_and_logout_rotation(self):
        p,c=self.profile();p2,c2=self.profile("Other");w=self.work("active",True);self.assign(p,w)
        h=self.remote();self.req("/cabinet",headers=h,httpd=self.pupil)
        self.req("/assignments.html",headers=h,wanted=404,httpd=self.pupil)
        self.c("assignments/"+p["id"],cookie="",wanted=404,remote=True)
        self.assertEqual(self.t("tunnel/share","POST",{"id":w["id"],"origin":self.lesson.origin})["url"],self.lesson.origin+"/cabinet")
        self.assertNotIn(w["code"],self.lesson.grants)
        d,ck,headers=self.login(c,True);self.assertIn("Secure",headers["Set-Cookie"]);self.assertIn("HttpOnly",headers["Set-Cookie"])
        _,ck2,_=self.login(c2,True)
        self.req("/join/"+w["code"],headers=self.remote(ck2),wanted=404,httpd=self.pupil)
        self.c("cabinet/open","POST",{"workId":w["id"]},ck2,403,True)
        self.req("/api/cabinet/login","POST",{"profileCode":c},{**h,"Origin":"https://evil.invalid"},403,self.pupil)
        joined=self.launch(ck,w,True);url="join/"+w["code"]
        self.req("/join/"+w["code"],headers=self.remote(joined),httpd=self.pupil)
        d,_=self.c(url,cookie=joined,remote=True);sid=d["student"]["id"]
        self.c(url,"PATCH",{"studentId":sid,"answers":["children"]},joined,remote=True)
        self.c("cabinet/logout","POST",{},ck,remote=True)
        self.c("cabinet/session",cookie=ck,wanted=401,remote=True)
        self.c(url,cookie=joined,wanted=404,remote=True)
        _,ck,_=self.login(c,True);joined=self.launch(ck,w,True)
        d,_=self.c(url,cookie=joined,remote=True);self.assertEqual(d["student"]["answers"],["children"])
        cnew=self.t("knowledge/profiles/"+p["id"]+"/access","POST",{"confirm":True})["code"]
        self.c("cabinet/session",cookie=ck,wanted=401,remote=True)
        self.c("cabinet/login","POST",{"profileCode":c},wanted=401,remote=True)
        _,cknew,_=self.login(cnew,True);self.assertEqual(self.c("cabinet/session",cookie=cknew,remote=True)[0]["works"][0]["answered"],1)
        self.lesson.stop()
        self.c("cabinet/session",cookie=cknew,wanted=403,remote=True)
    def test_old_public_and_legacy_history_remain(self):
        w,sid=self.create_attempt("Old quiz","Group","Legacy",[1,0.5,0,1])
        p,c=self.profile("Legacy",[sid])
        self.t("works/"+w["id"],"PATCH",{"showResults":False})
        self.assign(p,w,wanted=409)
        d,ck,_=self.login(c);self.assertEqual(len(d["works"]),1);self.assertIsNone(d["works"][0]["score"])
        self.t("works/"+w["id"],"PATCH",{"showResults":True,"status":"closed"})
        d,_=self.c("cabinet/session",cookie=ck)
        self.assertEqual(d["works"][0]["score"]["percent"],62.5)
        # Open old history remotely without making the old general invitation public.
        _,rc,_=self.login(c,True);joined=self.launch(rc,w,True)
        self.assertNotIn(w["code"],self.lesson.grants)
        self.assertEqual(self.c("join/"+w["code"],cookie=joined,remote=True)[0]["student"]["id"],sid)
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
    def test_remove_and_migration(self):
        p,c=self.profile();w=self.work("active");self.assign(p,w);self.assign(p,w,"DELETE")
        _,ck,_=self.login(c);self.assertEqual(self.c("cabinet/session",cookie=ck)[0]["works"],[])
        self.c("join/"+w["code"]+"/login","POST",{"name":"Guest","pin":"1234"},wanted=403)
        self.assign(p,w);server.initialize()
        self.assertEqual(len(self.c("cabinet/session",cookie=ck)[0]["works"]),1)
        self.t("works/"+w["id"],"DELETE")
        self.assertEqual(self.c("cabinet/session",cookie=ck)[0]["works"],[])
        removed=self.t("works/"+w["id"])
        self.t("trash/"+w["id"]+"/purge","POST",dict(title=removed["title"],questions=len(removed["questions"]),students=0,confirm=True))
        # Emulate upgrading the preceding schema.
        with server.database(True) as db:
            for tbl in ("cabinet_launches","cabinet_sessions","cabinet_assignments","cabinet_private_works"):
                db.execute("DROP TABLE "+tbl)
        server.initialize()
        self.login(c)
    def test_local_remediation_auto_assignment(self):
        w,sid=self.create_attempt("Original","Group","Legacy",[0,0,0,1])
        p,c=self.profile("Legacy",[sid])
        params={"studentId":sid,"count":2,"topics":0,"mode":"repeat"}
        route="works/"+w["id"]+"/remediation"
        preview=self.t(route+"-preview","POST",params)
        result=self.t(route,"POST",{**params,"nonce":preview["nonce"],"token":preview["token"]})
        entries=self.t("assignments/"+p["id"])["works"]
        self.assertTrue(next(x for x in entries if x["id"]==result["id"])["assigned"])
        self.assertEqual(self.t("works/"+result["id"])["status"],"draft")
    def test_adaptive_import_auto_assignment(self):
        w,sid=self.create_attempt("Old quiz","Group","Legacy",[0,0,0,1])
        p,c=self.profile("Legacy",[sid])
        r=self.t("adaptive/export","POST",{"profileId":p["id"],"subject":"English","count":2})["report"]
        qs=[{"type":"choice","prompt":f"New example {i}","options":["yes","no"],"answer":"yes","points":1,
             "topic":r["targetTopics"][0],"difficulty":"Easy","focus":"Some","explanation":"A sample."} for i in range(2)]
        task={"format":"pulse-adaptive-task","version":1,"reportId":r["reportId"],"test":{"format":"pulse-test","version":1,"title":"Practice","questions":qs}}
        result=self.t("adaptive/import","POST",{"profileId":p["id"],"text":json.dumps(task)})
        assigned=self.t("assignments/"+p["id"])["works"]
        self.assertTrue(next(a for a in assigned if a["id"]==result["id"])["assigned"])
        _,ck,_=self.login(c);self.assertNotIn(result["id"],[x["id"] for x in self.c("cabinet/session",cookie=ck)[0]["works"]])

del KnowledgeHTTP
