"""Stage 2.1: regressions from classroom screenshots, template evidence, retries and cache."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ai
import methodology as m
import pedagogy as p
import server
from test_methodology import SETTINGS, example

BASE = {**SETTINGS, "level": "A1", "age": "10–12", "language": "Russian", "explanationLanguage": "Russian", "difficulty": "Easy"}
FIXTURES = [
    ("There is / There are", "There is a book on the table."),
    ("Plural endings", "Add -s to a noun. There are two pens."),
    ("OF PHRASES", "There is a glass of water."),
    ("Prepositions of place", "There is a toy in the box."),
    ("No + noun", "There is no apple in the bag."),
    ("asking for information", "Is there a book on the desk?"),
    ("There is / There are (short answers)", "Is there a book? Yes, there is."),
    ("Some / Any / No", "There isn't any milk left."),
    ("How many / How much", "How many books are there? How much water is there?"),
    ("Countable vs uncountable nouns", "Money is uncountable. Water is uncountable."),
]


def item(topic, prompt, options, key, explanation="Правильная форма определяется контекстом."):
    return {**example(prompt, options, key), "topic": topic, "explanation": explanation}


def slot(topic, kind="choice"):
    return dict(topic=topic, focus=topic, kind=kind)


def row(topic, fragment):
    return dict(name=topic, evidence=fragment, **{k: [] for k in m.MAP_FIELDS})


class ScreenshotRegressions(unittest.TestCase):
    def test_01_false_countability(self):
        q = item("There is / There are", "There ___ a book on the table.", ("was","is","were","are"), "is",
                 "Правильный ответ — 'is', потому что используется с несчетным существительным 'book'.")
        self.assertTrue(p.explanation_problem(q))
        self.assertTrue(m.checks(q, BASE)[1])
        self.assertTrue(m.source_checks(q, "A book is a countable noun."))
        for wrong in ("Book is an uncountable noun.", "Book — это неисчисляемое существительное.",
                      "Используется с неисчисляемым существительным book."):
            q["explanation"] = wrong
            self.assertTrue(p.explanation_problem(q), wrong)
        q["explanation"] = "Book — исчисляемое существительное в единственном числе."
        self.assertFalse(p.explanation_problem(q))

    def test_02_plural_valid(self):
        q = item("Plural endings","There are two ___.",("pen","pen's","pens","pens'"),"pens")
        self.assertFalse(m.checks(q, BASE)[0])

    def test_03_of_not_be(self):
        q = item("OF PHRASES","There ___ a glass of water.",("is","was","were","are"),"is")
        self.assertTrue(m.checks(q, BASE)[0])

    def test_04_contradictory_preposition(self):
        q = item("Prepositions of place","There ___ a book on the table. Choose the correct preposition.",
                 ("are","in","on","is"),"is","Правильный предлог «on» отвечает на вопрос где.")
        self.assertTrue(p.contradiction(q))
        self.assertTrue(p.explanation_problem(q))
        self.assertTrue(m.checks(q, BASE)[0])

    def test_05_ambiguous_no(self):
        q = item("No + noun","There ___ apple in the bag. Choose the correct word.",
                 ("is no","is an","is a","is any"),"is no")
        self.assertTrue(p.ambiguity(q))
        self.assertTrue(m.checks(q, BASE)[0])
        q["prompt"] = "The bag is empty. There ___ apple in the bag."
        self.assertFalse(p.ambiguity(q))

    def test_06_ambiguous_short_answer(self):
        q = item("There is / There are (short answers)","Is there a book? — ___",
                 ("Yes, there are.","Yes, there is.","Yes, there's a book.","Yes, there is a book."),"Yes, there is.")
        self.assertTrue(p.ambiguity(q))
        self.assertTrue(m.checks(q, BASE)[0])
        q["prompt"] = "Is there a book? Give a short affirmative answer: ___"
        self.assertFalse(p.ambiguity(q))
        self.assertFalse(p.target_problem(q))

    def test_short_answer_requires_polarity_when_both_are_possible(self):
        q = item("There is / There are (short answers)", "Is there a book? Give a short answer: ___",
            ("Yes, there is.","No, there isn't.","Yes, there are.","No, there aren't."), "Yes, there is.")
        self.assertTrue(p.ambiguity(q))
        q["prompt"] = "Is there a book? Give a short affirmative answer: ___"
        self.assertFalse(p.ambiguity(q))

    def test_07_quantifier_not_be(self):
        q = item("Some / Any / No","There ___ cartons of milk in the fridge.",("no","any","is","are"),"are")
        self.assertTrue(m.checks(q, BASE)[0])
        q = item("How many / How much","There ___ books in the room.",("has","is","are","have"),"are")
        self.assertTrue(m.checks(q, BASE)[0])
        q = item("Countable vs uncountable nouns","There ___ two children.",("have","is","are","has"),"are")
        self.assertTrue(m.checks(q, BASE)[0])

    def test_08_how_many_valid(self):
        q = item("How many / How much","How ___ books are there?",("any","much","many","some"),"many")
        self.assertFalse(m.checks(q, BASE)[0])

    def test_09_boilerplate_not_context(self):
        for suffix in ("", " Choose the correct preposition.", " Choose the correct word."):
            q = item("Prepositions of place","There is a book ___ the table."+suffix,("on","in","under","near"),"on")
            self.assertTrue(m.context_missing(q))

    def test_10_countability_positive_cases(self):
        q = item("There is / There are","There ___ some water.",("is","are","has","have"),"is",
                 "Water — неисчисляемое существительное.")
        self.assertFalse(p.explanation_problem(q))
        q["explanation"] = "Water is an uncountable noun, so use is."
        self.assertFalse(p.explanation_problem(q))

    def test_11_goal_audit(self):
        q = item("OF PHRASES","There ___ a glass of water.",("is","are","has","have"),"is")
        payload = m.audit_request(BASE, True, q, "A glass of water.", [])
        self.assertIn("alignment", payload["format"]["properties"])
        self.assertIn("NOT is/are", json.loads(payload["messages"][1]["content"])["intended_skill"])


class TemplatesAndMap(unittest.TestCase):
    def test_exact_quote_and_key_all_ten(self):
        for topic, fragment in FIXTURES:
            for lang in ("Russian","English"):
                with self.subTest(topic=topic, lang=lang):
                    c = p.template({**BASE, "language":lang, "explanationLanguage":lang},slot(topic),[(3,fragment)],"Easy",[])
                    self.assertIsNotNone(c)
                    q, focus = c
                    self.assertIn(q["source"],fragment)
                    self.assertTrue(focus)
                    self.assertEqual(q["page"],3)
                    q = server.question(q,1)
                    self.assertFalse(m.checks(q,{**BASE,"language":lang})[0])
                    self.assertFalse(m.checks(q,{**BASE,"language":lang})[1])
                    self.assertEqual(server.auto_grade(q,q["answer"]),1)
                    for distractor in set(q["options"])-{q["answer"]}:
                        self.assertEqual(server.auto_grade(q,distractor),0)

    def test_every_bank_entry(self):
        for category, rows in p.BANK.items():
            for pattern,prompt,opts,key,ru,en,focus in rows:
                self.assertEqual(len(set(opts)),len(opts))
                self.assertIn(key,opts)
                self.assertEqual(prompt.count("___"),1)
                self.assertTrue(ru and en and focus)

    def test_templates_not_used_for_unrelated_content_or_customization(self):
        topic, fragment = FIXTURES[2]
        for data in ({**BASE,"translation":True},{**BASE,"notes":"Use only animals."},
                     {**BASE,"difficulty":"Hard"},{**BASE,"level":"C1"}):
            self.assertIsNone(p.template(data,slot(topic),[(1,fragment)],"Easy",[]))
        self.assertIsNone(p.template(BASE,slot(topic,"multi"),[(1,fragment)],"Easy",[]))
        self.assertIsNone(p.template(BASE,slot(topic),[(1,"A topic about sports.")],"Easy",[]))
        self.assertIsNone(p.template(BASE,slot("Countable nouns"),[(1,"I drink water.")],"Easy",[]))

    def test_topic_aliases_not_subtopics(self):
        for a,b in [("How much / How many","How many / How much"),("Prepositions of place","Prepositions of place in sentences"),
                    ("Countable vs uncountable nouns","Uncountable and countable nouns")]:
            self.assertEqual(m.canonical(a),m.canonical(b))
        self.assertNotEqual(m.canonical("There is / There are"),m.canonical("There is / There are (short answers)"))
        self.assertNotEqual(m.canonical("Some / Any / No"),m.canonical("Some / Any"))
        self.assertNotEqual(m.canonical("No + noun"),m.canonical("Some / Any / No"))

    def test_goal_not_generic_verb(self):
        index={}
        m.merge(index,[{**row("OF PHRASES","a cup of tea"),"subtopics":["Singular affirmative"]}],1,0)
        plan=m.schedule(index,1,["choice"],[])
        self.assertEqual(plan[0]["focus"],"OF PHRASES")
        self.assertIn("NOT is/are", p.goal(plan[0]["topic"],plan[0]["focus"]))

    def test_questions_and_cache_across_restart(self):
        pages = [(i,t) for i,(_,t) in enumerate(FIXTURES,1)]
        calls=[]
        def mock_request(endpoint,body,*args):
            self.assertEqual(endpoint,"chat")
            self.assertTrue(body["messages"][0]["content"].startswith("MAP"))
            data=json.loads(body["messages"][1]["content"])
            calls.append(data["page"])
            topic=FIXTURES[data["page"]-1][0]
            return {"message":{"content":json.dumps({"topics":[row(topic,data["fragment"])]})}}
        with tempfile.TemporaryDirectory() as folder, patch.object(ai,"confirm_model",return_value=True), patch.object(ai,"request",side_effect=mock_request):
            folder=Path(folder)
            extract=lambda pdf: {"chunks":pages,"warnings":[]}
            job=ai.Manager(folder,extract,server.question)
            d={**BASE,"pdf":"fake pdf input","title":"Regression lesson","count":10}
            job.start("analyze",d); job.worker.join(5)
            state=job.status()
            self.assertEqual(state["phase"],"done",state.get("message"))
            self.assertEqual(len(calls),10)
            self.assertTrue(job.cache_path.exists())
            job=ai.Manager(folder,extract,server.question)
            self.assertEqual(job.status()["mapId"],state["mapId"])
            job.start("analyze",d); job.worker.join(5)
            self.assertEqual(len(calls),10)
            self.assertTrue(job.status()["cachedAnalysis"])
            job.start("generate",{**BASE,"count":10,"mapId":job.status()["mapId"],"priorities":[str(i) for i in range(1,11)]})
            job.worker.join(5)
            result=job.status()
            self.assertEqual(result["phase"],"done",result.get("message"))
            self.assertEqual(len(result["questions"]),10,result.get("report"))
            self.assertEqual(result["report"]["passed"],10)
            self.assertEqual(result["report"]["timings"]["analysis"],0)
            self.assertEqual(len(calls),10)
            self.assertEqual(len(set(q["topic"] for q in result["questions"])),10)
            # No source blocks sent to student view, and saved result can be resumed.
            w=server.work_spec(dict(title="Test", status="active", questions=result["questions"]))
            w["demo"]=False
            student=server.student_view(w,server.new_student("test",1))
            self.assertNotIn("source",student["work"]["questions"][0])
            self.assertNotIn("answer",student["work"]["questions"][0])
            job=ai.Manager(folder,extract,server.question)
            self.assertEqual(job.status()["activeMap"],state["mapId"])
            self.assertEqual(len(job.status()["questions"]),10)
            self.assertNotEqual(ai.material_key(d),ai.material_key({**d,"pdf":"changed"}))
            self.assertNotEqual(ai.material_key(d),ai.material_key({**d,"model":"qwen3:8b"}))
            self.assertEqual(ai.material_key(d),ai.material_key({**d,"count":15}))

    def test_mixed_recovers_failed_ai_slots(self):
        topic,fragment = FIXTURES[2]
        def mock_request(endpoint,body,*args):
            stage=body["messages"][0]["content"].split(".")[0]
            if stage=="MAP":
                data={"topics":[row(topic,fragment)]}
            else:
                data={"questions":[]}
            return {"message":{"content":json.dumps(data)}}
        with tempfile.TemporaryDirectory() as folder, patch.object(ai,"confirm_model",return_value=True), patch.object(ai,"request",side_effect=mock_request):
            job=ai.Manager(Path(folder),None,server.question)
            job.start("generate",{**BASE,"count":2,"difficulty":"Mixed","text":fragment})
            job.worker.join(5)
            result=job.status()
            self.assertEqual(result["phase"],"done",result.get("message"))
            self.assertEqual(result["report"]["passed"],2,result["report"])
            self.assertNotEqual(result["questions"][0]["prompt"],result["questions"][1]["prompt"])
            self.assertTrue(any("шаблону" in note for note in result["questions"][1]["review"]["notes"]))

    def test_cache_corruption(self):
        with tempfile.TemporaryDirectory() as folder:
            file=Path(folder)/"ai-material-v21.json"
            file.write_text("not json")
            job=ai.Manager(Path(folder),None,server.question)
            self.assertIsNone(job.material)
            self.assertEqual(job.status()["phase"],"idle")
            file.write_text(json.dumps({"version":20,"material":{}}))
            self.assertIsNone(ai.load_material(file))


class RetryPipeline(unittest.TestCase):
    def run_case(self, draft, expected, force_bad=False):
        passage="A book is a countable noun. There is a book on the desk. There are two pens."
        counts={"generate":0,"solve":0,"audit":0}
        def mock_request(endpoint,body,*args):
            stage=body["messages"][0]["content"].split(".")[0]
            if stage=="MAP":
                response=dict(topics=[row(draft["topic"],passage)])
            elif stage=="SOLVE":
                counts["solve"]+=1
                payload=json.loads(body["messages"][1]["content"])
                response={chr(65+i):"yes" if o==draft["answer"] else "no" for i,o in enumerate(payload["options"])}
                response["clarity"]="sufficient"
            elif stage=="AUDIT":
                counts["audit"]+=1
                response=dict(**dict.fromkeys(m.CRITERIA,True),difficulty="Easy")
            else:
                counts["generate"]+=1
                response={"questions":[]} if counts["generate"]<3 and not force_bad else {"questions":[{**draft,"quote":"There is a book on the desk.","correct":[draft["answer"]]}]}
            return {"message":{"content":json.dumps(response)}}
        with tempfile.TemporaryDirectory() as folder, patch.object(ai,"confirm_model",return_value=True),patch.object(ai,"request",side_effect=mock_request):
            job=ai.Manager(Path(folder),None,server.question)
            job.start("generate",{**BASE,"notes":"Use a classroom scenario.","text":passage,"count":1})
            job.worker.join(5)
            result=job.status()
            self.assertEqual(result["phase"],"done" if expected!="rejected" else "error",result.get("message"))
            if expected=="rejected":
                self.assertFalse(result["questions"])
                self.assertEqual(result["report"]["failures"][0]["number"],1)
            else:
                self.assertEqual(result["questions"][0]["review"]["state"],expected)
            return counts

    def test_third_attempt_fills_slot(self):
        draft=item("There is / There are","There ___ two pens.",("is","are","have","has"),"are",
                   "Pens — множественное число, поэтому используется are.")
        counts=self.run_case(draft,"corrected")
        self.assertEqual(counts["generate"],3)
        self.assertEqual(counts["solve"],1)

    def test_mismatch_rejected_even_if_model_would_approve(self):
        draft=item("OF PHRASES","There ___ a book on the desk.",("is","are","have","has"),"is")
        counts=self.run_case(draft,"rejected",True)
        self.assertEqual(counts["generate"],3)
        self.assertEqual(counts["solve"],0)

    def test_bad_explanation_cannot_get_green(self):
        draft=item("There is / There are","There ___ a book on the desk.",("is","are","have","has"),"is",
                   "Правильный ответ is, так как book — неисчисляемое существительное.")
        counts=self.run_case(draft,"manual",True)
        self.assertEqual(counts["audit"],2)

if __name__ == "__main__":
    unittest.main(verbosity=2)
