import datetime as dt
import io
import json
import subprocess
import unittest
import zipfile
from pathlib import Path
import test_knowledge_http as KHTTP
import progress_reports as R
import knowledge

def reader(data):
    # Pulse already bundles pypdf. Use the shipped library, not an external PDF tool.
    import sys
    vendor=str(Path(__file__).resolve().parent/"vendor")
    if vendor not in sys.path:sys.path.insert(0,vendor)
    from pypdf import PdfReader
    return PdfReader(io.BytesIO(data))
def text(data):
    return "\n".join(p.extract_text() for p in reader(data).pages)

class ReportsHTTP(KHTTP.KnowledgeHTTP):
    # Only the report-specific test here; parent cases are tested in its own module.
    def test_pdf_and_zip_privacy(self):
        _,a=self.create_attempt("Источник A","Adults","Пётр",[1,0.02,0,1])
        _,b=self.create_attempt("Источник B","Adults","Пётр",[1,1,1,1])
        _,c=self.create_attempt("Источник B","Adults","Юлия",[0,1,0,1])
        _,d=self.create_attempt("Чужой","Kids","Секретный ученик",[0]*4)
        p=self.t("knowledge/profiles","POST",{"name":"Пётр","group":"Adults","attemptIds":[a,b]})
        self.t("knowledge/profiles","POST",{"name":"Юлия","group":"Adults","attemptIds":[c]})
        self.t("knowledge/profiles","POST",{"name":"Секретный ученик","group":"Kids","attemptIds":[d]})
        path="/api/knowledge/exports"; data={"mode":"individual","profileId":p["id"],"subject":"English","days":0,"comment":"Отличная работа. Повтори Some / Any."}
        pdf,headers=self.req(path,"POST",data,self.auth)
        self.assertEqual(headers["Content-Type"],"application/pdf")
        self.assertIn("filename*=UTF-8''",headers["Content-Disposition"])
        t=text(pdf)
        for s in ["Пётр","English with Antony","100%","75,25%","Отличная работа","Источник A"]:self.assertIn(s,t)
        self.assertNotIn("Юлия",t);self.assertNotIn("Секретный ученик",t)
        self.assertTrue(len(reader(pdf).pages)>0)
        group={"mode":"group","group":"Adults","subject":"English","days":0}
        pdf,_=self.req(path,"POST",group,self.auth);t=text(pdf)
        self.assertIn("Adults",t);self.assertIn("66,83%",t)
        for s in ["Пётр","Юлия","Секретный ученик","Источник A"]:self.assertNotIn(s,t)
        archive,headers=self.req(path,"POST",dict(group,mode="batch"),self.auth)
        self.assertEqual(headers["Content-Type"],"application/zip")
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            self.assertIsNone(z.testzip());self.assertEqual(len(z.namelist()),2)
            alltexts=[text(z.read(n)) for n in z.namelist()]
            self.assertTrue(any("Пётр" in t and "Юлия" not in t for t in alltexts))
            self.assertTrue(any("Юлия" in t and "Пётр" not in t for t in alltexts))
        self.req(path,"POST",data,wanted=401)
        self.req(path,"POST",dict(group,group="Kids"),self.auth,wanted=409)
        self.req(path,"POST",dict(group,mode="batch",comment="Личный комментарий"),self.auth,wanted=400)
        self.req(path,"POST",dict(data,days=1),self.auth,wanted=400)
        self.req(path,"POST",dict(data,profileId="not-a-profile"),self.auth,wanted=400)
        self.req(path,"POST",data,{"Host":"pulse-test.ngrok-free.dev","X-Forwarded-Proto":"https",**self.auth},wanted=404,httpd=self.pupil)
    def test_group_single_pupil_topic_is_hidden(self):
        _,a=self.create_attempt("A","Group","Алекс",[1]*4,topic="Private topic")
        _,b=self.create_attempt("B","Group","Лена",[0]*4,topic="Other private topic")
        for name,aid in [("Алекс",a),("Лена",b)]:self.t("knowledge/profiles","POST",{"name":name,"group":"Group","attemptIds":[aid]})
        pdf,_=self.req("/api/knowledge/exports","POST",{"mode":"group","group":"Group","subject":"English","days":0},self.auth)
        self.assertGreaterEqual(text(pdf).count("Скрыто"),2)
    # Override parent tests to avoid repeating their fixtures and counts.
    test_link_explicit_identity_persistence_conflicts_and_manual_grades=None
    test_auth_remote_isolation_and_atomic_create=None
    test_fingerprint_choice_reorder_and_distinct_options=None

