"""Persistent pupil identities over SQLite and real teacher/pupil HTTP routes."""
import concurrent.futures
import json
import unittest
from unittest.mock import patch
from test_knowledge_http import KnowledgeHTTP
import server
import profiles

class ProfileHTTP(unittest.TestCase):
    fixture_setup=KnowledgeHTTP.setUp
    req=KnowledgeHTTP.req
    t=KnowledgeHTTP.t
    create_attempt=KnowledgeHTTP.create_attempt
    def setUp(self):
        limiter=patch.object(server,"ATTEMPTS",{})
        limiter.start();self.addCleanup(limiter.stop);self.fixture_setup()
    def profile(self,name="Alex",group="Adults",ids=None):
        p=self.t("knowledge/profiles","POST",{"name":name,"group":group,"attemptIds":ids or []})
        self.assertFalse(p["accessEnabled"])
        c=self.t("knowledge/profiles/"+p["id"]+"/access","POST",{"confirm":True})["code"]
        self.assertIsNotNone(profiles.canonical(c));return p,c
    def work(self,title="Original",group="Adults"):
        return self.t("works","POST",{"title":title,"group":group,"subject":"English","status":"active",
            "questions":[{"type":"short","prompt":"Plural of child","answer":"children","topic":"Plurals","points":1},
                         {"type":"short","prompt":"Translate: книга","answer":"a book","topic":"Articles","points":1,
                          "grading":{"mode":"intelligent"}}]})
    def login(self,w,c,headers=None,httpd=None,wanted=200):
        return self.req("/api/join/"+w["code"]+"/login","POST",{"profileCode":c},headers,wanted,httpd)
    def submit(self,w,s,cookie,answers=None,headers=None,httpd=None,wanted=200):
        return self.req("/api/join/"+w["code"],"PATCH",{"studentId":s["id"],"revisionNumber":s.get("revisionNumber",0),
            "answers":answers or ["childs","book"],"submit":True},{**(headers or {}),**cookie},wanted,httpd)
    @staticmethod
    def cookie(h):return {"Cookie":h["Set-Cookie"].split(";")[0]}
    def test_same_name_persistent_and_autolink(self):
        p,c=self.profile();p2,c2=self.profile("Alex","Kids")
        w=self.work()
        a,h=self.login(w,c);b,h2=self.login(w,c2.replace("-","").lower())
        self.assertNotEqual(a["student"]["id"],b["student"]["id"]);self.assertEqual(a["student"]["name"],b["student"]["name"])
        self.assertNotIn("profileId",a["student"]);self.assertNotIn("profileCode",json.dumps(a))
        self.assertEqual(self.t("knowledge/profiles/"+p["id"])["history"],[])
        self.assertEqual(self.t("knowledge/profiles/"+p["id"])["profile"]["authenticatedAttempts"],1)
        # New browser, same permanent code: one attempt, not duplicate.
        a2,h3=self.login(w,c);self.assertEqual(a2["student"]["id"],a["student"]["id"])
        self.submit(w,a2["student"],self.cookie(h3))
        self.submit(w,b["student"],self.cookie(h2),["children","a book"])
        report=self.t("knowledge/profiles/"+p["id"]);other=self.t("knowledge/profiles/"+p2["id"])
        self.assertEqual(len(report["history"]),1);self.assertEqual(len(other["history"]),1)
        self.assertEqual(report["history"][0]["id"],a["student"]["id"])
        self.assertEqual([q["grade"] for q in report["history"][0]["items"]],[0,None])
        self.assertTrue(report["history"][0]["authenticated"])
        self.t("works/"+w["id"]+"/students/"+a["student"]["id"],"PATCH",{"grades":[0,.75]})
        self.assertEqual(self.t("knowledge/profiles/"+p["id"])["history"][0]["items"][1]["grade"],.75)
        # New work with same permanent code, even if subject/group differ.
        w2=self.work("Second","Other group");a3,h4=self.login(w2,c)
        self.submit(w2,a3["student"],self.cookie(h4),["children","a book"])
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),2)
        server.initialize()
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),2)
        a4,_=self.login(w2,c);self.assertEqual(a4["student"]["id"],a3["student"]["id"])
        # Teacher reports and exports use existing knowledge links without credentials.
        r=self.t("adaptive/export","POST",{"profileId":p["id"],"subject":"English","count":2})
        self.assertNotIn(c,json.dumps(r));self.assertNotIn(p["id"],json.dumps(r["report"]))
        self.assertNotIn(c,json.dumps(self.t("knowledge")))
        self.t("knowledge/profiles/"+p["id"]+"/unlink","POST",{"attemptIds":[a["student"]["id"]]},409)
        self.t("knowledge/profiles/"+p2["id"]+"/link","POST",{"attemptIds":[a["student"]["id"]]},409)
    def test_rotation_revocation_and_saved_progress(self):
        p,c=self.profile();w=self.work();a,h=self.login(w,c);cookie=self.cookie(h);sid=a["student"]["id"]
        self.req("/api/join/"+w["code"],"PATCH",{"studentId":sid,"answers":["children",""],"revisionNumber":0},cookie)
        route="knowledge/profiles/"+p["id"]+"/access"
        self.t(route,"POST",{"confirm":False},400)
        c2=self.t(route,"POST",{"confirm":True})["code"];self.assertNotEqual(c,c2)
        self.login(w,c,wanted=401)
        old,_=self.req("/api/join/"+w["code"],headers=cookie);self.assertIsNone(old["student"])
        b,h2=self.login(w,c2);self.assertEqual(b["student"]["id"],sid);self.assertEqual(b["student"]["answers"],["children",""])
        self.t(route,"DELETE",{"confirm":True});self.login(w,c2,wanted=401)
        self.assertFalse(self.t("knowledge/profiles/"+p["id"])["profile"]["accessEnabled"])
        old2,_=self.req("/api/join/"+w["code"],headers=self.cookie(h2));self.assertIsNone(old2["student"])
        self.t("knowledge/profiles/"+p["id"],"DELETE",wanted=409)
        c3=self.t(route,"POST",{"confirm":True})["code"];b3,h3=self.login(w,c3)
        self.submit(w,b3["student"],self.cookie(h3),["children","a book"])
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        self.t(route,"DELETE",{"confirm":True})
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        with server.database() as db:
            self.assertIsNone(db.execute("SELECT code_hash FROM profile_credentials WHERE profile_id=?",(p["id"],)).fetchone())
    def test_guest_link_only_explicit_and_closed_resume(self):
        w=self.work();url="/api/join/"+w["code"]
        guest,h=self.req(url+"/login","POST",{"name":"Alex","pin":"1234"});old=self.cookie(h)
        self.submit(w,guest["student"],old,["children","a book"])
        p,c=self.profile();self.assertEqual(self.t("knowledge/profiles/"+p["id"])["history"],[])
        self.t("knowledge/profiles/"+p["id"]+"/link","POST",{"attemptIds":[guest["student"]["id"]]})
        self.t("works/"+w["id"],"PATCH",{"status":"closed"})
        promoted,h2=self.login(w,c);self.assertEqual(promoted["student"]["id"],guest["student"]["id"])
        # Previous guest PIN and cookies cannot access a promoted result.
        self.req(url+"/login","POST",{"name":"Alex","pin":"1234"},wanted=401)
        data,_=self.req(url,headers=old);self.assertIsNone(data["student"])
        p2,c2=self.profile("Another");self.login(w,c2,wanted=409)
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        self.assertTrue(self.t("knowledge/profiles/"+p["id"])["history"][0]["authenticated"])
    def test_reserved_work_prevents_conflicting_link_and_reopen(self):
        p,c=self.profile();w=self.work();a,h=self.login(w,c)
        g,hg=self.req("/api/join/"+w["code"]+"/login","POST",{"name":"Alex","pin":"4321"})
        self.submit(w,g["student"],self.cookie(hg),["children","a book"])
        route="knowledge/profiles/"+p["id"]
        self.t(route+"/link","POST",{"attemptIds":[g["student"]["id"]]},409)
        self.submit(w,a["student"],self.cookie(h),["children","a book"])
        self.t("works/"+w["id"]+"/students/"+a["student"]["id"],"PATCH",{"reopen":True})
        self.assertFalse(self.t(route)["history"][0]["submittedAt"])
        b,h2=self.login(w,c);self.submit(w,b["student"],self.cookie(h2),["children","a book"])
        self.assertEqual(len(self.t(route)["history"]),1)
    def test_migration_from_previous_schema(self):
        w=self.work();guest,h=self.req("/api/join/"+w["code"]+"/login","POST",{"name":"Legacy","pin":"1234"})
        self.submit(w,guest["student"],self.cookie(h),["children","a book"])
        p=self.t("knowledge/profiles","POST",{"name":"Legacy","group":"Adults","attemptIds":[guest["student"]["id"]]})
        # Remove only the new tables to reproduce the 2.9 database layout.
        with server.database() as db:
            db.execute("DROP TABLE profile_attempts")
            db.execute("DROP TABLE profile_credentials")
        server.initialize()
        route="knowledge/profiles/"+p["id"]
        report=self.t(route)
        self.assertFalse(report["profile"]["accessEnabled"])
        self.assertFalse(report["history"][0]["authenticated"])
        self.assertEqual(report["history"][0]["id"],guest["student"]["id"])
        self.assertEqual([item["grade"] for item in report["history"][0]["items"]],[1,1])
        c=self.t(route+"/access","POST",{"confirm":True})["code"]
        a,_=self.login(w,c)
        self.assertEqual(a["student"]["id"],guest["student"]["id"])
        self.assertEqual(len(self.t(route)["history"]),1)
    def test_remote_tunnel_and_no_teacher_leak(self):
        p,c=self.profile();w=self.work();self.lesson.grants.add(w["code"])
        origin=self.lesson.origin;headers={"Host":origin[8:],"Origin":origin,"X-Forwarded-Proto":"https","X-Forwarded-For":"203.0.113.1"}
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            futures=[pool.submit(self.login,w,c,headers,self.pupil) for _ in range(2)]
            a,h=futures[0].result();b,h2=futures[1].result()
        self.assertEqual(a["student"]["id"],b["student"]["id"])
        self.submit(w,a["student"],self.cookie(h),headers=headers,httpd=self.pupil)
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        self.req("/api/knowledge/profiles/"+p["id"]+"/access","POST",{"confirm":True},headers,wanted=404,httpd=self.pupil)
        self.req("/api/knowledge",headers=headers,wanted=404,httpd=self.pupil)
        self.req("/api/knowledge/profiles/"+p["id"]+"/access","POST",{"confirm":True},wanted=401)
        # The high entropy code is not archived as plaintext.
        with server.database() as db:
            row=db.execute("SELECT code_hash FROM profile_credentials WHERE profile_id=?",(p["id"],)).fetchone()
            self.assertEqual(row[0],profiles.code_digest(profiles.canonical(c)));self.assertNotIn(profiles.canonical(c),row[0])
        self.login(w,"not-a-code",headers,self.pupil,wanted=401)

del KnowledgeHTTP
