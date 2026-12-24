"""Regression tests for prepared-test imports. No Ollama, network or production data."""
import copy
import json
from pathlib import Path
import unittest
import server

SAMPLE = Path(__file__).parent / "public" / "Pulse_Example_Test.json"

def document(questions=None):
    data = json.loads(SAMPLE.read_text(encoding="utf-8"))
    if questions is not None:
        data["questions"] = questions
    return data

def validate(data, reviewed=False):
    return server.import_test(json.dumps(data, ensure_ascii=False), reviewed)

class ImportTest(unittest.TestCase):
    def test_example(self):
        work, warnings = validate(document())
        self.assertEqual(len(work["questions"]), 10)
        self.assertEqual(work["status"], "draft")
        self.assertFalse(work["showResults"])
        self.assertFalse(warnings)
        self.assertTrue(all(q["review"]["state"] == "manual" for q in work["questions"]))
        self.assertEqual(sum(q["points"] for q in work["questions"]), 10)
        for original, q in zip(document()["questions"], work["questions"]):
            for k, v in original.items():
                self.assertEqual(q[k], v)
            self.assertEqual(server.auto_grade(q, q["answer"]), 1)

    def test_all_seven_formats(self):
        questions = [
            {"type":"choice","prompt":"Choose","options":["is","are"],"answer":"is"},
            {"type":"multi","prompt":"Choose two","options":["a","b","c"],"key":[0,2]},
            {"type":"tf","prompt":"Snow is cold.","options":["True","False"],"answer":"True"},
            {"type":"blank","prompt":"We ___ friends.","answer":"are","alternatives":["were"]},
            {"type":"match","prompt":"Match","left":["one","two"],"options":["2","1"],"key":[1,0]},
            {"type":"short","prompt":"Number after two","answer":"three"},
            {"type":"open","prompt":"Describe a room.","answer":"There is a lamp."},
        ]
        for q in questions:
            q["studentTip"] = "This fixture tests the answer format; its key specifies the expected answer."
        work, _ = validate(document(questions), True)
        grades = [server.auto_grade(q,a) for q,a in zip(work["questions"],["is","[2,0]","True","were","[1,0]","THREE","There is a chair."])]
        self.assertEqual(grades, [1,1,1,1,1,1,None])
        self.assertTrue(all(q["review"]["state"] == "reviewed" for q in work["questions"]))
        self.assertEqual(server.work_spec({**work,"status":"active"})["status"],"active")

    def test_review_blocks_publish(self):
        work,_=validate(document())
        with self.assertRaises(server.Problem):
            server.work_spec({**work,"status":"active"})

    def test_version(self):
        for fmt,v in [("anything",1),("pulse-test",2),("pulse-test",True)]:
            with self.subTest(fmt=fmt,v=v),self.assertRaises(server.Problem):
                validate({**document(),"format":fmt,"version":v})

    def test_unsafe_fields(self):
        for field,value in [("id","123"),("status","active"),("students",[]),("review",{}),("code","123")]:
            with self.subTest(field=field),self.assertRaises(server.Problem):
                validate({**document(),field:value})
        data=document()
        data["questions"][0]["review"]={"state":"passed"}
        with self.assertRaises(server.Problem):
            validate(data)

    def test_invalid_lengths(self):
        for n in (0,101):
            with self.subTest(n=n),self.assertRaises(server.Problem):
                validate(document([document()["questions"][0]]*n))
        with self.assertRaises(server.Problem):
            server.import_test("x"*(server.IMPORT_BYTES+1))

    def test_malformed(self):
        for raw in ("", "not json", "[]", "{}", '{"format":"pulse-test","format":"other"}', '{"x":NaN}', r'{"x":"\ud800"}'):
            with self.subTest(raw=raw),self.assertRaises(server.Problem):
                server.import_test(raw)

    def test_bom(self):
        w,_=server.import_test("\ufeff"+SAMPLE.read_text(encoding="utf-8"))
        self.assertEqual(len(w["questions"]),10)

    def test_wrong_key_and_options(self):
        q=document()["questions"][0]
        for patch in ({"answer":"was"},{"options":["is","IS"]},{"points":True},{"type":[]},{"difficulty":"Expert"},{"explanation":123},{"page":-1}):
            with self.subTest(patch=patch),self.assertRaises(server.Problem):
                validate(document([{**q,**patch}]))

    def test_multi_match_blank_errors(self):
        for question in [
            {"type":"multi","prompt":"Pick","options":["A","B","C"],"key":[0,1,2]},
            {"type":"multi","prompt":"Pick","options":["A","B","C"],"key":[0,True]},
            {"type":"match","prompt":"Match","left":["A","B"],"options":["1","2"],"key":[0,0]},
            {"type":"blank","prompt":"Two ___ ___","answer":"A"},
            {"type":"blank","prompt":"One ___","answer":"A","alternatives":["a"]},
            {"type":"tf","prompt":"Test","options":["False","True"],"answer":"True"},
        ]:
            with self.subTest(question=question),self.assertRaises(server.Problem):
                validate(document([question]))

    def test_warnings_are_not_deletion(self):
        q=copy.deepcopy(document()["questions"][0])
        q.pop("explanation")
        work,warnings=validate(document([q,q]))
        self.assertEqual(len(work["questions"]),2)
        self.assertEqual(len(warnings),3)
        self.assertTrue(all(x["review"]["state"]=="manual" for x in work["questions"]))

    def test_literal_text_and_metadata(self):
        q=document()["questions"][0]
        q.update(prompt="<script>not script</script>",page=4,source="Real source",focus="specific skill")
        work,_=validate(document([q]))
        saved=work["questions"][0]
        self.assertEqual(saved["prompt"],q["prompt"])
        self.assertEqual(saved["source"],q["source"])
        self.assertEqual(saved["page"],4)
        self.assertEqual(saved["review"]["focus"],q["focus"])

if __name__=="__main__":
    unittest.main()
