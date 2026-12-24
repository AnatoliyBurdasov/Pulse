"""Офлайн-проверки этапа 2. Запуск из папки Pulse командой python3 -B test_methodology.py."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from collections import Counter
import ai
import server
import methodology as m

SETTINGS = dict(
    model="qwen3:4b",
    level="A2–B1",
    age="13–17",
    language="Russian",
    explanationLanguage="English",
    difficulty="Mixed",
    formats=["choice"],
    count=10,
)


def example(prompt="There ___ two cats in the garden.", options=("is", "are", "have", "has"), key="are"):
    return dict(
        prompt=prompt,
        options=list(options),
        answer=key,
        type="choice",
        points=1,
        instruction="Выберите один правильный ответ.",
        explanation="Two cats requires the plural form.",
        studentTip="Two cats means more than one cat, so use there are instead of there is.",
        topic="There is / There are",
        source="There are two cats in the garden.",
        page=1,
    )


class Regressions(unittest.TestCase):
    def test_01_two_cats(self):
        q = example()
        self.assertEqual(m.there_form(q["prompt"]), "are")
        for ans in q["options"]:
            q["answer"] = ans
            hard, flags, _ = m.checks(q, SETTINGS)
            self.assertEqual(not (hard or flags), ans == "are")
        q = example()
        self.assertFalse(m.compare(q, dict(A="no", B="yes", C="no", D="no", clarity="sufficient")))
        self.assertTrue(m.compare(q, dict(A="yes", B="yes", C="no", D="no", clarity="sufficient")))

    def test_02_apple(self):
        self.assertEqual(
            m.fix_articles("There is a apple in the basket."), "There is an apple in the basket."
        )
        self.assertEqual(
            m.fix_articles("a university, a hour, an uniform, a useful idea"),
            "a university, an hour, a uniform, a useful idea",
        )
        q = example("There ___ a apple in the basket.", key="is")
        self.assertTrue(m.checks(q, SETTINGS)[2])
        self.assertIn("an apple", q["prompt"])
        q = example("There is ___ apple.", ("a", "an", "any"), "a")
        self.assertTrue(m.checks(q, SETTINGS)[1])

    def test_03_numbers(self):
        q = example("There are ___ books on the desk.", ("two", "three", "four", "five"), "two")
        self.assertTrue(m.checks(q, SETTINGS)[0])

    def test_04_place(self):
        q = example("There is a book ___ the table.", ("on", "under", "next to", "in"), "on")
        self.assertTrue(m.checks(q, SETTINGS)[0])

    def test_05_near_duplicate(self):
        a = example("There ___ a book on the desk.", key="is")
        b = example("There ___ a computer on the desk.", key="is")
        self.assertTrue(m.similar(a, b))
        self.assertFalse(m.similar(a, example()))
        a = example("She ___ a book every day.", ("reads", "read", "reading"), "reads")
        b = example("She ___ a magazine every day.", ("reads", "read", "reading"), "reads")
        a["topic"] = b["topic"] = "Present Simple"
        self.assertTrue(m.similar(a, b))

    def test_06_polarity(self):
        q = example()
        q["explanation"] = "В отрицательных предложениях используется другая форма."
        self.assertTrue(m.wrong_polarity(q))
        q["explanation"] = "Use this form in negative sentences."
        self.assertTrue(m.wrong_polarity(q))
        q["prompt"] = "There ___ not two cats."
        self.assertFalse(m.wrong_polarity(q))

    def test_07_language(self):
        q = example("В саду ___ две кошки.")
        self.assertTrue(m.checks(q, SETTINGS)[0])
        self.assertFalse(m.checks(q, {**SETTINGS, "translation": True})[0])
        q["prompt"] = "There ___ две кошки."
        self.assertTrue(m.checks(q, SETTINGS)[0])
        q = example()
        q["options"][0] = "есть"
        self.assertTrue(m.checks(q, SETTINGS)[0])
        self.assertFalse(m.explanation_matches(q, {**SETTINGS, "explanationLanguage": "Russian"}))

    def test_08_unsupported_rule(self):
        q = example()
        q.update(
            type="tf",
            prompt="In affirmative sentences, we use 'some' for countable nouns.",
            answer="False",
            options=["True", "False"],
            explanation="Some is only for uncountable nouns.",
        )
        self.assertTrue(m.source_checks(q, "We have some coffee."))

    def test_09_article_repair(self):
        q = m.article_repair(
            SETTINGS,
            {"kind": "blank", "topic": "Articles a/an", "focus": "Consonant sounds"},
            [(3, "Articles a/an. An egg, a university.")],
            "Hard",
            [],
        )
        self.assertEqual((q["prompt"], q["answer"], q["page"]), ("___ university", "a", 3))
        self.assertIsNone(
            m.article_repair(
                SETTINGS, {"kind": "blank", "topic": "Other", "focus": ""}, [(3, "No evidence.")], "Hard", []
            )
        )

    def test_10_forms(self):
        source = "There is an apple. There are two cats. There is some coffee. There are no books. Is there any milk? There are three bottles of water. I have a book."
        self.assertEqual(len(m.features(source, "There is / There are")), 9)
        self.assertNotIn("Questions", m.features("There is a cat.", "There is / There are"))


class Pipeline(unittest.TestCase):
    def test_blind_request(self):
        q = example()
        q.update(
            source="PRIVATE_QUOTE",
            explanation="PRIVATE_RATIONALE",
            studentTip="PRIVATE_LEARNER_HINT",
            topic="PRIVATE_TOPIC",
            alternatives=["PRIVATE_ALTERNATIVE"],
        )
        body = m.blind_request(SETTINGS, True, q)
        self.assertNotIn("PRIVATE", json.dumps(body))
        fields = json.loads(body["messages"][1]["content"])
        self.assertEqual(set(fields), {"type", "prompt", "options", "instruction", "candidates"})
        self.assertEqual(fields["candidates"]["B"], "There are two cats in the garden.")
        self.assertEqual(len(fields["candidates"]), 4)

    def test_balance_and_keys(self):
        for kind in ("choice", "multi", "match"):
            prev = []
            for _ in range(27):
                q = example()
                q["type"] = kind
                if kind == "multi":
                    q.update(key=[2, 0])
                if kind == "match":
                    q.update(key=[3, 0, 1, 2], left=list("abcd"))
                before = m.solution(q)
                m.position(q, prev)
                after = m.solution(q)
                if kind == "multi":
                    self.assertEqual(set(after), set(before))
                else:
                    self.assertEqual(after, before)
                ans = q["answer"] if kind == "choice" else json.dumps(q["key"])
                self.assertEqual(server.auto_grade(q, ans), 1)
                prev.append(q)
            if kind != "match":
                slots = Counter(
                    i
                    for a in prev
                    for i in ([a["options"].index(a["answer"])] if kind == "choice" else a["key"])
                )
                self.assertEqual(len(slots), 4)
                self.assertLessEqual(max(slots.values()) - min(slots.values()), 1)

    def job(self, folder, job, kind, data):
        job.start(kind, data)
        job.worker.join(8)
        state = job.status()
        self.assertEqual(state["phase"], "done", state.get("message"))
        return state

    def test_every_fragment_and_priority(self):
        pages = [(i, f"Grammar unit {i}. Examples from page {i}.") for i in range(1, 27)]
        seen = []

        def model(ep, body, *args):
            self.assertEqual(ep, "chat")
            self.assertTrue(body["messages"][0]["content"].startswith("MAP"))
            data = json.loads(body["messages"][1]["content"])
            seen.append(data["page"])
            row = dict(
                name="Unit " + str(data["page"]), evidence=data["fragment"], **{k: [] for k in m.MAP_FIELDS}
            )
            return {"message": {"content": json.dumps(dict(topics=[row]))}}

        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(ai, "confirm_model", return_value=True),
            patch.object(ai, "request", side_effect=model),
        ):
            job = ai.Manager(Path(folder), lambda pdf: dict(chunks=pages, warnings=[]), server.question)
            st = self.job(folder, job, "analyze", {**SETTINGS, "pdf": "synthetic"})
            self.assertEqual(seen, list(range(1, 27)))
            self.assertEqual(st["analyzed"], 26)
            plan = m.schedule(job.material["index"], 10, ["choice"], ["26", "21"])
            self.assertEqual(len(plan), 10)
            self.assertEqual(plan[0]["block"], 25)
            self.assertEqual(plan[1]["block"], 20)
            self.assertRaises(ai.Failure, job.start, "generate", {**SETTINGS, "mapId": "stale"})

    def test_disagreement_and_privacy(self):
        stages = []

        def model(ep, body, *args):
            stage = body["messages"][0]["content"].split(".")[0]
            stages.append(stage)
            if stage == "MAP":
                row = dict(
                    name="There is / There are", evidence=example()["source"], **{k: [] for k in m.MAP_FIELDS}
                )
                data = dict(topics=[row])
            elif stage == "SOLVE":
                payload = json.loads(body["messages"][1]["content"])
                data = {chr(65 + i): "yes" if v == "is" else "no" for i, v in enumerate(payload["options"])}
                data["clarity"] = "sufficient"
            elif stage == "AUDIT":
                data = dict(**dict.fromkeys(m.CRITERIA, True), difficulty="Easy")
            else:
                q = example()
                data = dict(questions=[dict(**q, quote=q["source"], correct=[q["answer"]])])
            return dict(message=dict(content=json.dumps(data)))

        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(ai, "confirm_model", return_value=True),
            patch.object(ai, "request", side_effect=model),
        ):
            job = ai.Manager(Path(folder), None, server.question)
            st = self.job(folder, job, "generate", {**SETTINGS, "count": 1, "text": example()["source"], "notes": "Use the generative path."})
            self.assertEqual(stages[0], "MAP")
            self.assertEqual([s for s in stages if s in ["SOLVE", "AUDIT"]], ["SOLVE", "AUDIT"] * 2)
            self.assertEqual(st["report"]["manual"], 1)
            self.assertEqual(st["report"]["passed"], 0)
            self.assertFalse(st["report"]["covered"])
            w = server.work_spec(dict(title="English", status="draft", questions=st["questions"]))
            self.assertRaises(server.Problem, server.work_spec, {**w, "status": "active"})
            w["questions"][0]["review"]["state"] = "reviewed"
            w = server.work_spec({**w, "status": "active"})
            w["demo"] = False
            for submitted in [None, 1]:
                stu = server.new_student("test", 1)
                stu["submittedAt"] = submitted
                public = server.student_view(w, stu)["work"]["questions"][0]
                self.assertFalse({"review", "explanation", "source", "topic"} & set(public))
                if not submitted:
                    self.assertNotIn("answer", public)


if __name__ == "__main__":
    unittest.main(verbosity=2)
