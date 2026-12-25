"""With shuffling on, the teacher is told which number each pupil sees."""
import unittest
from unittest.mock import patch
import monitor


class NoRows:
    def execute(self, *args):
        return []


class OrderTests(unittest.TestCase):
    def test_teacher_order_matches_what_the_pupil_sees(self):
        questions = [dict(type="short", prompt=str(n), options=[]) for n in range(30)]
        students = [dict(id="a", answers=list(range(30)), grades=[None] * 30), dict(id="d", demo=True)]
        work = dict(id="w", questions=questions, students=students, control=dict(mode="watch", shuffle=True))
        with patch.object(monitor, "on", lambda w: True), patch.object(monitor,"shuffled",lambda db,w,s: True):
            got = monitor.teacher(NoRows(), work)["order"]
        details = {"questions": [dict(q) for q in questions]}
        seen = monitor.display(work, students[0], details)
        self.assertEqual(list(got), ["a"])
        self.assertEqual([int(q["prompt"]) for q in details["questions"]], got["a"])
        self.assertEqual(seen["answers"], got["a"])


if __name__ == "__main__":
    unittest.main()
