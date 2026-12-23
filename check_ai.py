"""Measure real local generation. No downloads, publication or changes to classroom data."""

import base64
import sys
import tempfile
import time
from pathlib import Path
import ai
from server import Problem, run_generator, question, auto_grade, student_view, new_student

LESSONS = [
    (
        "There is / There are",
        "choice",
        "Use there is with one object and there are with plural nouns. There is a new desk by the door. There are two blue chairs and three books in the room.",
    ),
    (
        "Countable and Uncountable Nouns",
        "multi",
        "Countable nouns include apples, sandwiches and eggs. Milk, rice and water are uncountable. You can count two apples but not two milks in this activity.",
    ),
    (
        "Articles a/an",
        "blank",
        "Use a before a consonant sound and an before a vowel sound. An egg, an orange, an hour, a banana, a university. Choose by sound, not by spelling.",
    ),
    (
        "Some / Any / No",
        "tf",
        "Use some in affirmative sentences and any in most questions or negatives. We have some coffee. We do not have any tea. We have no tea. No already means not any.",
    ),
    (
        "Present Simple",
        "match",
        "In Present Simple, add -s or -es after he, she or it. A librarian lends books. Firefighters put out fires. A chef cooks meals. Teachers teach classes. Match the jobs with the actions.",
    ),
]


def run(model):
    print("Ollama •", model, flush=True)
    ai.confirm_model(model)
    pdf = base64.b64encode(Path(__file__).with_name("English-Sample.pdf").read_bytes()).decode()
    pages = run_generator({"pdf": pdf}, extract=True)["chunks"]
    ai.require(len(pages) == len(LESSONS), "Проверьте файл English-Sample.pdf рядом со скриптом.")
    success = 0
    start = time.monotonic()
    with tempfile.TemporaryDirectory() as folder:
        job = ai.Manager(Path(folder), None, question)
        for (topic, kind, _), (page, material) in zip(LESSONS, pages):
            material = " ".join(material.split())
            material = material.partition(topic)[2].strip() or material
            print("\n" + topic, flush=True)
            job.start(
                "generate",
                dict(
                    model=model,
                    count=1,
                    formats=[kind],
                    text=material,
                    level="A2–B1",
                    age="13–17",
                    language="Russian",
                    difficulty="Medium",
                    notes="Test "
                    + topic
                    + (". Match jobs to actions, using the examples." if kind == "match" else "."),
                ),
            )
            job.worker.join()
            result = job.status()
            print(result["message"], result["seconds"], "с", flush=True)
            if result["phase"] != "done":
                continue
            q = result["questions"][0]
            import json

            assert q["type"] == kind
            solution = json.dumps(q["key"]) if "key" in q else q["answer"]
            assert auto_grade(q, solution) == q["points"]
            w = {
                "title": "test",
                "subject": "",
                "group": "",
                "status": "active",
                "demo": False,
                "questions": [q],
                "showResults": True,
            }
            visible = student_view(w, new_student("test", 1))["work"]["questions"][0]
            assert not (set(visible) & {"key", "answer", "explanation", "alternatives", "source"})
            q["page"] = page
            print(json.dumps(q, ensure_ascii=False), flush=True)
            print("Проверка", q["review"]["state"], "•", result["report"]["timings"], flush=True)
            if q["review"]["state"] == "manual":
                print("Проверьте вручную.", *q["review"]["notes"], flush=True)
                continue
            success += 1
    print(
        f"\nПрошли автоматическую проверку {success}/5. Время на этом компьютере — {time.monotonic() - start:.1f} с."
    )
    print("Проверены структура, ключи и их скрытие. Смысл вопросов и объяснений проверьте сами.")
    return 0 if success == 5 else 1


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--status"]:
            status = ai.models()
            if not status["ready"]:
                sys.exit(status["error"])
            print(
                "Ollama подключена. Локальные модели:",
                ", ".join(m["name"] for m in status["local"]) or "нет. Откройте AI Test Generator.",
            )
            sys.exit(0)
        sys.exit(run(sys.argv[1] if len(sys.argv) > 1 else "qwen3:4b"))
    except (ai.Failure, Problem, OSError) as err:
        sys.exit(str(err))
