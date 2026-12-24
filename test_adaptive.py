"""Integration tests for the teacher-only ChatGPT exchange."""
import copy
import datetime as dt
import json
import unittest
import test_knowledge_http as KHTTP
import adaptive
import server

class AdaptiveHTTP(KHTTP.KnowledgeHTTP):
    test_link_explicit_identity_persistence_conflicts_and_manual_grades=None
    test_auth_remote_isolation_and_atomic_create=None
    test_fingerprint_choice_reorder_and_distinct_options=None
    def make_profile(self,name="Секретное Имя",group="Secret Group",grades=(1,.02,0,None),subject="English",title="Hidden Test"):
        w,s=self.create_attempt(title,group,name,list(grades),subject=subject)
        p=self.t("knowledge/profiles","POST",{"name":name,"group":group,"attemptIds":[s]})
        return p,w,s
    def export(self,p,**params):
        return self.t("adaptive/export","POST",dict(profileId=p["id"],subject="English",count=2,**params))["report"]
    def fixture_task(self,r,n=2):
        q=lambda i:dict(type="choice",prompt=f"There is a new lamp {i} ___ the room.",options=["in","at","on"],answer="in",
            points=1,topic=r["targetTopics"][0],difficulty="Easy",focus="Place",explanation="The location is inside a room.",studentTip="Use in for a location inside a room.")
        return {"format":"pulse-adaptive-task","version":1,"reportId":r["reportId"],"test":{"format":"pulse-test","version":1,"title":"Practice","questions":[q(i) for i in range(n)]}}
    def imp(self,p,v,preview=True,wanted=200):
        return self.t("adaptive/import-preview" if preview else "adaptive/import","POST",{"profileId":p["id"],"text":json.dumps(v,ensure_ascii=False)},wanted)
    def test_authoritative_export_and_identity_roundtrip(self):
        p,w,s=self.make_profile()
        w2,s2=self.create_attempt("Hidden second",p["group"],p["name"],[0,1,0,1])
        self.t("knowledge/profiles/"+p["id"]+"/link","POST",{"attemptIds":[s2]})
        p2,_,_=self.make_profile("Another Person","Another Group")
        r=self.export(p)
        text=json.dumps(r,ensure_ascii=False)
        for secret in [p["id"],p["name"],p["group"],w["id"],w["code"],s,"Hidden Test","Hidden second","Another Person"]:
            self.assertNotIn(secret,text)
        self.assertEqual(r["summary"]["workCount"],2)
        self.assertEqual(r["summary"]["checked"],7)
        self.assertEqual(r["summary"]["ungraded"],1)
        self.assertEqual(r["summary"]["gradedErrors"],4)
        self.assertEqual(r["topicSummary"][0]["repeatedErrors"],1)
        partial=next(x for x in r["errorDetails"] if x["grade"]==.02)
        self.assertTrue(partial["answerWithheld"]);self.assertEqual(partial["correctAnswer"],["yes"])
        self.assertIsNone(partial["studentAnswer"])
        self.assertEqual(partial["result"],"partial")
        self.assertEqual(r["targetTopics"],["T001"]);self.assertEqual(r["topicSummary"][0]["topic"],"Some / Any")
        r2=self.export(p,includeWritten=True)
        self.assertEqual(next(x for x in r2["errorDetails"] if x["grade"]==.02)["studentAnswer"],"yes")
        task=self.fixture_task(r);before=len(self.t("works")["works"])
        self.imp(p2,task,wanted=409)
        prev=self.imp(p,task)
        self.assertEqual(prev["profile"],p["name"]);self.assertEqual(prev["work"]["status"],"draft")
        self.assertEqual(len(self.t("works")["works"]),before)
        created=self.imp(p,task,False)
        wid=created["id"];work=self.t("works/"+wid)
        self.assertEqual(work["status"],"draft");self.assertFalse(work["showResults"]);self.assertEqual(work["students"],[])
        self.assertEqual(work["group"],p["group"]);self.assertEqual(work["subject"],"English")
        self.assertTrue(all(q["review"]["state"]=="manual" and q["topic"]=="Some / Any" for q in work["questions"]))
        self.assertEqual(len(self.t("works")["works"]),before+1)
        self.assertEqual(self.imp(p,task,False)["id"],wid)
        self.assertTrue(self.imp(p,task)["existing"])
        self.assertEqual(len(self.t("works")["works"]),before+1)
        self.t("works/"+wid,"PATCH",{"status":"active"},400)
        changed=copy.deepcopy(task);changed["test"]["questions"][0]["prompt"]="Changed"
        self.imp(p,changed,False,409)
        self.assertEqual(self.t("knowledge/profiles/"+p["id"])["history"][0]["items"][1]["grade"],.02)
        server.initialize()
        self.assertTrue(any(x["workId"]==wid for x in self.t("adaptive/profiles/"+p["id"])["exports"]))
    def test_reject_malformed_stale_and_no_errors(self):
        p,w,s=self.make_profile();r=self.export(p);task=self.fixture_task(r)
        for mut in (lambda v:v["test"]["questions"][0].update(topic="Unrelated"),
                    lambda v:v["test"]["questions"][0].update(prompt="Question 2"),
                    lambda v:v["test"]["questions"][0].update(explanation=""),
                    lambda v:v["test"]["questions"].pop(),
                    lambda v:v["test"]["questions"][0].update(answer="not an option"),
                    lambda v:v["test"]["questions"][0].update(review={"state":"reviewed"}),
                    lambda v:v.update(reportId="a"*24)):
            bad=copy.deepcopy(task);mut(bad)
            self.imp(p,bad,wanted=409 if bad["reportId"]!=task["reportId"] else 400)
        self.t("adaptive/import-preview","POST",{"profileId":p["id"],"text":'{"format":"pulse-adaptive-task","format":"x"}'},400)
        self.imp(p,task)
        self.t("works/"+w["id"]+"/students/"+s,"PATCH",{"grades":[1,1,1,1]})
        self.imp(p,task,False,409)
        self.t("adaptive/export","POST",{"profileId":p["id"],"subject":"English","count":2},409)
        self.t("adaptive/export","POST",{"profileId":p["id"],"subject":"Math","count":2},409)
    def test_teacher_only_and_structured_answers(self):
        questions=[
          dict(type="choice",prompt="There ___ some milk.",options=["are","is"],answer="is",points=1,topic="There is"),
          dict(type="multi",prompt="Choose plural nouns.",options=["cat","dogs","books","milk"],key=[1,2],points=2,topic="Plurals"),
          dict(type="match",prompt="Match translations.",left=["one","two"],options=["два","один"],key=[1,0],points=1,topic="Numbers"),
          dict(type="open",prompt="Write about yourself.",answer="I am a student.",points=2,topic="Writing"),
          dict(type="blank",prompt="I have ___ apple.",answer="an",alternatives=["one"],points=1,topic="Articles"),
        ]
        w=self.t("works","POST",dict(title="Hidden Test",group="Private Group",subject="English",status="active",questions=questions))
        url="/api/join/"+w["code"];data,h=self.req(url+"/login","POST",{"name":"Private Person","pin":"1234"})
        sid=data["student"]["id"];cookie={"Cookie":h["Set-Cookie"].split(";")[0]}
        self.req(url,"PATCH",{"studentId":sid,"answers":["are","[0,1]","[0,1]","Private Person: a@example.com +998 90 123 45 67","a"],"submit":True},cookie)
        self.t("works/"+w["id"]+"/students/"+sid,"PATCH",{"grades":[0,.5,0,0,0]})
        p=self.t("knowledge/profiles","POST",{"name":"Private Person","group":"Private Group","attemptIds":[sid]})
        r=self.export(p,includeWritten=True);bytype={x["type"]:x for x in r["errorDetails"]}
        self.assertEqual(bytype["choice"]["studentAnswer"],"are")
        self.assertEqual(bytype["multi"]["studentAnswer"],["cat","dogs"]);self.assertEqual(bytype["multi"]["correctAnswer"],["dogs","books"])
        self.assertEqual(bytype["match"]["correctAnswer"],[{"left":"one","right":"один"},{"left":"two","right":"два"}])
        self.assertEqual(bytype["blank"]["correctAnswer"],["an","one"])
        self.assertEqual(bytype["open"]["correctAnswerKind"],"example_not_exact_key")
        self.assertNotIn("Private Person",json.dumps(r));self.assertNotIn("a@example.com",json.dumps(r));self.assertNotIn("998 90",json.dumps(r))
        self.req("/api/adaptive/export","POST",{"profileId":p["id"],"subject":"English"},wanted=401)
        self.req("/api/adaptive/profiles/"+p["id"],wanted=401)
        headers={"Host":"pulse-test.ngrok-free.dev","X-Forwarded-Proto":"https",**self.auth}
        self.req("/api/adaptive/export","POST",{"profileId":p["id"],"subject":"English"},headers,wanted=404,httpd=self.pupil)
        self.req("/adaptive.html",headers=headers,wanted=404,httpd=self.pupil)

class AdaptiveUnit(unittest.TestCase):
    def test_bounded_details_and_topic_aliases(self):
        p={"id":"p","name":"Private Person","group":"private"}
        q={"type":"choice","prompt":"Choose the answer","options":["yes","not"],"answer":"yes","points":1,"topic":"T"}
        rows=[]
        for i in range(3):
            rows.append(({"id":str(i),"subject":"English","workId":str(i),"submittedAt":"2026-12-10T00:00:00Z"},{"questions":[q.copy() for j in range(100)]},{"name":p["name"],"answers":["not"]*100,"grades":[0]*100}))
        cfg={"count":10,"level":"A2","mode":"test","difficulty":"mixed","instructionLanguage":"Русский","days":0,"includeWritten":False}
        r,m,_=adaptive.make_report(rows,p,"a"*24,cfg)
        self.assertEqual(r["summary"]["gradedErrors"],300)
        self.assertEqual(r["summary"]["includedErrorDetails"],200);self.assertEqual(r["summary"]["omittedErrorDetails"],100)
        self.assertEqual(r["topicSummary"][0]["repeatedErrors"],1)
        self.assertEqual(r["errorDetails"][0]["work"],"W003")
        self.assertEqual(m,{"t001":"T"})
