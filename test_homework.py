"""Real HTTP tests of per-assignment rules, retry integrity and restricted access."""
import datetime as dt
import unittest
from test_cabinet import CabinetHTTP as Fixture

def due(offset):
    return (dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=offset)).isoformat()

class HomeworkHTTP(unittest.TestCase):
    setUp=Fixture.setUp
    fixture_setup=Fixture.fixture_setup
    req=Fixture.req
    t=Fixture.t
    profile=Fixture.profile
    work=Fixture.work
    login=Fixture.login
    remote=Fixture.remote
    c=Fixture.c
    assign=Fixture.assign
    launch=Fixture.launch

    def setup_hw(self,limit=2,late=True,deadline=None,show=True,openq=False):
        p,c=self.profile()
        w=self.work("active",show)
        if openq:
            w=self.t("works/"+w["id"],"PATCH",{"questions":[{"type":"open","prompt":"Write a sentence","points":1,"topic":"Writing"}]})
        self.assign(p,w)
        self.configure(p,w,limit,late,deadline)
        _,ck,_=self.login(c,True)
        return p,ck,w

    def configure(self,p,w,limit=2,late=True,deadline=None,wanted=200):
        return self.t("homework/"+p["id"]+"/"+w["id"],"PATCH",
            {"enabled":True,"maxAttempts":limit,"allowLate":late,"dueAt":deadline},wanted)

    def entry(self,ck):
        return self.c("cabinet/session",cookie=ck,remote=True)[0]["works"][0]

    def join(self,ck,w):
        joined=self.launch(ck,w,True)
        state=self.c("join/"+w["code"],cookie=joined,remote=True)[0]
        return joined,state

    def send(self,w,ck,s,a,submit=True,wanted=200):
        return self.c("join/"+w["code"],"PATCH",{"studentId":s["id"],"homeworkAttempt":s["homeworkAttempt"],
                   "revisionNumber":s["revisionNumber"],"answers":[a],"submit":submit},ck,wanted,True)[0]

    def test_retries_archive_and_key_guard(self):
        p,ck,w=self.setup_hw()
        self.assertEqual(self.entry(ck)["homework"]["status"],"new")
        joined,d=self.join(ck,w);s=d["student"];self.assertEqual(s["homeworkAttempt"],1)
        res=self.send(w,joined,s,"child")
        self.assertNotIn("answer",res["work"]["questions"][0]);self.assertFalse(res["work"]["showResults"])
        self.assertEqual(self.entry(ck)["score"]["percent"],0)
        self.assertTrue(self.entry(ck)["homework"]["canRetry"])
        # Homework grading is revision-guarded; feedback stays private until final.
        sid=s["id"];grade="works/"+w["id"]+"/students/"+sid
        self.t(grade,"PATCH",{"feedback":"Key: children"},409)
        self.t(grade,"PATCH",{"feedback":"Key: children","revisionNumber":res["student"]["revisionNumber"]})
        self.assertEqual(self.entry(ck)["feedback"],"")
        self.t(grade,"PATCH",{"reopen":True},409)
        self.configure(p,w,3,wanted=409)
        url="cabinet/retry";payload={"workId":w["id"],"attemptNumber":1}
        _,headers=self.c(url,"POST",payload,ck,remote=True)
        new_cookie=ck+"; "+headers["Set-Cookie"].split(";")[0]
        self.c(url,"POST",payload,ck,wanted=409,remote=True)
        self.c("join/"+w["code"],cookie=joined,wanted=401,remote=True)
        d=self.c("join/"+w["code"],cookie=new_cookie,remote=True)[0]
        self.assertEqual(d["student"]["homeworkAttempt"],2)
        self.assertEqual(d["student"]["answers"],[""])
        self.assertEqual(d["student"]["id"],sid)
        self.send(w,new_cookie,s,"children",wanted=401)
        entry=self.entry(ck);self.assertEqual(entry["homework"]["history"][0]["score"]["percent"],0)
        detail=self.t("homework/"+p["id"]+"/"+w["id"])
        self.assertEqual(detail["archives"][0]["state"]["answers"],["child"])
        self.assertEqual(detail["archives"][0]["state"]["feedback"],"Key: children")
        result=self.send(w,new_cookie,d["student"],"children")
        self.assertIn("answer",result["work"]["questions"][0])
        self.assertFalse(self.entry(ck)["homework"]["canRetry"])
        self.assertEqual(self.entry(ck)["score"]["percent"],100)
        self.assertEqual(len(self.entry(ck)["homework"]["history"]),2)
        self.assertEqual(len(self.t("knowledge/profiles/"+p["id"])["history"]),1)
        self.t(grade,"PATCH",{"grades":[0],"revisionNumber":res["student"]["revisionNumber"]},409)
        self.t(grade,"PATCH",{"grades":[1],"revisionNumber":result["student"]["revisionNumber"]})
        self.assertEqual(self.t("homework")["rows"][0]["homework"]["completedAttempts"],2)
        self.c("homework",cookie=ck,wanted=404,remote=True)
        self.c("homework/"+p["id"]+"/"+w["id"],cookie=ck,wanted=404,remote=True)
        self.c("homework",cookie=ck,wanted=401)

    def test_student_explanation_waits_for_final_homework_attempt(self):
        p,ck,w=self.setup_hw()
        questions=[{**q,"studentTip":"Child has an irregular plural: children.","explanation":"PRIVATE teacher note"} for q in w["questions"]]
        self.t("works/"+w["id"],"PATCH",{"questions":questions})
        joined,d=self.join(ck,w)
        self.assertNotIn("studentTip",d["work"]["questions"][0])
        first=self.send(w,joined,d["student"],"child")
        self.assertNotIn("studentTip",first["work"]["questions"][0])
        _,headers=self.c("cabinet/retry","POST",{"workId":w["id"],"attemptNumber":1},ck,remote=True)
        second_cookie=ck+"; "+headers["Set-Cookie"].split(";")[0]
        current=self.c("join/"+w["code"],cookie=second_cookie,remote=True)[0]
        final=self.send(w,second_cookie,current["student"],"child")
        self.assertEqual(final["work"]["questions"][0]["studentTip"],questions[0]["studentTip"])
        self.assertNotIn("explanation",final["work"]["questions"][0])

    def test_strict_deadline_and_resume(self):
        p,ck,w=self.setup_hw(1,False,due(24))
        joined,d=self.join(ck,w)
        self.send(w,joined,d["student"],"children",False)
        self.configure(p,w,1,False,due(-1))
        entry=self.entry(ck);self.assertEqual(entry["homework"]["status"],"overdue")
        self.assertFalse(entry["canOpen"])
        self.c("cabinet/open","POST",{"workId":w["id"]},ck,wanted=409,remote=True)
        view=self.c("join/"+w["code"],cookie=joined,remote=True)[0]
        self.assertEqual(view["work"]["status"],"closed")
        self.send(w,joined,view["student"],"child",wanted=409)
        self.configure(p,w,1,False,due(24))
        joined,d=self.join(ck,w)
        self.assertEqual(d["student"]["answers"],["children"])
        self.send(w,joined,d["student"],"children")
        self.assertEqual(self.entry(ck)["homework"]["status"],"submitted")

    def test_late_and_multiple_pupils(self):
        p,ck,w=self.setup_hw(1,True,due(-1))
        p2,c2=self.profile("Other")
        self.assign(p2,w);self.configure(p2,w,1,False,due(-1))
        _,ck2,_=self.login(c2,True)
        self.assertFalse(self.entry(ck2)["canOpen"]);self.assertTrue(self.entry(ck)["canOpen"])
        self.c("cabinet/open","POST",{"workId":w["id"]},ck2,wanted=409,remote=True)
        joined,d=self.join(ck,w);self.send(w,joined,d["student"],"children")
        self.assertEqual(self.entry(ck)["homework"]["status"],"late")
        self.assertEqual(self.entry(ck2)["homework"]["status"],"overdue")

    def test_manual_review_and_hidden_results(self):
        p,ck,w=self.setup_hw(2,True,None,False,True)
        joined,d=self.join(ck,w);s=self.send(w,joined,d["student"],"My sentence.")["student"]
        h=self.entry(ck)["homework"];self.assertTrue(h["waitingForReview"]);self.assertFalse(h["canRetry"])
        self.c("cabinet/retry","POST",{"workId":w["id"],"attemptNumber":1},ck,wanted=409,remote=True)
        self.t("works/"+w["id"]+"/students/"+s["id"],"PATCH",{"grades":[1],"revisionNumber":s["revisionNumber"]})
        h=self.entry(ck)["homework"];self.assertTrue(h["canRetry"]);self.assertIsNone(h["history"][0]["score"])

    def test_validation_and_migration(self):
        import server
        p,c=self.profile();w=self.work("draft");self.assign(p,w)
        self.configure(p,w,0,wanted=400);self.configure(p,w,1,True,"2026-12-20T12:00",400)
        self.configure(p,w,1,True,due(1));server.initialize()
        self.assertEqual(self.t("homework")["rows"][0]["homework"]["status"],"draft")
        self.t("homework/"+p["id"]+"/"+w["id"],"PATCH",{"enabled":False})
        self.assertEqual(self.t("homework")["rows"],[])
        self.configure(p,w,1)
        self.assign(p,w,"DELETE")
        self.assertEqual(self.t("homework")["rows"],[])

del Fixture
