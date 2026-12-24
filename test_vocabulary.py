"""Vocabulary limits, backward compatibility, privacy, copy and edit with fixture-only data."""
import json
import sqlite3
import unittest
import server
import pulse_backup
import test_audio_scripts as fixtures
from test_audio_scripts import document, TEXT

VOCAB=[{"term":"Hello","translation":"привет"},{"term":"Hi","translation":"здравствуй"}]


class VocabularyValidation(unittest.TestCase):
    def test_roundtrip_and_invalid(self):
        doc=document()
        doc["audioScripts"][0]["vocabulary"]=VOCAB
        spec,_=server.import_test(json.dumps(doc,ensure_ascii=False))
        self.assertEqual(spec["audioScripts"],doc["audioScripts"])
        self.assertEqual(spec["audioScripts"][0]["text"],TEXT)
        for vocab in (None, {}, [{"term":"Hello","translation":""}], [{"term":"Hi","translation":"привет","open":True}], VOCAB+[{"term":"hello","translation":"здравствуйте"}], [{"term":"x","translation":"я"*251}], [{"term":"x","translation":"\ud800"}], [{"term":"x","translation":"я"}]*2501):
            with self.subTest(value=str(vocab)[:60]),self.assertRaises(server.Problem):
                server.import_test(json.dumps({**doc,"audioScripts":[{"number":1,"text":TEXT,"vocabulary":vocab}]}))

    def test_five_recordings_full_vocabulary_large_json(self):
        doc=document()
        scripts=[]
        for n in range(1,6):
            words=[f"word{i}" for i in range(1000)]
            scripts.append({"number":n,"text":" ".join(words),"vocabulary":[{"term":w,"translation":"контекстный перевод слова: "+"пример "*10} for w in words]})
        doc["audioScripts"]=scripts
        raw=json.dumps(doc,ensure_ascii=False)
        self.assertGreater(len(raw.encode()),1024*1024)
        self.assertLess(len(raw.encode()),server.IMPORT_BYTES)
        self.assertLess(len(json.dumps({"text":raw},ensure_ascii=False).encode()),server.MAX_BODY)
        self.assertEqual(server.import_test(raw)[0]["audioScripts"],scripts)


class VocabularyHTTP(unittest.TestCase):
    setUp=fixtures.ScriptHTTP.setUp
    fixture_setup=fixtures.ScriptHTTP.fixture_setup
    req=fixtures.ScriptHTTP.req
    t=fixtures.ScriptHTTP.t
    c=fixtures.ScriptHTTP.c
    remote=fixtures.ScriptHTTP.remote
    make=fixtures.ScriptHTTP.make

    def test_late_edit_gates_copy_backup(self):
        work=self.make()
        wid=work["id"]
        path="works/"+wid+"/audio-scripts"
        join="join/"+work["code"]
        j,h=self.c(join+"/login","POST",dict(name="Fixture",pin="1234"))
        cookie=h["Set-Cookie"].split(";")[0]
        before=self.t("works/"+wid)["students"]
        self.t(path,"PATCH",dict(number=1,vocabulary=VOCAB))
        self.assertEqual(self.t("works/"+wid)["students"],before)
        self.assertEqual(self.t(path)["audioScripts"][0]["text"],TEXT)
        self.assertNotIn("audioScripts",self.c(join,cookie=cookie)[0]["work"])
        self.c(path,"GET",cookie=cookie,wanted=401)
        self.t(path,"PATCH",dict(open=True))
        self.assertNotIn("audioScripts",self.c(join,cookie=cookie)[0]["work"])
        submitted=self.c(join,"PATCH",dict(answers=["Alex"],submit=True),cookie)[0]
        self.assertEqual(submitted["work"]["audioScripts"][0]["vocabulary"],VOCAB)
        self.t(path,"PATCH",dict(open=False))
        self.assertNotIn("audioScripts",self.c(join,cookie=cookie)[0]["work"])
        self.t(path,"PATCH",dict(number=1,text="Edited text."))
        stored=self.t(path)["audioScripts"][0]
        self.assertEqual(stored["vocabulary"],VOCAB)
        self.t("works/"+wid,"PATCH",dict(audioScripts=[{"number":1,"text":"Edited again."}]))
        self.assertEqual(self.t(path)["audioScripts"][0]["vocabulary"],VOCAB)
        original=self.t("works/"+wid)
        copied=self.t("works","POST",{**original,"title":"Copy","status":"draft"})
        self.assertEqual(copied["audioScripts"][0]["vocabulary"],VOCAB)
        self.assertFalse(copied["audioScriptsOpen"])
        self.assertTrue(pulse_backup.snapshot(server.DB,manual=True))
        with sqlite3.connect(pulse_backup.recent(server.DB)[0]) as db:
            spec=json.loads(db.execute("SELECT spec FROM works WHERE id=?",(wid,)).fetchone()[0])
            self.assertEqual(spec["audioScripts"][0]["vocabulary"],VOCAB)


class VocabularyInProcess(unittest.TestCase):
    def test_storage_route_and_release_without_network(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as tmp, patch.multiple(server,create=True,DATA=Path(tmp),DB=Path(tmp)/"fixture.sqlite3",PREVIEW=False,URLS=[]):
            server.initialize()
            with server.database(write=True) as db:
                handler=SimpleNamespace(command="POST",require_teacher=lambda db: None)
                spec,_=server.import_test(json.dumps(document()))
                wid=server.create_work(db,spec)
                path=["works",wid,"audio-scripts"]
                handler.command="PATCH"
                def route(path,data):
                    return server.Handler.work_route(handler,db,path,data)
                route(path,{"number":1,"vocabulary":VOCAB})
                route(path,{"number":1,"text":"Revised script."})
                work=server.work_by_id(db,wid)
                self.assertEqual(work["audioScripts"][0]["vocabulary"],VOCAB)
                self.assertFalse(work["audioScriptsOpen"])
                student=server.new_student("Fixture pupil",1)
                student["submittedAt"]="2026-01-01T00:00:00Z"
                self.assertNotIn("audioScripts",server.student_view(work,student)["work"])
                route(path,{"open":True})
                work=server.work_by_id(db,wid)
                self.assertEqual(server.student_view(work,student)["work"]["audioScripts"][0]["vocabulary"],VOCAB)
                self.assertNotIn("audioScripts",server.student_view(work,{**student,"submittedAt":None})["work"])
                self.assertNotIn("audioScripts",server.student_view({**work,"showResults":False},student)["work"])
                route(["works",wid],{"audioScripts":[{"number":1,"text":"Second revision."}]})
                work=server.work_by_id(db,wid)
                self.assertEqual(work["audioScripts"][0]["vocabulary"],VOCAB)
                handler.command="POST"
                copied=route(["works"],{**work,"title":"Copy"})
                self.assertEqual(copied["audioScripts"][0]["vocabulary"],VOCAB)
                self.assertFalse(copied["audioScriptsOpen"])
            self.assertTrue(pulse_backup.snapshot(server.DB,manual=True))
            with sqlite3.connect(pulse_backup.recent(server.DB)[0]) as db:
                spec=json.loads(db.execute("SELECT spec FROM works WHERE id=?",(wid,)).fetchone()[0])
                self.assertEqual(spec["audioScripts"][0]["vocabulary"],VOCAB)