class ReportCalculation(unittest.TestCase):
    def test_matches_js_and_handles_partial_and_repeated(self):
        now=dt.datetime(2026,12,19,tzinfo=dt.timezone.utc)
        def item(n,g,topic="Some / Any",m=1):
            return dict(topic=topic,topicKey=knowledge.norm(topic),fingerprint=str(n),maximum=m,grade=g,difficulty="Easy")
        hist=[dict(id="a",title="A",subject="English",submittedAt="2026-12-01T00:00:00Z",items=[item(1,0),item(2,1),item(3,.02),item(4,2,m=2)]),
              dict(id="b",title="B",subject="English",submittedAt="2026-12-18T00:00:00Z",items=[item(1,0),item(5,1),item(6,1),item(7,1),item(8,None,"Unknown")]),
              dict(id="c",title="C",subject="English",submittedAt=None,items=[])]
        actual=R.analyze(hist,"english",0,now)
        self.assertAlmostEqual(actual["overall"]["percent"],6.02/9*100)
        t=next(x for x in actual["topics"] if x["key"]=="some / any")
        self.assertEqual(t["repeatErrors"],1);self.assertEqual(t["band"],"mid")
        self.assertIsNone(actual["comparison"]);self.assertAlmostEqual(t["comparison"]["delta"],14.6)
        if __import__("shutil").which("node"):
            script="const K=require('./public/knowledge-core.js');let h=JSON.parse(require('fs').readFileSync(0,'utf8'));let a=K.analyze(h,{subject:'english',days:0,now:Date.parse('2026-12-19T00:00:00Z')});console.log(JSON.stringify({pct:a.overall.percent,topics:a.topics.map(t=>({key:t.key,band:t.band,repeatErrors:t.repeatErrors,comparison:t.comparison?.delta??null}))}));"
            js=json.loads(subprocess.check_output(["node","-e",script],input=json.dumps(hist).encode()))
            self.assertAlmostEqual(js["pct"],actual["overall"]["percent"])
            for x,y in zip(js["topics"],actual["topics"]):
                self.assertEqual((x["key"],x["band"],x["repeatErrors"]),(y["key"],y["band"],y["repeatErrors"]))
                self.assertEqual(x["comparison"],y["comparison"]["delta"] if y["comparison"] else None)
        self.assertEqual(len(R.analyze(hist,"english",7,now)["history"]),1)
    def test_pdf_long_labels_and_no_results(self):
        now=dt.datetime(2026,12,19,tzinfo=dt.timezone.utc)
        r={"profile":{"id":"a","name":"Алексей "+("ДлинноеИмя"*9),"group":"A2"},"history":[]}
        self.assertIn("нет привязанных",text(R.individual(r,"english","English",0,now,"Мой комментарий")))
        longtopic="VeryLongUnbrokenTopic"*22
        r["history"]=[dict(id=str(i),title="Тема "+("VeryLongTitle"*25),subject="English",submittedAt="2026-12-18T00:00:00Z",items=[dict(topic=longtopic+str(i),topicKey=longtopic+str(i),grade=1,maximum=1,fingerprint=str(i),difficulty="Easy")]) for i in range(25)]
        doc=R.individual(r,"english","English",0,now,"Комментарий "*160)
        rd=reader(doc);self.assertGreater(len(rd.pages),3)
        self.assertIn("Как читать отчёт",text(doc))
