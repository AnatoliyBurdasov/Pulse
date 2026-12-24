"""Real HTTP integration, local grading and mocked Responses transport, no live API."""
import copy
import json
import os
import unittest
from unittest.mock import patch, Mock
import server
import smart
from knowledge import KnowledgeError
from test_knowledge_http import KnowledgeHTTP

class SmartHTTP(unittest.TestCase):
    fixture_setup=KnowledgeHTTP.setUp
    req=KnowledgeHTTP.req
    t=KnowledgeHTTP.t
    def setUp(self):
        limiter=patch.object(server,"ATTEMPTS",{})
        limiter.start()
        self.addCleanup(limiter.stop)
        self.fixture_setup()
    def test_smart_pipeline(self):
        qs=[
            dict(type="short",prompt="Plural of child",answer="children",grading={"mode":"strict"}),
            dict(type="blank",prompt="There ___ any milk.",answer="isn't",alternatives=["is not"],grading={"mode":"flexible"}),
            dict(type="short",prompt="Translate: В холодильнике немного молока.",answer="There is some milk in the fridge.",grading={"mode":"intelligent","criteria":"Use there is/are."}),
            dict(type="open",prompt="Describe the kitchen.",answer="There is a table.",grading={"mode":"manual"}),
            dict(type="choice",prompt="Pick",options=["yes","no"],answer="yes")]
        w=self.t("works","POST",dict(title="Private title",group="Private group",subject="English",questions=qs,status="draft"))
        path="smart/"+w["id"]
        self.t(path+"/settings","PATCH",{"updatedAt":w["updatedAt"],"questions":[{"index":2,"grading":{"mode":"intelligent","criteria":"Required there is."},"alternatives":["There is a little milk in the fridge."]}]})
        w=self.t("works/"+w["id"],"PATCH",{"status":"active"})
        url="/api/join/"+w["code"]
        d,h=self.req(url+"/login","POST",{"name":"Private Pupil","pin":"1234"});sid=d["student"]["id"];cookie={"Cookie":h["Set-Cookie"].split(";")[0]}
        self.assertNotIn("grading",d["work"]["questions"][2]);self.assertNotIn("answer",d["work"]["questions"][2])
        self.req(url,"PATCH",{"studentId":sid,"answers":["Children","is not","There are some milk in the fridge.","Private Pupil: test@example.com There is a chair.","yes"],"submit":True},cookie)
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"],[0,1,None,None,1])
        r=self.t(path+"/queue");self.assertEqual([x["index"] for x in r["rows"]],[0,2,3])
        self.t(path+"/settings","PATCH",{"updatedAt":w["updatedAt"],"questions":[]},409)
        packet=self.t(path+"/prepare","POST",{"items":[{"studentId":sid,"index":2},{"studentId":sid,"index":3}]})["report"]
        encoded=json.dumps(packet,ensure_ascii=False)
        for secret in (sid,w["id"],w["code"],"Private title","Private group","Private Pupil","test@example.com"):self.assertNotIn(secret,encoded)
        result={"format":smart.RESULT,"version":1,"batchId":packet["batchId"],"results":[
            {"itemId":packet["items"][0]["itemId"],"verdict":"partial","points":.75,"correction":"There is some milk in the fridge.","explanation":"Milk is uncountable."},
            {"itemId":packet["items"][1]["itemId"],"verdict":"review","points":None,"correction":"","explanation":"Needs teacher."}]}
        raw=json.dumps(result)
        prev=self.t(path+"/preview","POST",{"text":raw});self.assertEqual(prev["results"][0]["name"],"Private Pupil")
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"][2],None)
        bad=copy.deepcopy(result);bad["results"][0]["points"]=2
        self.t(path+"/preview","POST",{"text":json.dumps(bad)},400)
        self.t(path+"/apply","POST",{"text":raw,"confirm":False,"choices":[{"itemId":result["results"][0]["itemId"],"points":.5}]},400)
        self.t(path+"/apply","POST",{"text":raw,"confirm":True,"choices":[{"itemId":result["results"][0]["itemId"],"points":.5}]})
        self.assertEqual(self.t("works/"+w["id"])["students"][0]["grades"],[0,1,.5,None,1])
        self.t(path+"/apply","POST",{"text":raw,"confirm":True,"choices":[{"itemId":result["results"][0]["itemId"],"points":0}]},409)
        server.initialize()
        self.assertEqual(self.t(path+"/queue")["history"][0]["feedback"][0]["approved"],.5)
        self.req("/api/"+path+"/queue",wanted=401)
        self.req("/api/"+path+"/prepare","POST",{"items":[]},cookie,wanted=401)
        headers={"Host":"pulse-test.ngrok-free.dev","X-Forwarded-Proto":"https",**self.auth}
        self.req("/api/"+path+"/queue",headers=headers,wanted=404,httpd=self.pupil)
        self.req("/smart.html",headers=headers,wanted=404,httpd=self.pupil)
        with patch.dict(os.environ,{"PULSE_OPENAI_ENABLED":"0"},clear=False):
            self.assertFalse(self.t("smart/status")["enabled"])
            self.t(path+"/api","POST",{"confirm":True,"text":encoded},409)
    def test_stale_api_and_import(self):
        w=self.t("works","POST",dict(title="Review",subject="English",status="active",questions=[dict(type="short",prompt="Translate: книга",answer="a book",grading={"mode":"intelligent"})]))
        url="/api/join/"+w["code"];d,h=self.req(url+"/login","POST",{"name":"Test Pupil","pin":"1234"});sid=d["student"]["id"];cookie={"Cookie":h["Set-Cookie"].split(";")[0]}
        self.req(url,"PATCH",{"studentId":sid,"answers":["book"],"submit":True},cookie)
        path="smart/"+w["id"];packet=self.t(path+"/prepare","POST",{"items":[{"studentId":sid,"index":0}]})["report"]
        result={"format":smart.RESULT,"version":1,"batchId":packet["batchId"],"results":[{"itemId":packet["items"][0]["itemId"],"verdict":"partial","points":.5,"correction":"a book","explanation":"Article needed only if context requires it."}]}
        with patch.dict(os.environ,{"PULSE_OPENAI_ENABLED":"1","OPENAI_API_KEY":"test-not-real","PULSE_OPENAI_MODEL":"test-model"}),patch.object(smart,"call_api",return_value=json.dumps(result)) as send:
            self.assertTrue(self.t("smart/status")["enabled"])
            self.t(path+"/api","POST",{"confirm":False,"text":json.dumps(packet)},400);send.assert_not_called()
            self.t(path+"/api","POST",{"confirm":True,"text":json.dumps(packet)});send.assert_called_once()
            self.assertIsNone(self.t("works/"+w["id"])["students"][0]["grades"][0])
            self.t("works/"+w["id"]+"/students/"+sid,"PATCH",{"grades":[1]})
            self.t(path+"/api","POST",{"confirm":True,"text":json.dumps(packet)},409);self.assertEqual(send.call_count,1)
            self.t(path+"/preview","POST",{"text":json.dumps(result)},409)
    def test_questions_and_import(self):
        q=server.question({"type":"short","prompt":"Write something.","answer":"a book","alternatives":["one book"],"grading":{"mode":"intelligent"}},1)
        self.assertEqual(server.auto_grade(q,"ONE BOOK"),1);self.assertIsNone(server.auto_grade(q,"book"))
        q=server.question({"type":"short","prompt":"Write something.","answer":"a book","grading":{"mode":"strict"}},1)
        self.assertEqual(server.auto_grade(q,"A book"),0)
        q=server.question({"type":"short","prompt":"Write something.","answer":"a book"},1)
        self.assertEqual(server.auto_grade(q,"A book"),1);self.assertEqual(server.auto_grade(q,"book"),0)
        q=server.question({"type":"short","prompt":"Write something.","answer":"a book","grading":{"mode":"manual"}},1)
        self.assertIsNone(server.auto_grade(q,"a book"))
        spec,_=server.import_test(json.dumps({"format":"pulse-test","version":1,"title":"Smart","questions":[
            {"type":"short","prompt":"Translation","answer":"a book","studentTip":"Book is countable and singular, so use the article a.","alternatives":["one book"],"grading":{"mode":"intelligent","criteria":"Use an article."}}]}))
        self.assertEqual(spec["questions"][0]["grading"]["mode"],"intelligent")

