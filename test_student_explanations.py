"""Public explanations stay separate from teacher notes and obey result visibility."""
import copy
import json
import unittest

import ai
import knowledge
import server
import test_cabinet as fixtures


def question():
    return dict(type="choice", prompt="match → match___", options=["-s", "-es", "-ies"],
                answer="-es", points=1, explanation="PRIVATE: teacher-only notes",
                source="PRIVATE source", studentTip="После -ch добавляется -es: match → matches.")


class ExplanationValidation(unittest.TestCase):
    def test_import_preserves_public_explanation_separately(self):
        q=question()
        work,_=server.import_test(json.dumps(dict(format="pulse-test",version=1,title="Grammar",questions=[q])),True)
        self.assertEqual(work["questions"][0]["studentTip"],q["studentTip"])
        self.assertEqual(work["questions"][0]["explanation"],q["explanation"])
        for value in (123,True,None,"x"*1401,"bad\x00text"):
            with self.subTest(value=type(value)),self.assertRaises(server.Problem):
                server.question({**q,"studentTip":value},1)
        self.assertEqual(server.question({**q,"studentTip":""},1)["studentTip"],"")

    def test_import_requires_public_explanation_for_every_question(self):
        for missing in (True, False):
            for value in ("", " ", "\n\t", None, 123):
                q=question()
                if missing:q.pop("studentTip")
                else:q["studentTip"]=value
                q["explanation"]="Для ученика: legacy text is not an explicit new public explanation"
                data=dict(format="pulse-test",version=1,title="Grammar",questions=[question(),q])
                with self.subTest(missing=missing,value=value),self.assertRaisesRegex(server.Problem,"Вопрос 2"):
                    server.import_test(json.dumps(data),True)

    def test_ai_requires_and_preserves_learner_explanation(self):
        from test_methodology import SETTINGS, example
        q=example()
        item={**q,"quote":q["source"],"correct":[q["answer"]]}
        block=[(1,q["source"])]
        converted=ai.convert(item,block,"choice","Easy",server.question)
        self.assertEqual(converted["studentTip"],q["studentTip"])
        for value in (None,"", " "):
            broken={**item,"studentTip":value}
            with self.subTest(value=value),self.assertRaises(ai.Invalid):
                ai.convert(broken,block,"choice","Easy",server.question)
        payload=ai.make_request(SETTINGS,block,["choice"],["Easy"],[],[],False)
        schema=payload["format"]["properties"]["questions"]["items"]
        self.assertIn("studentTip",schema["required"])
        self.assertIn("simple learner-facing",payload["messages"][0]["content"])

    def test_private_notes_never_become_student_tips_automatically(self):
        q=question();q.pop("studentTip")
        public=server.released_question(q)
        self.assertNotIn("studentTip",public);self.assertNotIn("explanation",public)
        self.assertNotIn("source",public)

    def test_legacy_prefix_is_supported_and_explicit_field_has_priority(self):
        q=question();q.pop("studentTip")
        q["explanation"]="Для ученика: Public legacy hint\nPRIVATE second line"
        self.assertEqual(server.released_question(q)["studentTip"],"Public legacy hint")
        q["studentTip"]="Public updated hint\nSecond public line"
        self.assertEqual(server.released_question(q)["studentTip"],q["studentTip"])
        q["studentTip"]=""
        self.assertNotIn("studentTip",server.released_question(q))


class ExplanationHTTP(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    c=fixtures.CabinetHTTP.c
    remote=fixtures.CabinetHTTP.remote

    def setup_work(self,show=False):
        w=self.t("works","POST",dict(title="Grammar",status="active",showResults=show,questions=[question()]))
        path="join/"+w["code"]
        joined,headers=self.c(path+"/login","POST",dict(name="Explanation Student",pin="1234"))
        cookie=headers["Set-Cookie"].split(";")[0]
        return w,path,joined,cookie

    def test_rejected_import_creates_no_work(self):
        before=self.t("works")
        q=question();q.pop("studentTip")
        data=dict(text=json.dumps(dict(format="pulse-test",version=1,title="Rejected",questions=[q])),reviewed=True)
        for path in ("works/import-preview","works/import"):
            result=self.t(path,"POST",data,wanted=400)
            self.assertIn("studentTip",result["error"])
        self.assertEqual(self.t("works"),before)

    def test_reveal_only_after_submission_and_results_permission(self):
        w,path,joined,cookie=self.setup_work()
        self.assertNotIn("studentTip",joined["work"]["questions"][0])
        submitted,_=self.c(path,"PATCH",dict(answers=["-s"],submit=True),cookie)
        self.assertNotIn("studentTip",submitted["work"]["questions"][0])
        self.t("works/"+w["id"],"PATCH",dict(showResults=True))
        shown,_=self.c(path,cookie=cookie)
        self.assertEqual(shown["work"]["questions"][0]["studentTip"],question()["studentTip"])
        self.assertEqual(shown["student"]["grades"],[0])
        self.assertNotIn("PRIVATE",json.dumps(shown))

    def test_edit_after_submission_changes_only_public_note(self):
        w,path,joined,cookie=self.setup_work(True)
        self.c(path,"PATCH",dict(answers=["-s"],submit=True),cookie)
        before=self.t("works/"+w["id"])
        qs=copy.deepcopy(before["questions"]);qs[0]["studentTip"]="Обновлённое объяснение\nДля ученика."
        after=self.t("works/"+w["id"],"PATCH",dict(questions=qs))
        self.assertEqual(before["students"],after["students"])
        self.assertEqual(before["questions"][0]["explanation"],after["questions"][0]["explanation"])
        self.assertEqual(knowledge.fingerprint(before["questions"][0]),knowledge.fingerprint(after["questions"][0]))
        shown,_=self.c(path,cookie=cookie)
        self.assertEqual(shown["work"]["questions"][0]["studentTip"],qs[0]["studentTip"])
        qs[0]["studentTip"]=""
        self.t("works/"+w["id"],"PATCH",dict(questions=qs))
        shown,_=self.c(path,cookie=cookie)
        self.assertNotIn("studentTip",shown["work"]["questions"][0])

    def test_in_progress_pupil_does_not_receive_note_even_when_results_enabled(self):
        w,path,joined,cookie=self.setup_work(True)
        qs=copy.deepcopy(w["questions"]);qs[0]["studentTip"]="Published later"
        self.t("works/"+w["id"],"PATCH",dict(questions=qs))
        shown,_=self.c(path,cookie=cookie)
        self.assertNotIn("studentTip",shown["work"]["questions"][0]);self.assertNotIn("answer",shown["work"]["questions"][0])
        self.c("works/"+w["id"],"PATCH",dict(questions=qs),cookie,wanted=401)

    def test_public_note_exception_cannot_change_keys_or_private_fields(self):
        w,path,joined,cookie=self.setup_work(True)
        before=self.t("works/"+w["id"])
        for key,value in [("answer","-s"),("points",2),("prompt","Different question"),
                          ("explanation","Different private note"),("source","Different source")]:
            qs=copy.deepcopy(before["questions"]);qs[0].update(studentTip="Public hint",**{key:value})
            self.t("works/"+w["id"],"PATCH",dict(questions=qs),409)
        self.assertEqual(self.t("works/"+w["id"]),before)


if __name__=="__main__":
    unittest.main()
