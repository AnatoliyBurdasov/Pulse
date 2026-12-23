"""Real server validation and student submission of all new formats."""
import json, unittest
import test_cabinet
from test_advanced_formats import SAMPLE

class AdvancedHTTP(unittest.TestCase):
    setUp=test_cabinet.CabinetHTTP.setUp
    fixture_setup=test_cabinet.CabinetHTTP.fixture_setup
    req=test_cabinet.CabinetHTTP.req
    t=test_cabinet.CabinetHTTP.t
    remote=test_cabinet.CabinetHTTP.remote
    c=test_cabinet.CabinetHTTP.c

    def test_advanced_import_live_answers_and_review(self):
        raw=SAMPLE.read_text()
        preview=self.t("works/import-preview","POST",{"text":raw})["work"]
        self.assertEqual(len(preview["questions"]),4)
        w=self.t("works/import","POST",{"text":raw,"reviewed":True})
        w=self.t("works/"+w["id"])
        self.t("works/"+w["id"],"PATCH",{"status":"active"})
        # Remote test page assets, but not teacher editor or example keys.
        for path in ["/advanced-formats.js","/advanced-formats.css"]:
            self.assertTrue(self.req(path,headers=self.remote(),httpd=self.pupil)[0])
        self.req("/Pulse_Example_Advanced_Test.json",headers=self.remote(),httpd=self.pupil,wanted=404)
        url="join/"+w["code"]
        data,h=self.c(url+"/login","POST",{"name":"Test learner","pin":"1234"})
        cookie=h["Set-Cookie"].split(";")[0]
        sid=data["student"]["id"]
        for q in data["work"]["questions"]:
            self.assertFalse(set(q)&{"answer","key","gaps","alternatives","explanation"})
        o,m,g,c=w["questions"]
        partial=[json.dumps(o["key"][:2]),"",json.dumps(["is","","any"]),""]
        d,_=self.c(url,"PATCH",dict(studentId=sid,answers=partial,revisionNumber=0),cookie)
        self.assertEqual(d["student"]["answers"],partial)
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"],[None]*4)
        self.c(url,"PATCH",dict(studentId=sid,answers=partial,revisionNumber=1,submit=True),cookie,400)
        # Rejected malformed answer and premature submission must not mutate saved state.
        self.c(url,"PATCH",dict(studentId=sid,answers=["[0,0]",*partial[1:]],revisionNumber=1),cookie,400)
        self.assertEqual(self.c(url,cookie=cookie)[0]["student"]["answers"],partial)
        mk=m["key"][:];mk[0],mk[1]=mk[1],mk[0]
        answers=[json.dumps(o["key"]),json.dumps(mk),'["is","is","any"]',c["alternatives"][0]]
        result,_=self.c(url,"PATCH",dict(studentId=sid,answers=answers,revisionNumber=1,submit=True),cookie)
        self.assertEqual(result["student"]["grades"],[1,2,2,2])
        self.assertEqual(result["work"]["questions"][2]["gaps"],g["gaps"])
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"],[1,2,2,2])
        self.t("works/"+w["id"],"PATCH",{"showResults":False})
        hidden=self.c(url,cookie=cookie)[0]
        self.assertEqual(hidden["student"]["grades"],[None]*4)
        self.assertNotIn("gaps",hidden["work"]["questions"][2])
        # Settings may be edited with an existing attempt without reordering IDs.
        self.t("works/"+w["id"],"PATCH",{"title":"Renamed", "questions":w["questions"]})
        self.assertEqual(self.t("works/"+w["id"])["questions"],w["questions"])

if __name__=="__main__":unittest.main()