class SmartAPI(unittest.TestCase):
    def test_transport_off_and_explicit_payload(self):
        mock=Mock()
        report={"batchId":"a"*24,"items":[]}
        with patch.dict(os.environ,{"PULSE_OPENAI_ENABLED":"0","OPENAI_API_KEY":"fake","PULSE_OPENAI_MODEL":"fake"}):
            with self.assertRaises(KnowledgeError):smart.call_api(report,mock)
            mock.open.assert_not_called()
        payload={"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"{}"}]}]}
        mock.open.return_value.__enter__=Mock(return_value=Mock(read=Mock(return_value=json.dumps(payload).encode())))
        mock.open.return_value.__exit__=Mock(return_value=False)
        with patch.dict(os.environ,{"PULSE_OPENAI_ENABLED":"1","OPENAI_API_KEY":"fake","PULSE_OPENAI_MODEL":"fake"}):
            self.assertEqual(smart.call_api(report,mock),"{}")
        request=mock.open.call_args.args[0];d=json.loads(request.data)
        self.assertEqual(request.full_url,smart.URL);self.assertEqual(d["model"],"fake");self.assertFalse(d["store"])
        self.assertTrue(d["text"]["format"]["strict"]);self.assertEqual(d["max_output_tokens"],8000)
        self.assertEqual(request.get_header("Authorization"),"Bearer fake")
    def test_reject_incomplete(self):
        mock=Mock()
        mock.open.return_value.__enter__=Mock(return_value=Mock(read=Mock(return_value=b'{"status":"incomplete"}')))
        mock.open.return_value.__exit__=Mock(return_value=False)
        with patch.dict(os.environ,{"PULSE_OPENAI_ENABLED":"1","OPENAI_API_KEY":"fake","PULSE_OPENAI_MODEL":"fake"}):
            with self.assertRaises(KnowledgeError):smart.call_api({"batchId":"a"*24,"items":[]},mock)


del KnowledgeHTTP
