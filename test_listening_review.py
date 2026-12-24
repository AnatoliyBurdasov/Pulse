import copy
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import server
import audio_scripts
import pulse_backup
from test_audio_scripts import document

class ListeningReview(unittest.TestCase):
    def test_metadata_validation_and_warnings(self):
        doc=document()
        doc["audioScripts"][0]["hideWords"]={"verbs":["say"],"keywords":["hello"]}
        doc["questions"][0]["evidence"]={"audioScriptNumber":1,"phrase":"not in script"}
        spec,warnings=server.import_test(json.dumps(doc))
        self.assertTrue(any("evidence" in w for w in warnings))
        self.assertEqual(spec["questions"][0]["evidence"],doc["questions"][0]["evidence"])
        self.assertEqual(spec["audioScripts"][0]["hideWords"],doc["audioScripts"][0]["hideWords"])
        self.assertEqual(audio_scripts.evidence_matches("Hi! Hi!","Hi!"),[0,4])
        self.assertNotIn("evidence",server.released_question(spec["questions"][0]))
        for invalid in [{"verbs":["say","SAY"]},{"verbs":"say"},{"bad":[]}]:
            doc["audioScripts"][0]["hideWords"]=invalid
            with self.assertRaises(server.Problem):server.import_test(json.dumps(doc))

    def test_metadata_only_update_and_copy(self):
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(server,create=True,DATA=Path(tmp),DB=Path(tmp)/"fixture.sqlite3",PREVIEW=False,URLS=[]):
            server.initialize()
            doc=document()
            with server.database(write=True) as db:
                handler=SimpleNamespace(command="PATCH",require_teacher=lambda db:None)
                wid=server.create_work(db,server.import_test(json.dumps(doc),True)[0])
                student=server.new_student("Fixture",1)
                student["submittedAt"]="2026-01-01T00:00:00Z"
                student["grades"]=[1]
                server.insert_student(db,wid,student,"fixture")
                before=server.work_by_id(db,wid)
                doc["questions"][0]["evidence"]={"audioScriptNumber":1,"phrase":doc["audioScripts"][0]["text"][:4]}
                doc["audioScripts"][0]["hideWords"]={"verbs":[],"keywords":["hello"]}
                route=lambda payload:server.Handler.work_route(handler,db,["works",wid,"listening-review"],payload)
                route({"text":json.dumps(doc)})
                after=server.work_by_id(db,wid)
                self.assertEqual({k:v for k,v in after["questions"][0].items() if k!="evidence"},before["questions"][0])
                self.assertEqual(after["audioScripts"][0]["text"],before["audioScripts"][0]["text"])
                self.assertEqual(before["students"],after["students"])
                view=server.student_view(after,student)["work"]
                self.assertNotIn("audioScripts",view)
                self.assertNotIn("evidence",view["questions"][0])
                self.assertEqual(view["questions"][0]["answer"],before["questions"][0]["answer"])
                self.assertNotIn("hideWords",server.student_view({**after,"audioScriptsOpen":True},student)["work"]["audioScripts"][0])
                bad=copy.deepcopy(doc);bad["questions"][0]["points"]=99
                with self.assertRaises(server.Problem):route({"text":json.dumps(bad)})
                route({"questionIndex":0,"evidence":{"audioScriptNumber":1,"phrase":"manually edited"}})
                after=server.work_by_id(db,wid)
                handler.command="POST"
                copied=server.Handler.work_route(handler,db,["works"],{**after,"title":"Copy","status":"draft"})
                self.assertEqual(copied["questions"][0]["evidence"],after["questions"][0]["evidence"])
                self.assertEqual(copied["audioScripts"],after["audioScripts"])
