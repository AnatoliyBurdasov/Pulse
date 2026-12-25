"""Journal/attendance over real HTTP and SQLite; explicit confirmation, no guest inference."""
import json
import unittest
from datetime import datetime, timedelta, timezone
from test_cabinet import CabinetHTTP as Fixture
import server

def timestamp(minutes):
    return (datetime.now(timezone.utc)+timedelta(minutes=minutes)).isoformat()

def person(p,status="unmarked",note=""):
    return {"profileId":p["id"],"attendance":status,"note":note}

def payload(persons,**more):
    return dict(title="There is / There are",group="Adults",startAt=timestamp(-90),endAt=timestamp(-30),
        status="completed",notes="Worked on singular and plural",homework="Repeat 10 sentences",nextPlan="Some / Any",
        workId=None,participants=persons,**{}) | more

class JournalHTTP(unittest.TestCase):
    setUp=Fixture.setUp
    fixture_setup=Fixture.fixture_setup
    req=Fixture.req
    t=Fixture.t
    profile=Fixture.profile
    work=Fixture.work
    login=Fixture.login
    remote=Fixture.remote
    c=Fixture.c
    def report(self,p):
        return self.t("knowledge/profiles/"+p["id"])["journal"]

    def test_group_record_stats_notes_edit_delete(self):
        p,c=self.profile("Alex");p2,c2=self.profile("Sam")
        data=payload([person(p,"late","Repeat plural endings"),person(p2,"unmarked")])
        lesson=self.t("journal","POST",data)
        lid=lesson["id"];route="journal/"+lid
        self.assertEqual(lesson["revision"],1)
        stats=self.report(p)["stats"];self.assertEqual((stats["held"],stats["marked"],stats["present"],stats["late"],stats["percent"]),(1,1,1,1,100))
        other=self.report(p2)["stats"];self.assertEqual((other["held"],other["marked"],other["unmarked"],other["percent"]),(1,0,1,None))
        self.assertEqual(self.report(p)["recent"][0]["individualNote"],"Repeat plural endings")
        self.assertEqual(self.report(p)["recent"][0]["nextPlan"],"Some / Any")
        # Changes are atomic, and stale edits/deletions cannot overwrite newer data.
        new=dict(data,participants=[person(p,"absent"),person(p2,"present")],revision=1)
        updated=self.t(route,"PATCH",new)
        self.assertEqual(updated["revision"],2)
        self.assertEqual(self.report(p)["stats"]["percent"],0)
        self.assertEqual(self.report(p2)["stats"]["percent"],100)
        self.t(route,"PATCH",new,409)
        self.t(route,"DELETE",{"revision":1},409)
        self.t("knowledge/profiles/"+p["id"],"DELETE",wanted=409)
        server.initialize()
        self.assertEqual(self.t(route)["participants"][0]["attendance"],"absent")
        self.assertEqual(self.t("journal")["lessons"][0]["stats"]["percent"],50)
        self.t(route,"DELETE",{"revision":2})
        self.assertEqual(self.report(p)["total"],0)
        self.t(route,wanted=404)
        self.t("knowledge/profiles/"+p["id"],"DELETE")

    def test_completed_only_and_excused_is_separate(self):
        p,_=self.profile()
        for state,mark in [("completed","present"),("completed","late"),("completed","absent"),("completed","excused"),
                           ("completed","unmarked"),("cancelled","absent"),("rescheduled","absent"),("planned","unmarked")]:
            self.t("journal","POST",payload([person(p,mark)],status=state))
        x=self.report(p)
        self.assertEqual(x["total"],8)
        self.assertEqual(x["stats"],dict(held=5,marked=4,present=2,late=1,absent=1,excused=1,unmarked=1,percent=50))
        # Creating a new pupil in the same group does not retroactively add them.
        q,_=self.profile("New")
        self.assertEqual(self.report(q)["total"],0)

    def test_activity_only_explicit_links_and_time_window(self):
        p,code=self.profile("Alex");q,qcode=self.profile("Guest")
        w=self.work("active",True);url="/api/join/"+w["code"]
        start=timestamp(-10);end=timestamp(10)
        result,h=self.req(url+"/login","POST",{"profileCode":code})
        sid=result["student"]["id"];ck={"Cookie":h["Set-Cookie"].split(";")[0]}
        self.req(url,"PATCH",{"studentId":sid,"answers":["children"],"submit":True},ck)
        # Matching a guest name by text is not evidence of identity.
        guest,gh=self.req(url+"/login","POST",{"name":"Guest","pin":"1234"})
        guestid=guest["student"]["id"]
        self.req(url,"PATCH",{"studentId":guestid,"answers":["children"],"submit":True},{"Cookie":gh["Set-Cookie"].split(";")[0]})
        data=payload([person(p),person(q)],startAt=start,endAt=end,workId=w["id"])
        lesson=self.t("journal","POST",data);a={x["profileId"]:x for x in lesson["activity"]}
        self.assertTrue(a[p["id"]]["startedAt"]);self.assertTrue(a[p["id"]]["submittedAt"])
        self.assertIsNone(a[q["id"]]["startedAt"])
        self.assertEqual(lesson["participants"][0]["attendance"],"unmarked")
        self.assertIsNone(self.report(p)["stats"]["percent"])
        args={"workId":w["id"],"startAt":timestamp(-100),"endAt":timestamp(-50),"profileIds":[p["id"]]}
        d=self.t("journal/activity","POST",args)["activity"][0];self.assertIsNone(d["startedAt"]);self.assertIsNone(d["submittedAt"])
        # An explicit teacher link establishes identity, not the identical name.
        self.t("knowledge/profiles/"+q["id"]+"/link","POST",{"attemptIds":[guestid]})
        a=self.t("journal/"+lesson["id"])["activity"];self.assertTrue(next(x for x in a if x["profileId"]==q["id"])["submittedAt"])
        self.t("works/"+w["id"],"DELETE")
        row=self.t("journal/"+lesson["id"]);self.assertEqual(row["workId"],w["id"]);self.assertTrue(row["activity"])
        removed=self.t("works/"+w["id"])
        self.t("trash/"+w["id"]+"/purge","POST",dict(title=removed["title"],questions=len(removed["questions"]),students=len(removed["students"]),confirm=True))
        row=self.t("journal/"+lesson["id"]);self.assertIsNone(row["workId"]);self.assertEqual(row["activity"],[])
        self.assertEqual(row["notes"],data["notes"])
        # Notes/attendance are private even for the pupil whose profile is linked.
        _,cookie,_=self.login(code,True)
        d=self.c("cabinet/session",cookie=cookie,remote=True)[0]
        self.assertNotIn("journal",d);self.assertNotIn("Worked on singular",json.dumps(d))
        self.c("journal",cookie=cookie,remote=True,wanted=404)
        self.c("journal/"+lesson["id"],cookie=cookie,remote=True,wanted=404)
        self.req("/journal.html",headers=self.remote(cookie),httpd=self.pupil,wanted=404)
        self.req("/api/journal",wanted=401)

    def test_validation_and_migration(self):
        p,_=self.profile()
        with server.database(True) as db:
            db.execute("DROP TABLE journal_attendance")
            db.execute("DROP TABLE journal_lessons")
        server.initialize();self.assertEqual(self.t("journal")["lessons"],[])
        base=payload([person(p)])
        for bad in [dict(base,participants=[]),dict(base,participants=[person(p),person(p)]),
                    dict(base,participants=[person(p,"unknown")]),dict(base,endAt=timestamp(-100)),
                    dict(base,startAt="2026-12-20T15:00"),dict(base,status="whatever"),
                    dict(base,startAt=timestamp(30),endAt=timestamp(60)),dict(base,notes="x"*4001)]:
            self.t("journal","POST",bad,400)
        self.t("journal","POST",dict(base,participants=[{"profileId":"bad","attendance":"present","note":""}]),404)
        self.assertEqual(self.t("journal")["lessons"],[])
        row=self.t("journal","POST",base);self.assertEqual(self.report(p)["stats"]["unmarked"],1)
        self.t("journal/"+row["id"],"PATCH",dict(base,revision=1,participants=[]),400)
        self.assertEqual(len(self.t("journal/"+row["id"])["participants"]),1)

del Fixture
