import json
import unittest
from pathlib import Path
import server
import adaptive
import cabinet

SAMPLE = Path(__file__).parent / "public" / "Pulse_Example_Advanced_Test.json"
def spec():
    return server.import_test(SAMPLE.read_text(), True)[0]

class AdvancedFormatTests(unittest.TestCase):
    def test_import_and_order_canonical_and_duplicate_tokens(self):
        w=spec()
        self.assertEqual([q["type"] for q in w["questions"]],["order","match","gaps","correction"])
        q=w["questions"][0]
        self.assertEqual(q,server.question(q,1))
        self.assertNotEqual(q["key"],list(range(len(q["key"]))))
        self.assertEqual(server.auto_grade(q,json.dumps(q["key"])),1)
        self.assertIsNone(server.auto_grade(q,json.dumps(q["key"][:2])))
        self.assertEqual(server.auto_grade(q,json.dumps(q["key"][::-1])),0)
        repeated=server.question({"type":"order","prompt":"Repeated words","options":["the","cat","is","on","the","mat."],"key":[0,1,2,3,4,5]},1)
        alt=repeated["key"][:];alt[0],alt[4]=alt[4],alt[0]
        self.assertEqual(server.auto_grade(repeated,json.dumps(alt)),1)
    def test_gaps_and_correction(self):
        _,m,g,c=spec()["questions"]
        self.assertEqual(server.auto_grade(g,'["is","are","any"]'),3)
        self.assertEqual(server.auto_grade(g,'["IS","is","any"]'),2)
        self.assertIsNone(server.auto_grade(g,'["is","","any"]'))
        self.assertFalse(server.answer_complete(g,'["is","","any"]'))
        self.assertEqual(server.auto_grade(c,"She does not have any money."),2)
        self.assertEqual(server.auto_grade(c,"She does not has any money."),0)
        self.assertEqual(server.auto_grade(c,"she doesn't have any money."),2)
        self.assertEqual(server.auto_grade(c,"She doesn’t have any money."),2)
        self.assertEqual(server.auto_grade(c,"She doesn't have any money"),0)
        for answer in ['["is","are"]','["is",42,"any"]','["is","are","\\u0000"]','[""," ",""]']:
            with self.subTest(answer=answer),self.assertRaises(server.Problem):server.auto_grade(g,answer)
    def test_match_partial_opt_in(self):
        m=spec()["questions"][1]
        self.assertEqual(server.auto_grade(m,"[3,2,0,1]"),2)
        self.assertEqual(server.auto_grade({**m,"partialCredit":False},"[3,2,0,1]"),0)
        self.assertIsNone(server.auto_grade(m,"[2,null,0,1]"))
        self.assertFalse(server.answer_complete(m,"[2,null,0,1]"))
    def test_malformed_definitions_and_answers(self):
        o,m,g,c=spec()["questions"]
        for q in [dict(o,key=[0]*len(o["key"])),dict(o,key=[True,1,2,3,4]),dict(o,options=["x"]*len(o["options"])),
                  dict(m,partialCredit="yes"),dict(g,gaps=[["x"]]),dict(g,gaps=[["x","X"],["are"],["any"]]),
                  dict(c,alternatives=[c["answer"].upper()])]:
            with self.subTest(q=q["type"]), self.assertRaises(server.Problem):server.question(q,1)
        for answer in ["[0,0]","[true]","[null]","[999]"]:
            with self.subTest(answer=answer), self.assertRaises(server.Problem):server.auto_grade(o,answer)
    def test_visibility_and_export(self):
        w={**spec(),"demo":False,"status":"active"};s=server.new_student("Test learner",4)
        a=server.student_view(w,s)
        for q in a["work"]["questions"]:
            self.assertFalse(set(q)&{"answer","alternatives","key","gaps","partialCredit","grading","explanation"})
        o,m,g,c=w["questions"]
        s["submittedAt"]=server.now()
        self.assertEqual(server.student_view(w,s)["work"]["questions"][2]["gaps"],g["gaps"])
        self.assertEqual(adaptive.actual_solution(o,lambda s:s),[o["options"][i] for i in o["key"]])
        self.assertEqual(adaptive.actual_solution(g,lambda s:s),g["gaps"])
        self.assertEqual(adaptive.values(g,'["is","is","any"]',lambda s:s),["is","is","any"])
        self.assertEqual(cabinet.answered_count(w["questions"],[json.dumps(o["key"][:1]),"[2,3,0,1]",'["is","","any"]',c["answer"]]),2)

if __name__=="__main__":unittest.main()
