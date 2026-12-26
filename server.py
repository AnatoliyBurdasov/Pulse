"""Локальный сервер «English with Antony». Python 3.10+, дополнительный режим Quick Tunnel."""

import argparse
import ai
import base64
import binascii
import collections
import contextlib
import datetime as dt
import hashlib
import gzip
import hmac
import ipaddress
import json
import mimetypes
import os
from pathlib import Path
import random
import chat
import remediation
import knowledge
import adaptive
import smart
import profiles
import cabinet
import avatars
import journal
import homework
import audio
import work_trash
import audio_scripts
import progress_reports
import re
import secrets
import signal
import socket
from tunnel import Lesson, PROVIDERS, find_agent, NOT_FOUND
from usage_meter import UsageMeter
import sqlite3
import subprocess
import sys
import threading
import time
import traceback
import unicodedata
from http import HTTPStatus
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit, quote


LESSON = None
ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
COOKIE_TTL = 30 * 86400
PDF_BYTES = 15 * 1024 * 1024
IMPORT_BYTES = 2 * 1024 * 1024
MAX_BODY = 4 * 1024 * 1024
MAX_GENERATE = 4 * ((PDF_BYTES + 2) // 3) + 65536
GENERATING = threading.BoundedSemaphore(2)
RATE_LOCK = threading.Lock()
ATTEMPTS = {}
import monitor
WORK_KEYS = {"control", "title", "group", "subject", "color", "questions", "showResults", "status", "kind", "audioScripts"}
COLORS = {"blue", "green", "orange", "purple", "pink", "teal"}


def now(seconds_ago=0):
    moment = dt.datetime.now(dt.timezone.utc) - dt.timedelta(seconds=seconds_ago)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def new_id():
    return secrets.token_hex(12)


def digest(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode(), 310000)
    return salt + ":" + key.hex()


def verify(password, hashed):
    return bool(hashed) and hmac.compare_digest(password_hash(password, hashed.split(":")[0]), hashed)


class Problem(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def require(condition, message="Проверьте данные запроса.", status=400):
    if not condition:
        raise Problem(message, status)


def check_attempts(key, limit, seconds=300):
    """A per-IP / per-name limit. Repeated heartbeats never count as login attempts."""
    with RATE_LOCK:
        stamp = time.monotonic()
        if len(ATTEMPTS) > 1024:
            for old in list(ATTEMPTS):
                if not ATTEMPTS[old] or ATTEMPTS[old][-1] < stamp - 300:
                    del ATTEMPTS[old]
        queue = ATTEMPTS.setdefault(key, collections.deque())
        while queue and queue[0] <= stamp - seconds:
            queue.popleft()
        require(len(queue) < limit, "Слишком много попыток. Попробуйте через несколько минут.", 429)
        queue.append(stamp)


def text(value, limit, label, *, required=True, multiline=False):
    require(isinstance(value, str), f"Проверьте поле «{label}».")
    result = value.strip() if multiline else " ".join(value.split())
    require(result or not required, f"Заполните поле «{label}».")
    require(len(result) <= limit, f"Поле «{label}» не должно быть длиннее {limit} символов.")
    require("\x00" not in result, f"Недопустимый символ в поле «{label}».")
    return result


def question(value, number):
    prefix = f"Вопрос {number}. "
    require(isinstance(value, dict), prefix + "Проверьте формат.")
    kind = value.get("type")
    require(
        kind in ("choice", "short", "open", "multi", "tf", "blank", "match", "order", "gaps", "correction"), prefix + "Выберите тип вопроса."
    )
    prompt = text(value.get("prompt"), 4000, f"Вопрос {number}", multiline=True)
    points = value.get("points", 1)
    require(type(points) is int and 1 <= points <= 100, prefix + "Укажите от 1 до 100 баллов.")
    page = value.get("page", 0)
    require(type(page) is int and 0 <= page <= 100000, prefix + "Неверная страница.")

    def strings(key, lo, hi):
        raw = value.get(key, [])
        require(
            isinstance(raw, list) and lo <= len(raw) <= hi,
            prefix + f"Проверьте список {key} (от {lo} до {hi} элементов).",
        )
        items = [text(x, 500, "Вариант ответа", multiline=True) for x in raw]
        require(len(set(map(normalize, items))) == len(items), prefix + "Варианты не должны повторяться.")
        return items

    options = strings("options", 2, 8) if kind in ("choice", "multi", "match", "tf") else []
    answer = text(
        value.get("answer", ""),
        2000 if kind == "open" else 500,
        f"Ответ к вопросу {number}",
        required=kind in ("choice", "tf", "short", "blank", "correction"),
        multiline=True,
    )
    if kind in ("choice", "tf"):
        require(answer in options, prefix + "Отметьте правильный вариант.")
    if kind == "tf":
        require(options == ["True", "False"], prefix + "Ожидаются True и False.")
    q = dict(type=kind, prompt=prompt, options=options, answer=answer, points=points, page=page)
    if kind in ("multi", "match"):
        key = value.get("key")
        require(
            isinstance(key, list)
            and all(type(i) is int and 0 <= i < len(options) for i in key)
            and len(set(key)) == len(key),
            prefix + "Проверьте правильные ответы.",
        )
        if kind == "match":
            q["left"] = strings("left", len(options), len(options))
            require(len(key) == len(options), prefix + "Каждому элементу нужна пара.")
        else:
            require(
                2 <= len(key) < len(options),
                prefix + "Нужны два верных варианта или больше и хотя бы один неверный.",
            )
        q["key"] = key
    if kind == "order":
        raw = value.get("options")
        key = value.get("key")
        require(isinstance(raw,list) and 2 <= len(raw) <= 16, prefix + "Добавьте 2–16 слов или фрагментов.")
        raw = [text(x,100,"Слово или фрагмент",multiline=True) for x in raw]
        require(len(set(raw)) > 1, prefix + "Нужны разные слова или фрагменты.")
        require(isinstance(key,list) and len(key)==len(raw) and all(type(i) is int for i in key)
                and set(key)==set(range(len(raw))), prefix + "Ключ должен использовать каждый фрагмент ровно один раз.")
        # Canonical scramble depends only on prompt and intended sequence, not on current option order.
        # Validation and import can run repeatedly without changing the stored answer IDs.
        ordered = [raw[i] for i in key]
        permutation = list(range(len(raw)))
        seed = int.from_bytes(hashlib.sha256(encode([prompt, ordered]).encode("utf-8")).digest(),"big")
        random.Random(seed).shuffle(permutation)
        if [ordered[i] for i in permutation] == ordered:
            i = next(i for i,x in enumerate(ordered) if x != ordered[0])
            permutation[0],permutation[i] = permutation[i],permutation[0]
        q["options"] = [ordered[i] for i in permutation]
        q["key"] = [permutation.index(i) for i in range(len(raw))]
    if kind == "gaps":
        n = len(re.findall(r"_{2,}", prompt))
        require(2 <= n <= 8, prefix + "Обозначьте 2–8 пропусков символами ___.")
        raw = value.get("gaps")
        require(isinstance(raw,list) and len(raw)==n, prefix + "Укажите ключ для каждого пропуска.")
        gaps=[]
        for i,variants in enumerate(raw,1):
            require(isinstance(variants,list) and 1<=len(variants)<=6, prefix + f"Пропуск {i}: от 1 до 6 допустимых вариантов.")
            accepted=[text(x,200,f"Ответ {i}",multiline=True) for x in variants]
            require(len(set(map(advanced_normalize,accepted)))==len(accepted),prefix + f"Пропуск {i}: ответы не должны повторяться.")
            gaps.append(accepted)
        q["gaps"]=gaps
    if kind == "match" and "partialCredit" in value:
        require(type(value["partialCredit"]) is bool,prefix + "Проверьте частичное оценивание.")
        q["partialCredit"]=value["partialCredit"]
        # New-format matching records with an explicit grading rule cannot disclose
        # all pairs in the same order in which they were entered.
        if q["key"] == list(range(len(q["options"]))):
            n=len(q["options"])
            q["options"]=[q["options"][-1],*q["options"][:-1]]
            q["key"]=[(i+1)%n for i in q["key"]]

    if kind == "blank":
        require(len(re.findall(r"_{2,}", prompt)) == 1, prefix + "Обозначьте один пропуск символами ___.")
        q["alternatives"] = strings("alternatives", 0, 12)
    if kind in ("short","correction") and "alternatives" in value:
        q["alternatives"] = strings("alternatives", 0, 12)
    if kind in ("short","correction"):
        compare = advanced_normalize if kind=="correction" else normalize
        require(compare(q["answer"]) not in set(map(compare, q.get("alternatives", []))) and len(set(map(compare,q.get("alternatives",[])))) == len(q.get("alternatives",[])),
                prefix + "Основной ответ не нужно повторять в alternatives.")
    if "grading" in value:
        try:
            q["grading"] = smart.config(value["grading"], kind)
        except knowledge.KnowledgeError as exc:
            raise Problem(str(exc),exc.status) from None
    for k, limit in (
        ("instruction", 500),
        ("explanation", 1400),
        ("topic", 240),
        ("difficulty", 20),
        ("source", 600),
    ):
        if value.get(k):
            q[k] = text(value[k], limit, k, multiline=True)
    if "studentTip" in value:
        q["studentTip"] = text(value["studentTip"], 1400, "Объяснение для ученика", required=False, multiline=True)
    if "evidence" in value:
        try: q["evidence"] = audio_scripts.validate_evidence(value["evidence"])
        except audio_scripts.ScriptError as exc: raise Problem(prefix + str(exc)) from None
    review = value.get("review")
    if review is not None:
        require(
            isinstance(review, dict) and review.get("state") in ("passed", "manual", "corrected", "reviewed"),
            prefix + "Проверьте статус задания.",
        )
        notes = review.get("notes", [])
        require(isinstance(notes, list) and len(notes) <= 14, prefix + "Проверьте замечания.")
        q["review"] = dict(
            state=review["state"],
            notes=[text(note, 400, "Комментарий проверки") for note in notes],
            focus=text(review.get("focus", ""), 250, "Цель задания", required=False),
        )
    return q


# Teacher-only label used to group the list of works. An empty value means "no type".
WORK_KINDS = ("test", "homework", "class", "training")


def work_kind(value):
    kind = value.get("kind", "")
    require(kind == "" or kind in WORK_KINDS, "Выберите тип работы.")
    return {"kind": kind} if kind else {}


def script_fields(value, imported=False):
    result = {}
    if "audioScripts" in value:
        try:
            result["audioScripts"] = audio_scripts.validate(value["audioScripts"], imported=imported)
        except audio_scripts.ScriptError as exc:
            raise Problem(str(exc)) from None
    if "audioScriptsOpen" in value:
        require(type(value["audioScriptsOpen"]) is bool, "Неверная настройка доступа к скриптам.")
        result["audioScriptsOpen"] = value["audioScriptsOpen"]
    return result


def work_spec(value):
    if "control" in value:monitor.settings(value["control"])
    status = value.get("status", "draft")
    require(status in ("draft", "active", "closed"), "Неизвестный статус работы.")
    color = value.get("color", "blue")
    require(type(color) is str and color in COLORS, "Выберите обложку работы.")
    show = value.get("showResults", True)
    require(isinstance(show, bool), "Проверьте настройки результатов.")
    raw = value.get("questions", [])
    require(isinstance(raw, list) and len(raw) <= 100, "Можно добавить до 100 вопросов.")
    require(status == "draft" or raw, "Для публикации нужен хотя бы один вопрос.")
    questions = [question(q, i) for i, q in enumerate(raw, 1)]
    if status == "active":
        for i, q in enumerate(questions, 1):
            require(
                q.get("review", {}).get("state") != "manual",
                f"Вопрос {i} требует проверки преподавателем. Откройте редактор.",
            )
    return dict(
        title=text(value.get("title"), 160, "Название"),
        color=color,
        group=text(value.get("group", ""), 60, "Класс", required=False),
        subject=text(value.get("subject", ""), 80, "Предмет", required=False),
        status=status,
        showResults=show if status!="active" or not monitor.on(value) else False,
        **({"control":monitor.settings(value["control"])} if "control" in value else {}),
        questions=questions,
        **work_kind(value),
        **script_fields(value),
    )


def import_test(raw, reviewed=False):
    """Parse a prepared Pulse Test v1 document. Never trust imported review/status/IDs."""
    require(type(raw) is str, "Загрузите JSON-файл или вставьте его текст.")
    require(type(reviewed) is bool, "Неверное подтверждение проверки.")
    require(len(raw.encode("utf-8")) <= IMPORT_BYTES, "Размер JSON ограничен 2 МБ.", 413)

    def unique(pairs):
        obj = {}
        for k, v in pairs:
            require(k not in obj, f"JSON содержит повторяющееся поле: {k[:100]}.")
            obj[k] = v
        return obj

    def invalid_constant(_):
        raise ValueError("non-finite JSON")

    try:
        data = json.loads(raw.lstrip("\ufeff"), object_pairs_hook=unique, parse_constant=invalid_constant)
        encode(data).encode("utf-8")
    except (ValueError, UnicodeError, RecursionError):
        raise Problem("Неверный JSON. Нужен файл Pulse Test v1, без Markdown и текста вокруг JSON.") from None
    require(isinstance(data, dict), "В корне JSON должен быть объект.")
    require(data.get("format") == "pulse-test" and type(data.get("version")) is int
            and data["version"] == 1, "Нужен формат pulse-test, version: 1.")
    extra = set(data) - {"format", "version", "title", "subject", "group", "color", "showResults", "questions", "audioScripts"}
    require(not extra, "Неизвестные поля теста: " + ", ".join(sorted(extra))[:300])
    questions = data.get("questions")
    require(isinstance(questions, list) and 1 <= len(questions) <= 100, "В тесте должно быть от 1 до 100 вопросов.")
    clean = []
    warnings = []
    seen = set()
    common = {"type", "prompt", "points", "page", "instruction", "topic", "difficulty", "explanation", "studentTip", "source", "focus", "evidence"}
    fields = {
        "choice": {"options", "answer"}, "tf": {"options", "answer"},
        "short": {"answer", "alternatives", "grading"}, "open": {"answer", "grading"}, "blank": {"answer", "alternatives", "grading"},
        "multi": {"options", "key"}, "match": {"options", "left", "key","partialCredit"},
        "order":{"options","key"}, "gaps":{"gaps"}, "correction":{"answer","alternatives"},
    }
    for i, item in enumerate(questions, 1):
        prefix = f"Вопрос {i}. "
        require(isinstance(item, dict), prefix + "Ожидается объект.")
        kind = item.get("type")
        require(type(kind) is str and kind in fields, prefix + "Неизвестный тип задания.")
        extra = set(item) - common - fields[kind]
        require(not extra, prefix + "Неизвестные или лишние поля: " + ", ".join(sorted(extra))[:200])
        for k in ("instruction", "topic", "difficulty", "explanation", "studentTip", "source", "focus"):
            if k in item:
                require(type(item[k]) is str, prefix + f"Поле {k} должно быть текстом.")
        require(item.get("difficulty", "Easy") in ("Easy", "Medium", "Hard"),
                prefix + "Сложность: Easy, Medium или Hard.")
        q = question(item, i)
        if kind == "blank":
            require(normalize(q["answer"]) not in set(map(normalize, q["alternatives"])),
                    prefix + "Основной ответ не нужно повторять в alternatives.")
        focus = text(item.get("focus", ""), 250, "Цель задания", required=False)
        q["review"] = {
            "state": "reviewed" if reviewed else "manual",
            "focus": focus,
            "notes": ["Импорт готового теста. Проверка структуры пройдена; ключ и смысл подтверждает преподаватель."],
        }
        fingerprint = normalize(q["prompt"])
        if fingerprint in seen:
            warnings.append(f"Вопрос {i}: текст повторяет один из предыдущих вопросов.")
        seen.add(fingerprint)
        if not q.get("explanation") and kind != "open":
            warnings.append(f"Вопрос {i}: нет объяснения для преподавателя.")
        clean.append(q)
    # work_spec also enforces the limits applied to manually edited questions.
    spec = work_spec({
        "title": data.get("title"), "subject": data.get("subject", ""),
        "group": data.get("group", ""), "color": data.get("color", "pink"),
        "showResults": data.get("showResults", False), "questions": clean,
        "status": "draft",
        **script_fields(data, imported=True),
    })
    return spec, warnings + audio_scripts.evidence_warnings(spec)


def normalize(value):
    result = " ".join(value.casefold().replace("ё", "е").replace("−", "-").split())
    if re.fullmatch(r"[+-] \d+(?:[.,]\d+)?", result):
        result = result.replace(" ", "")
    if re.fullmatch(r"[+-]?\d+[.,]\d+", result):
        result = result.replace(",", ".")
    return result


def advanced_normalize(value):
    # Common mobile keyboard apostrophes are typographically equivalent.
    return normalize(value.replace("’","'").replace("‘","'"))


def indices(q, answer):
    try:
        data = json.loads(answer)
    except (ValueError, RecursionError):
        raise Problem("Проверьте формат ответа.") from None
    require(isinstance(data, list) and 1 <= len(data) <= len(q["options"]), "Проверьте ответ.")
    filled = [x for x in data if x is not None]
    require(
        filled
        and all(type(i) is int and 0 <= i < len(q["options"]) for i in filled)
        and len(set(filled)) == len(filled),
        "Проверьте номера вариантов.",
    )
    require(
        (q["type"] == "match" and len(data) == len(q["options"]))
        or (q["type"] in ("multi","order") and len(filled) == len(data)),
        "Проверьте количество ответов.",
    )
    return data


def gap_answers(q,answer):
    try:
        data=json.loads(answer)
    except (ValueError,RecursionError):
        raise Problem("Проверьте формат пропусков.") from None
    require(isinstance(data,list) and len(data)==len(q["gaps"]) and
            all(isinstance(x,str) and len(x)<=200 and "\x00" not in x for x in data) and
            any(x.strip() for x in data),"Проверьте ответы на пропуски.")
    return data


def answer_complete(q, answer):
    if not answer.strip():return False
    if q["type"] in ("order","match"):
        data=indices(q,answer)
        return len(data)==len(q["options"]) and None not in data
    if q["type"]=="gaps":
        return all(x.strip() for x in gap_answers(q,answer))
    return True


def auto_grade(q, answer):
    if not answer.strip() or q["type"] == "open":
        return None
    if q["type"]=="order":
        idx=indices(q,answer)
        if len(idx)!=len(q["options"]):return None
        return q["points"] if [q["options"][i] for i in idx]==[q["options"][i] for i in q["key"]] else 0
    if q["type"]=="gaps":
        parts=gap_answers(q,answer)
        if not all(x.strip() for x in parts):return None
        n=sum(advanced_normalize(x) in {advanced_normalize(a) for a in variants} for x,variants in zip(parts,q["gaps"]))
        return round(q["points"]*n/len(parts),2)
    if q["type"]=="correction":
        return q["points"] if advanced_normalize(answer) in {advanced_normalize(a) for a in [q["answer"],*q.get("alternatives",[])]} else 0
    if q["type"] in ("short", "blank"):
        return smart.grade(q, answer, normalize)
    elif q["type"] in ("match", "multi"):
        idx = indices(q, answer)
        if None in idx:
            return None
        if q["type"]=="match" and q.get("partialCredit"):
            return round(q["points"]*sum(a==b for a,b in zip(idx,q["key"]))/len(idx),2)
        matches = idx == q["key"] if q["type"] == "match" else set(idx) == set(q["key"])
    else:
        matches = q["answer"] == answer
    return q["points"] if matches else 0


def new_student(name, count):
    stamp = now()
    return dict(
        id=new_id(),
        name=name,
        answers=[""] * count,
        grades=[None] * count,
        revisionNumber=0,
        feedback="",
        startedAt=stamp,
        lastSeen=stamp,
        submittedAt=None,
        demo=False,
    )


def run_generator(request, extract=False):
    mode = request.get("mode", "mixed")
    count = request.get("count", 10)
    require(mode in ("mixed", "choice", "short", "open"), "Выберите тип вопросов.")
    require(type(count) is int and 1 <= count <= 30, "Укажите от 1 до 30 вопросов.")
    require(("pdf" in request) != ("text" in request), "Выберите PDF или вставьте текст.")
    if "pdf" in request:
        try:
            content = base64.b64decode(request["pdf"], validate=True)
        except (ValueError, TypeError, binascii.Error):
            raise Problem("Не удалось прочитать PDF. Выберите файл ещё раз.") from None
        require(0 < len(content) <= PDF_BYTES, "Выберите непустой PDF до 15 МБ.", 413)
        require(b"%PDF-" in content[:1024], "Выберите файл PDF.")
        source = "extract" if extract else "pdf"
    else:
        content = text(request["text"], 300000, "Текст", multiline=True).encode()
        source = "text"
    require(
        GENERATING.acquire(blocking=False), "Обрабатывается другой материал. Попробуйте немного позже.", 429
    )
    try:
        try:
            proc = subprocess.run(
                [sys.executable, str(ROOT / "server.py"), "--generate", source, str(count), mode],
                input=content,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=30,
                cwd=ROOT,
            )
        except subprocess.TimeoutExpired:
            raise Problem("Обработка заняла больше 30 секунд. Выберите фрагмент материала.", 422) from None
        require(proc.returncode == 0, "Не удалось обработать материал. Попробуйте файл поменьше.", 422)
        result = json.loads(proc.stdout)
        if result.get("error"):
            raise Problem(result["error"], 422)
        return result
    finally:
        GENERATING.release()


def generator_worker(source, count, mode):
    # A damaged or very complex PDF must not stop the web server.
    if sys.platform.startswith("linux"):
        import resource

        ram = 512 * 1024 * 1024
        resource.setrlimit(resource.RLIMIT_AS, (ram, ram))
        resource.setrlimit(resource.RLIMIT_CPU, (25, 26))
    sys.path.insert(0, str(ROOT / "vendor"))
    import generator

    content = sys.stdin.buffer.read()
    try:
        result = (
            generator.extract_pdf(content)
            if source == "extract"
            else generator.generate_pdf(content, int(count), mode)
            if source == "pdf"
            else generator.generate_text(content.decode("utf-8"), int(count), mode)
        )
    except ValueError as exc:
        result = {"error": str(exc)}
    except (MemoryError, RecursionError):
        result = {"error": "Слишком сложный материал. Выберите фрагмент поменьше."}
    sys.stdout.buffer.write(encode(result).encode("utf-8"))


@contextlib.contextmanager
def database(write=False):
    conn = sqlite3.connect(DB, timeout=15, isolation_level=None)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield conn
        conn.commit()
    finally:
        conn.close()


def setting(db, key):
    row = db.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def set_setting(db, key, value):
    db.execute("INSERT OR REPLACE INTO settings VALUES (?,?)", (key, value))


def password_note(message):
    note = DATA / "teacher.txt"
    with note.open("w", encoding="utf-8") as stream:
        if os.name != "nt":
            note.chmod(0o600)
        stream.write(message + "\n")


def reset_password(db):
    password = secrets.token_urlsafe(14)
    set_setting(db, "password", password_hash(password))
    db.execute("DELETE FROM sessions WHERE student IS NULL")
    password_note(password)


def create_work(db, spec, *, demo=False, created=None, wid=None):
    wid = wid or new_id()
    created = created or now()
    spec = {**spec}
    if spec.get("audioScripts") or "audioScriptsOpen" in spec:
        spec["audioScriptsOpen"] = False  # Every new work, including a copy, starts private.
    db.execute(
        "INSERT INTO works VALUES (?,?,?,?,?,?)",
        (wid, secrets.token_urlsafe(10), created, created, demo, encode(spec)),
    )
    return wid


def from_work(row):
    require(row is not None, "Работа не найдена. Проверьте ссылку.", 404)
    return dict(
        id=row["id"],
        code=row["code"],
        demo=bool(row["demo"]),
        createdAt=row["created"],
        updatedAt=row["updated"],
        **json.loads(row["spec"]),
    )


def work_by_id(db, wid):
    work = from_work(db.execute("SELECT * FROM works WHERE id=?", (wid,)).fetchone())
    deleted = db.execute("SELECT deleted_at FROM work_trash WHERE work_id=?", (wid,)).fetchone()
    if deleted:
        work["trashedAt"] = deleted[0]
    work["students"] = [
        json.loads(row[0])
        for row in db.execute("SELECT state FROM students WHERE work=? ORDER BY rowid", (wid,))
    ]
    work["controlRevision"] = monitor.revision(db,work)
    return work



def teacher_participation(db):
    """Read-only card summaries. Attached only to the authenticated teacher work list."""
    result = {}
    people = {}
    def stamp(value):
        if not isinstance(value, str):
            return None
        try:
            parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed.timestamp() if parsed.tzinfo else None
        except (ValueError, OverflowError, OSError):
            return None
    rows = db.execute("""SELECT s.work,s.id,s.state,COALESCE(p.profile_id,k.profile_id) AS profile
        FROM students s LEFT JOIN profile_attempts p ON p.attempt_id=s.id
        LEFT JOIN knowledge_links k ON k.attempt_id=s.id ORDER BY s.rowid""").fetchall()
    archives = collections.defaultdict(list)
    for row in db.execute("SELECT student_id,state FROM homework_attempts ORDER BY attempt_no"):
        archives[row[0]].append(json.loads(row[1]))
    for row in rows:
        wid, sid = row["work"], row["id"]
        summary = result.setdefault(wid, {"dates": [], "participants": []})
        by_person = people.setdefault(wid, {})
        identity = ("profile", row["profile"]) if row["profile"] else ("student", sid)
        if row["profile"]:
            # Lets the teacher's «Ученики» page join one person's attempts from different works.
            summary.setdefault("profiles", {})[sid] = row["profile"]
        # Current state follows archives so it wins ties, including a reopened attempt.
        for attempt in [*archives[sid], json.loads(row["state"])]:
            started = attempt.get("startedAt")
            moment = stamp(started)
            if moment is not None:
                summary["dates"].append(started)
            previous = by_person.get(identity)
            if previous is None or (moment if moment is not None else float("-inf")) >= previous[0]:
                by_person[identity] = (moment if moment is not None else float("-inf"), {
                    "id": sid, "name": attempt.get("name") or "Без имени",
                    "startedAt": started if moment is not None else None,
                    "submitted": bool(attempt.get("submittedAt")),
                })
    for wid, summary in result.items():
        summary["dates"] = list(dict.fromkeys(summary["dates"]))
        summary["participants"] = [value[1] for value in people[wid].values()]
    return result


def remediation_request(db, work, data, create):
    """Teacher-only preview / creation. Recompute within the transaction before saving."""
    allowed = {"studentId", "count", "topics", "mode"} | ({"nonce", "token"} if create else set())
    require(set(data) <= allowed, "Неверные параметры работы над ошибками.")
    sid = data.get("studentId")
    require(isinstance(sid, str), "Выберите ученика.")
    student = next((s for s in work["students"] if s["id"] == sid), None)
    require(student is not None, "Ученик не найден в этой работе.", 404)
    require(student.get("submittedAt"), "Ученик ещё не сдал работу. Дождитесь сдачи.", 409)
    count = data.get("count", 10)
    topics = data.get("topics", 3)
    mode = data.get("mode", "mixed")
    require(type(count) is int and 1 <= count <= 40, "Укажите от 1 до 40 заданий.")
    require(type(topics) is int and topics in (0, 3), "Выберите три темы или все темы.")
    require(mode in ("mixed", "repeat"), "Выберите режим подбора.")
    if create:
        provided = data.get("token")
        require(isinstance(provided, str) and re.fullmatch(r"[0-9a-f]{64}", provided),
                "Сначала подготовьте предпросмотр.")
        wid = digest("remediation:" + work["id"] + ":" + sid + ":" + provided)[:24]
        existing = db.execute("SELECT spec FROM works WHERE id=?", (wid,)).fetchone()
        if existing:
            saved = json.loads(existing["spec"])
            return {"id":wid, "count":len(saved["questions"]), "existing":True}
    bank = (from_work(row) for row in
            db.execute("SELECT * FROM works WHERE id<>? AND demo=0 ORDER BY updated DESC, id",
                       (work["id"],))) if mode == "mixed" else ()
    plan = remediation.build_plan(work, student, bank, count, topics, mode == "mixed")
    # Source and bank questions keep their keys, difficulty, explanations and page references.
    # Provenance remains teacher-only. A copied question is not newly verified by an AI.
    questions = []
    for item in plan["items"]:
        q = item["question"]
        review = q.get("review", {"state":"manual", "focus":"", "notes":[]})
        q["review"] = {**review, "notes": [*review.get("notes", [])[:13],
            ("Источник: " + item["workTitle"] + " · вопрос " + str(item["number"]))[:400]]}
        questions.append(q)
    title = ("Работа над ошибками — " + student["name"] + " · " + work["title"])[:160]
    spec = work_spec(dict(title=title, group=work["group"], subject=work["subject"],
        color=work["color"], status="draft", showResults=False, questions=questions))
    nonce = data.get("nonce") if create else secrets.token_hex(16)
    require(isinstance(nonce, str) and re.fullmatch(r"[0-9a-f]{32}", nonce), "Сначала подготовьте предпросмотр.")
    # Hash the plan and authoritative grades, not client-provided questions.
    token = digest(encode([nonce, work["id"], sid, student["submittedAt"], student["grades"],
                           count, topics, mode, spec, plan]))
    if not create:
        return {**plan, "title":title, "student":student["name"], "demo":bool(student.get("demo")),
                "points":sum(q["points"] for q in questions), "nonce":nonce, "token":token}
    expected = data.get("token")
    require(isinstance(expected, str) and hmac.compare_digest(expected, token),
            "Оценки или доступные задания изменились. Подготовьте предпросмотр заново.", 409)
    require(questions, "Нет оценённых ошибок с учебной темой для повторения.")
    # Retry/double-click with the same confirmed plan must not create another draft.
    create_work(db, spec, demo=bool(student.get("demo")), wid=wid)
    if not student.get("demo"):
        linked=db.execute("SELECT profile_id FROM knowledge_links WHERE attempt_id=?",(sid,)).fetchone()
        if linked:
            cabinet.add(db,linked[0],wid,now())
    return {"id":wid, "count":len(questions), "new":plan["new"], "repeat":plan["repeat"]}


def work_by_code(db, code):
    work = from_work(db.execute("SELECT * FROM works WHERE code=?", (code,)).fetchone())
    require(not work_trash.contains(db,work["id"]), "Работа недоступна.", 404)
    require(work["status"] != "draft", "Учитель ещё не открыл эту работу.", 404)
    return work


def identity(name):
    return unicodedata.normalize("NFKC", name).casefold().replace("ё", "е")


def insert_student(db, wid, student, pin_hash):
    db.execute(
        "INSERT INTO students VALUES (?,?,?,?,?,?)",
        (student["id"], wid, identity(student["name"]), pin_hash, student["demo"], encode(student)),
    )
    monitor.freeze(db,work_by_id(db,wid),student)


def store_student(db, student):
    db.execute("UPDATE students SET state=? WHERE id=?", (encode(student), student["id"]))


def seed(db):
    from examples import QUIZZES

    names = [
        "Анна Соколова",
        "Максим Орлов",
        "София Власова",
        "Лев Волков",
        "Михаил Егоров",
        "Мария Иванова",
        "Артём Беляев",
        "Милана Попова",
        "Дарья Громова",
        "Иван Петров",
        "Полина Новикова",
        "Денис Крылов",
        "Алиса Морозова",
        "Кирилл Алексеев",
        "Александр Смирнов",
        "Вера Мельникова",
        "Ксения Васильева",
        "Тимур Фёдоров",
        "Марк Жуков",
        "Майя Андреева",
        "Андрей Козлов",
        "Ольга Фомина",
        "Даниил Миронов",
        "Семён Лебедев",
        "Алина Кузнецова",
        "Юрий Быков",
        "Василиса Павлова",
        "Артём Савин",
        "Яна Макарова",
        "Павел Семёнов",
        "Светлана Сидорова",
        "Владимир Михайлов",
        "Илья Гусев",
        "Регина Тихонова",
    ]
    rng = random.Random(7)
    for idx, example in enumerate(QUIZZES):
        spec = work_spec(example)
        age = [7200, 86400, 2 * 86400, 5 * 86400, 8 * 86400, 11 * 86400][idx]
        wid = create_work(db, spec, demo=True, created=now(age))
        questions = spec["questions"]
        n = len(questions)
        offset = 14 if spec["group"].startswith("8") else 0
        for j, name in enumerate(names[offset : offset + example["studentCount"]]):
            student = new_student(name, n)
            closed = spec["status"] == "closed"
            done = closed or j % 3 != 1
            answered = n if done else rng.randint(1, n - 1)
            seen = now(age - 3000 - j * 65)
            student.update(
                startedAt=now(age - 1200 - j * 40),
                lastSeen=seen,
                submittedAt=seen if done else None,
                demo=True,
            )
            for i, q in enumerate(questions[:answered]):
                answer = q["answer"]
                if q["type"] == "choice" and rng.random() < 0.28:
                    answer = rng.choice([opt for opt in q["options"] if opt != answer])
                if q["type"] == "open" and not answer:
                    break
                student["answers"][i] = answer
                student["grades"][i] = (
                    q["points"] if q["type"] == "open" and (closed or j % 4) else auto_grade(q, answer)
                )
            insert_student(db, wid, student, None)


def initialize(reset=False):
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700)
    with contextlib.closing(sqlite3.connect(DB)) as db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS works(
                id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL,
                created TEXT NOT NULL, updated TEXT NOT NULL, demo INTEGER NOT NULL, spec TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS students(
                id TEXT PRIMARY KEY, work TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                name_key TEXT NOT NULL, pin_hash TEXT, demo INTEGER NOT NULL, state TEXT NOT NULL,
                UNIQUE(work, name_key)
            );
            CREATE TABLE IF NOT EXISTS pulse_control(student TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE, state TEXT NOT NULL);
            """ + chat.TABLE + """;
            CREATE TABLE IF NOT EXISTS roster_groups(label_key TEXT PRIMARY KEY,label TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS roster_archive(pid TEXT PRIMARY KEY REFERENCES knowledge_profiles(id) ON DELETE CASCADE);
            CREATE TABLE IF NOT EXISTS sessions(
                token_hash TEXT PRIMARY KEY, student TEXT REFERENCES students(id) ON DELETE CASCADE,
                expires INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS student_sessions ON sessions(student);
            CREATE TABLE IF NOT EXISTS knowledge_profiles(
                id TEXT PRIMARY KEY, name TEXT NOT NULL, group_label TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS journal_lessons(
                id TEXT PRIMARY KEY, spec TEXT NOT NULL, work_id TEXT REFERENCES works(id) ON DELETE SET NULL,
                created TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS journal_attendance(
                lesson_id TEXT NOT NULL REFERENCES journal_lessons(id) ON DELETE CASCADE,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE RESTRICT,
                attendance TEXT NOT NULL CHECK(attendance IN ('unmarked','present','late','absent','excused')),
                note TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(lesson_id,profile_id)
            );
            CREATE INDEX IF NOT EXISTS journal_attendance_profile ON journal_attendance(profile_id);
            CREATE TABLE IF NOT EXISTS profile_avatars(
                profile_id TEXT PRIMARY KEY REFERENCES knowledge_profiles(id) ON DELETE CASCADE,
                png BLOB NOT NULL, version TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS knowledge_links(
                attempt_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS knowledge_profile_links ON knowledge_links(profile_id);
            CREATE TABLE IF NOT EXISTS profile_credentials(
                profile_id TEXT PRIMARY KEY REFERENCES knowledge_profiles(id) ON DELETE CASCADE,
                code_hash TEXT NOT NULL UNIQUE, issued_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS profile_attempts(
                work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE RESTRICT,
                attempt_id TEXT NOT NULL UNIQUE REFERENCES students(id) ON DELETE CASCADE,
                PRIMARY KEY(work_id,profile_id)
            );
            CREATE INDEX IF NOT EXISTS profile_attempt_owner ON profile_attempts(profile_id);
            CREATE TABLE IF NOT EXISTS cabinet_sessions(
                token_hash TEXT PRIMARY KEY,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE CASCADE,
                expires INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS cabinet_launches(
                token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
                cabinet_hash TEXT NOT NULL REFERENCES cabinet_sessions(token_hash) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS cabinet_private_works(
                work_id TEXT PRIMARY KEY REFERENCES works(id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS cabinet_assignments(
                work_id TEXT NOT NULL REFERENCES cabinet_private_works(work_id) ON DELETE CASCADE,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE CASCADE,
                assigned_at TEXT NOT NULL,
                PRIMARY KEY(work_id,profile_id)
            );
            CREATE INDEX IF NOT EXISTS cabinet_assignment_owner ON cabinet_assignments(profile_id);
            CREATE TABLE IF NOT EXISTS homework_rules(
                work_id TEXT NOT NULL, profile_id TEXT NOT NULL,
                due_at TEXT, max_attempts INTEGER NOT NULL CHECK(max_attempts BETWEEN 1 AND 5),
                allow_late INTEGER NOT NULL CHECK(allow_late IN (0,1)),
                PRIMARY KEY(work_id,profile_id),
                FOREIGN KEY(work_id,profile_id) REFERENCES cabinet_assignments(work_id,profile_id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS homework_attempts(
                student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
                attempt_no INTEGER NOT NULL, state TEXT NOT NULL,
                PRIMARY KEY(student_id,attempt_no)
            );
            CREATE TABLE IF NOT EXISTS adaptive_exports(
                id TEXT PRIMARY KEY,
                profile_id TEXT NOT NULL REFERENCES knowledge_profiles(id) ON DELETE CASCADE,
                created TEXT NOT NULL, subject TEXT NOT NULL,
                period_start TEXT NOT NULL, period_end TEXT NOT NULL,
                settings TEXT NOT NULL, source_hash TEXT NOT NULL, topics TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS smart_batches(
                id TEXT PRIMARY KEY, work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                created TEXT NOT NULL, mapping TEXT NOT NULL, report TEXT, applied TEXT, feedback TEXT
            );
            CREATE INDEX IF NOT EXISTS smart_work ON smart_batches(work_id);
            CREATE INDEX IF NOT EXISTS adaptive_profile ON adaptive_exports(profile_id);
            CREATE TABLE IF NOT EXISTS adaptive_imports(
                report_id TEXT PRIMARY KEY REFERENCES adaptive_exports(id) ON DELETE CASCADE,
                work_id TEXT NOT NULL UNIQUE REFERENCES works(id) ON DELETE CASCADE,
                payload_hash TEXT NOT NULL
            );
        """)
        db.executescript(work_trash.SCHEMA)
        db.executescript(monitor.SCHEMA)
    with database(True) as db:
        if not setting(db, "password"):
            seed(db)
            reset_password(db)
            set_setting(db, "name", "Учитель")
        elif reset:
            reset_password(db)
            set_setting(db, "local_login_used", "1")
        cabinet.cleanup(db)
        db.execute("DELETE FROM sessions WHERE expires < ?", (int(time.time()),))


def lan_urls(port):
    addresses = []
    try:
        # UDP connect selects the preferred interface without sending any packet.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("192.0.2.1", 9))
            addresses.append(sock.getsockname()[0])
    except OSError:
        pass
    try:
        addresses.extend(
            item[-1][0]
            for item in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET, socket.SOCK_STREAM)
        )
    except OSError:
        pass
    urls = []
    for addr in dict.fromkeys(addresses):
        ip = ipaddress.ip_address(addr)
        if ip.is_private and not (ip.is_loopback or ip.is_unspecified or ip.is_reserved):
            urls.append(f"http://{addr}:{port}")
    return urls


# Reviewed student notes for the two General Revision sets. Match content, not
# the title, number or profile. Never send unmarked teacher notes or grading criteria.
_STUDENT_NOTES = {
    '236f797c05f11b6f3d4b13d65d1d8cd07522fcf014e195d4978f45c8c2c6221c': 'Для количества используй fourteen (14) и forty (40). Для места в ряду добавляется -th. У forty окончание -y меняется на -ieth, получается fortieth.',
    '926832de0ee3a15505880b532aa75fa7a90e123330aa468f67e57f867e07a82b': 'До точки указаны 15 долларов, после точки — 50 центов. Не путайте fifteen и fifty.',
    '2809e26942613a5440accbcea60314c9e056aa57506d1c32dc8124d5a1a9fea3': 'У twelve перед -th исчезает конечная e, а v меняется на f. Сохрани обе согласные в конце — twelfth.',
    'b705379b95ffbc72b90bf6732ec5fb91eec48682b1d04e7cc2dac6f5c39e8d1a': 'A quarter to nine — без четверти девять, то есть 8:45. В 9:15 было бы a quarter past nine.',
    '33551f71085e1f36d36f39cd63b68a8447a465d42dc4efbab639de761f88c59e': 'August → September → October. В английском названия месяцев пишутся с заглавной буквы.',
    'db1b89c7b421b7cd10bbb2ea98a583cc4b34bcb805a0fc4e0a29929e66504cb1': 'Перед годом ставим in, перед конкретной датой — on, перед точным временем — at.',
    'd70a2edf86120db49c422f019664b0dd56f0b30dc4fa3cc1e34190fe4de22b5e': 'Говорим on Wednesday evenings и in the fall. Перед next Friday предлог не нужен. С noon употребляем at.',
    '209266f46c8d770000df92f6b8ec8e6794c6adb60196e5fb5084ca0eae76a7e2': 'Внутри сумки — in my bag, на поверхности стола — on the kitchen table, у остановки как места встречи — at the bus stop.',
    '1fd172375d4dae9dd2e75ffa846b71d66ebff98c307c02a7ae36c7aa78cfa5a5': 'Alex заменяется на he. Для регулярного действия используем goes. Выражение go grocery shopping означает «ходить за продуктами».',
    '6981910e3726c39c515d8ce7e7a1d58d800c88ece6121c36b67dc177a9e659e2': 'В нейтральном вопросе ставим do перед you, а usually — перед смысловым глаголом.',
    '875acb2ca6874ca46b621b1117898d28e3d2c2344fcf5b24331c0c36fab20f17': 'Прошедшее время уже выражено словом did. После него нужна начальная форма buy.',
    '09b2b6be5e842b2126a4b7eedb4c23c1b6d3584b994efa2fc4710518c883c53d': 'Drives описывает привычку. Сегодня машина в ремонте, поэтому для временной ситуации используем is taking.',
    'bc9199518cad6b4dd2668f43828ec1e3a974f56b2f465fc90784b557581f94b4': 'I’ll help you — спонтанное предложение помощи. После will идёт начальная форма help.',
    'a2ff48f7ec8110dfb69c9d6d78c906603bc7a5f568e0041ce8787b4ab6d263ab': 'После we нужна форма are, после going to — начальная форма pay.',
    'b839724242f0e4bea96d3b8a902226e4b2a14bebcf7e9e15755f3c54010bc386': 'Make a list → made a list, do the dishes → did the dishes, sweep the floor → swept the floor.',
    'ed28faba94fb03985d381cf1359629f136e0a5c263792b17fa3675c2644d4c62': 'Write → wrote → written, drive → drove → driven, take → took → taken, speak → spoke → spoken.',
    '003c871387bfb2561e277867a3188b5a55e1ed1d2b28fa50ba9118d2ef2e64ae': 'Go → went → gone. See → saw → seen. В обычном утвердительном предложении в Past Simple нужна вторая форма.',
    '5fe596413885adcba4ebf84f0d38b929f44788e1b7430dec90db91af1b350a44': 'Maybe you should wait for a sale — «Может, тебе стоит дождаться распродажи». После should ставим wait без to.',
    '3606ddc3f057797cca0199f37feb041c082adec328f30e733fc3caeb0c5ceb0c': 'Could you…? вводит просьбу. В сочетании с when I was six глагол could описывает умение. I’d like to означает «я хотел бы», а have to указывает на необходимость.',
    'e4ff4e0e11e12cafe22fe08c1366ef908f2a09ec42c96fcf744441f8efec1475': 'После must глагол pay ставится без to. Сравните с I need to pay the bills.',
    'c9cf0e6d3da811eee26d0ded14e90b4f394f950ac3085aa931b58332b63ce5d1': 'В вопросах Could you…? и Would you…? после you нужна начальная форма show без to и без -ing.',
    'b7c8f709b44129b95eae1f25a62a2e7d28e398fd9797cba9f5c4097f537d60e7': 'One начинается со звука /w/. В hour буква h не произносится. Название буквы X начинается с гласного звука /ɛ/.',
    '77df3cbecbf05562c073e8ba18753a39698250259667d88ed052e3c5833060b8': 'Речь о той самой куртке, которую говорящий только что упомянул. Нужен определённый артикль the.',
    '0ac0b759ff1d3ba29127ae4b002065667fd7094c7b4b6276a94937360d06b04f': 'Когда речь о привычном приёме пищи без уточняющего описания, говорим have breakfast без артикля.',
    '87cbc23f39c4fe354a2ecc2942a2875d91750128793cdcdc45f0c1e78d34c132': 'Careful описывает водителя и стоит перед driver. Carefully отвечает на вопрос «как она водит?».',
    '670a487d8e589006174b6b188aecb699d70873df00540141812c49bb9d1755ce': 'Здесь look означает «выглядеть». Good описывает внешний вид, а well в fits you well — насколько хорошо куртка сидит.',
    '63a7f51e02e883061e46ebe05e9b2e64e9296ebb9a5314fb53b86ae582b55a7b': 'Hardly означает «почти не». I work hard означает «я усердно работаю».',
    '505e14458958db642eef0e7a5cc1cbb8d311d40f7d47c6cb4a8524a9eb8e3fa3': 'Описываем, как она говорит. Для этого нужно наречие well. Сравните с She speaks very good English, где good описывает English.',
    '3a393590443f89b17afcb059fe1ffedffd14d85e7b985f1858be48a0c36cb64c': 'Milk не считаем поштучно, поэтому is. Две упаковки — two cartons, поэтому are. В a bottle of water главное слово bottle в единственном числе.',
    'd17c4c7aa5d3972ca4c7805133c3e8044c414a2f666d17cfcf71d1d84f17ea94': 'После are можно поставить no eggs. При отрицательной форме aren’t используем any eggs. Множественное число eggs требует are.',
    '28f065505d14573c711a6d948408c867e3ef9c865a9fb1bd043fb8982f0ef0d2': 'В вопросе is переходит перед there. Supermarket — исчисляемое существительное в единственном числе.',
    '51084bd4315eb7a47c520c4e2eebac47ced246c3438949f6eeff46f22f0cd497': 'Краткий ответ сохраняет there и форму are из вопроса. Начни с No и добавь отрицание. Подходят обе формы — No, there aren’t и No, there are not.',
    '7f5e95d17e8650de99fbc88417648a3a0ff2f07049aa359c7380a980db67bee8': 'В английском money не имеет здесь формы множественного числа. Говорим there is some money.',
    'c8f85ada08d90b4e94a4721554829ba0ceb2fd8534c784335bcbaa5dd0703c40': 'Water — вещество, поэтому how much. Bottles можно пересчитать, поэтому how many.',
    '673d7705cc946222e91057bae8a921b325b8fcb9fe55b2533e781fa77f7e3bbb': 'Some milk передаёт наличие небольшого количества молока. Isn’t any cheese означает, что сыра совсем нет.',
    'c597dcbb0c43769a04676dfce30dba8caf2da42255388b41cf9c72b717aa14dd': 'A long line — одна очередь, поэтому was. Two cashiers — несколько человек, поэтому were. В вопросе о молоке ставим was перед there.',
    'f42cb3c7be983dacb8a6049727ffad917ebd06e370f6f8acb71010990ff7cbf3': 'После how many students нужен вопросительный порядок were there. Наречие yesterday завершает вопрос.',
    'd0d75ef582fafafccf95f5d5c02c797286dc89146ca83e0a4b1de1b6ff8e1a1f': 'Plates — множественное число, поэтому нужны weren’t или were not.',
    '6fd41afd156560e4826417ac073bd6d54eef98ceea5669520e6363258c0ebba4': 'В стандартном кратком ответе повторяем there и will. Для полного ответа можно сказать Yes, there will be a lesson tomorrow.',
    '6505f28c0c35a21783c3fda09e384765c1d77fc202555b20dd0e8e9b0cdaf41a': 'Ставим won’t между there и be. Перед next week предлог не нужен.',
    'c0c6e7a620c5f49b1388da98e811049d123b9b5078fffcfe1c6494f9f3ece58e': 'Одна встреча — there is going to be. Два практических занятия — there are going to be. Слово be после going to не меняется.',
    'b9f9c390532ff29d1ce09ae76b8d1c152cebe338118af7234ebbcf36512cad61': 'There used to be описывает то, что было раньше и изменилось. После used to ставим be.',
    '9f6014fa4f3a5021080c1fe6cee248c1e1ac8584f75d825cd2b7778b58767b9e': 'Прошедшее время обозначает did. В вопросе после there пишем use to без конечной d.',
    '0079f722f23ad94ce7f4f8f1c186ada405df8d53ec7a101452b08ef6f9f50cef': 'There is вводит новый объект. It заменяет уже известное кафе. Has сообщает, что у кафе есть сад.',
    'b0d47c79813b0494f145b47fcbf8df4df259a4b2df9d28af3abc047aec67be62': 'Shoes — множественное число. Когда предметы находятся далеко от говорящего, выбираем those.',
    '7cc97d3ced6b984296c659153cbbeb7b93ef6790bbfa46d95f31c042ee2d6e6a': 'His показывает, чей телефон. В give him mine местоимение him обозначает получателя. В начале последнего предложения he выполняет действие.',
    '2716419d3ceb0ed3d5b0805dfd57db0a3299f2b4f580f85668c7f7e9d156d738': 'Сравнивая две вещи, говорим more expensive than. В группе из всех курток выбираем the most expensive. Артикль the уже стоит перед пропуском.',
    '8c3cfbd6ec0e0993cfa8d2c1b146795f85f363bbefd0164253ae3461401a9b61': 'После предлога of действие выражаем формой на -ing. Instead of watching TV означает «вместо того чтобы смотреть телевизор».',
    'b9585027b9cbf9f70b612b7fd1732defe801c3dc107b594a3ee38c4efec25b9e': 'С одной кроватью используй there is, с двумя стульями — there are. Проверь артикль в a bed и окончание в chairs. Про телевизор можно сказать There’s no TV. Вопрос о столе можно начать с Do you have или Is there.',
    '334191989c181dc426def23a37979eacc42288a422ef6a8d018b94f106ab695b': 'Для привычки используй Present Simple, для вчерашнего дня — Past Simple. В плане на завтра после I’m going to нужна начальная форма глагола. Проверь два разных сочетания о домашних делах, например do the dishes и sweep the floor.',
    'fa4f87e0771a7d2d5b55c332a290113bfce968cdd5457c2bc312cf6d3bf40fcd': '1,250,000 складывается из миллиона и 250 тысяч. После точного числа слова million, hundred и thousand не получают окончания -s.',
    '03aa8e2b52ba6c31b44e72d78481aaf3e872dabd8cb00a4d12a2d1ab4bfc6688': 'В десятичной дроби произноси каждую цифру после point отдельно. В 0.08 нельзя пропускать ноль. После конкретного числа thousand остаётся без -s. Знак % читается percent.',
    '83eaff9f62c6ea825bdaec915bf92d453bd44720f9b1fdf2007166fe293cb372': 'У составного числа изменяется последняя часть. Twenty-two → twenty-second.',
    'c7f9961f6407767ec3cb1b2b6aa658372972e9e44e77d6c8134e9596bce89828': 'Fall и autumn означают «осень». В американской разговорной речи часто употребляют fall. В autumn последняя буква n не произносится.',
    '93cf0d0b0026b5e4b9086a83c369d5093da7b5bc3e53c25bf419882c82515ca9': 'После Tuesday идут Wednesday и Thursday. Перед October идёт September.',
    '52d59f3e49d259a0ae5b7be973e53c42e9c8f9eedf98a4b9bfbc3fa6a41b0e34': 'В американской записи первая пара цифр обозначает месяц. 03/08 — 8 марта, 08/03 — 3 августа. Годы 1987 и 2026 можно разделить на пары цифр.',
    '475e205d29d5bbfff08d868837a1c6e74dc958406cc46d480b35a72bf4ac0be4': 'Past отсчитывает минуты после часа, to — до следующего часа. Half past nine — 9:30. В 12:05 ноль можно произнести как oh.',
    '895a5a02457c34a548fb396f89ee6ba92b2b134e6aabda106d9997059a9abc2c': 'Twelve hundred — двенадцать сотен, то есть 1,200. Также можно сказать one thousand two hundred.',
    '48475137d38e1ae1012019ccd780103a6abcee698fa714924fecee3c40fffe95': 'Говорим on Wednesday evenings и in the fall. Перед next Friday предлог не нужен. С noon употребляем at.',
    '3234b220683a9d913a2f109ab263ede8165aefe2c626873d22498d1e25de45db': 'In two days — через два дня. Перед last Monday, every weekend и this afternoon в этих предложениях предлог не нужен.',
    '389040c16370b0c6367f5523a1562b7e218712bc03e4915edf29b7146c2413c9': 'Город — in Tashkent, этаж — on the fifth floor. Говорим at night и in the morning.',
    '12273ebfd51dc4c133d32918f44a11a44da0e902f28a6c686497bb12d9f4803e': 'С I используем am. С my sister нужна форма is. В вопросе к двум людям ставим are перед you.',
    'e6096add3b884c7d082db585cfbbfe4daa75fbf658187bdcf59cc2fad177fda4': 'She и it сочетаются с is и does. С we и they нужны are и do. Если за притяжательным словом идёт существительное, выбирай her, its, our или their. У its нет апострофа.',
    'd10485d41a821d1bffe0ec2ec2ee8941697b3ea1eed4cfc3ab5c5f24a5c6b2a0': 'С you в вопросе и с coworkers в утверждении используем were. Отрицательный ответ от первого лица — I wasn’t или I was not.',
    'ee9073e4236a169ee1791c163e3bd36f2496e4dbc38f23c3e83961c085b99da5': 'В отрицании ставим not после will. Сокращение will not — won’t. Далее идёт be.',
    '4c3614fbd81f6f0788d28d1f92469b49b25774f64f9fdef4e525c6dae83aceb0': 'После does используем take без -s. В кратком отрицательном ответе повторяем does и добавляем not.',
    '35da1ac6e515b46224587c67248255e1f24668ca4ff2dab3c999e6ee8c670521': 'В Past Simple к load добавляем -ed. Форма set не меняется. Load the washing machine означает «загрузить стиральную машину».',
    '56899a36be8c7f9e2ee7e6a8cf3c6e95ed31f3ed89f3a87e975ed830ef0d43a0': 'Время уже выражено в didn’t. Сочетание take out the trash остаётся в начальной форме.',
    'f68e87c82bc392c4f20cb9430ebf313677ccf73c2c3b2e0d14ccc47093919fa3': 'Переносим are перед you. В отрицании ставим not после am, затем working.',
    'c70553159fe1fc864c24c36c683aff8186b4cb41eb51e7a631a9e5ad533919eb': 'После will ставим подлежащее и глагол в начальной форме. Краткий отрицательный ответ от первого лица — No, I won’t.',
    '9cf9670e1077780b028bbee48802fb913f364a5bd63d9e322bc88e73067403f6': 'В каждом ряду первая пустая ячейка нужна для Past Simple, вторая — для третьей формы. Сравни I went и I’ve gone, I saw и I’ve seen, I wrote и I’ve written.',
    '4d5e47299a96a16fc62cdef7ce09b68e79f0eb621befaf0b9d15075812fc43c1': 'Форма be в прошлом зависит от подлежащего — was или were. У come третья форма совпадает с начальной. У put все формы одинаковые. В паре wore и worn последняя буква отличает третью форму.',
    '5c495cd8f11d41460f62e4cbe865a8c9d87aa855871b4ff87253fee954d1dc77': 'Проверь букву r. В bought от buy её нет, в brought от bring она сохраняется. У этих двух глаголов V2 и V3 совпадают. У take формы разные — took и taken.',
    '32cb0679ec4694fc6b4528d298833c3fb64cd40ca9a455dfbddbe372d27d819a': 'Запомни смену гласной в drink → drank → drunk и окончание -en в eaten и given. В американском английском got часто переходит в gotten в значении «получил», а в have got обычно сохраняется got.',
    '4cfb34587deba319f70f3a4e28ec148267ead7a26e97d65e724d5b6c2d378c87': 'В Past Simple здесь нужны drove, woke и spoke. В третьей форме появляется окончание -en — driven, woken и spoken. Обрати внимание на смену гласной в driven.',
    'd5ad4f4b70dd746d4e09b930850527a2edc57922c8b1b0774af9263282d8677c': 'Read пишется одинаково во всех формах. В V2 и V3 его произносят как red. У have обе формы — had, у set — set. Для forget различай forgot и forgotten.',
    '5717725970db02879ce338ea1a2b014c69939100a0594fe7b83913a3ca2aae8f': 'У make и sweep формы V2 и V3 совпадают — made и swept. У do они разные. Сравни I did the dishes и I’ve done the dishes.',
    '5247ec1da493ba79058db372f281ee11355fccca807f44e4d6c16d62396f8789': 'У всех четырёх глаголов V2 и V3 совпадают. Запомни написание paid для оплаты, sent для отправки, felt для ощущения и found для находки.',
    'eb6b17470906e4886133fde0b09b1556488e53890bfda96caa49b5d46a212383': 'Don’t have to означает, что можно не приходить. Mustn’t выражает запрет. Занятие по желанию можно посетить.',
    'cca5e1ece3ab76df8fc0aa0c9dc2c5f43f350b49a4cbe7354abcf79ea4c1c67b': 'Прошедшее время — had to. С my sister в настоящем употребляем has to. После will сохраняем have to.',
    '5ebe614bf43e667f6c28d938399e4ce8c5128ff5173da23ff6cabf36965c4249': 'Shouldn’t — совет воздержаться, don’t need to — отсутствие необходимости, couldn’t — невозможность в прошлом, mustn’t — запрет.',
    '8e72b0d0c7e01fc2d4a07057f6abf9ea000f337eba0100fb4fbf7790df177836': 'После Can I ставим try без to. Для вежливого желания используем I’d like to exchange. I’d здесь означает I would.',
    'fb5c262187359e036eebcba9dd49a44f6fb875f6dd8a7f27fea56012a63556c6': 'One начинается со звука /w/. В hour буква h не произносится. Название буквы X начинается с гласного звука /ɛ/.',
    '7dfe53a0b1ced6ee74b91ba1730ab5f475bc21690cd3621365f6e82773278fb2': 'Engineer начинается с гласного звука. В useful первый звук /j/, как в yes, поэтому a useful app.',
    '92641cd47868967ed2ed7c93b467416f5aadf130d93161b6e1879be344bd9e37': 'Coffee без уточнения и dogs как группа в целом не требуют артикля. Кофе в этой чашке и собаки на этой фотографии определены по контексту.',
    '20b4bb4e8d8c6b0695767fdf252f1890ef91947e385754160400fca6b3690ea6': 'С названиями Uzbekistan и English в этих значениях артикль не нужен. В названии the United States сохраняем the.',
    '88e50d2e93f22d9d92d5a9340f8313217c5c1422ef1f5bbe5931f096a00226db': 'Говорим the first lesson или our first lesson. Our уже определяет существительное, поэтому артикль не нужен.',
    '1880271ef8149775cd684a3b5c9b90fc640b0e5983bf6345d3e4530964ce1943': 'Slow → slowly. После согласной меняем y на i в happily. У gentle заменяем конечное -le на -ly и получаем gently.',
    '49f904c2329b6dad1531756c9bd317435f5b6720d6456453a0e625d0b2826d90': 'Late означает «поздно» или «с опозданием». Lately означает «в последнее время».',
    'eea7e0a29dae979a6715cae4f7907e38c4c252c692572fa1a9f593b08968a060': 'В этом контексте smell и taste связывают суп с его свойствами. Используем wonderful и delicious.',
    '58f09324172ddefa3ad63c0ad179cdac1aec2d65c982937d5ca26f7c927e94bf': 'Говорим I feel much better без myself. Подлежащее a walk в единственном числе, поэтому sounds great.',
    '1d7c0f9f2e1152718be4cbda94e4cf282e769fcea19216757e5a5ae64231fc4b': 'Looks angry описывает Нину. Looked at me angrily сообщает, каким был её взгляд.',
    '61217aade4b33e65de41b1163fcd8de8f69d45548329e5a537325a020c08a23b': 'Friendly отвечает на вопрос «какой?». Окончание -ly встречается и у прилагательных, например friendly, lovely и lonely.',
    '466d114c69187e25510b563e9a8efdc22ac19bbdf9d60c42c91073889853b1e6': 'После прилагательного говорим cheap enough. Перед существительным ставим enough money. Следите за запятой после первой части.',
    'c720d56a981ef4be684a0b69681e0f22e04c4152eaaf6b296b864e8285d2c079': 'В вопросе is переходит перед there. Supermarket — исчисляемое существительное в единственном числе.',
    '60993043696f5aaa368d7a8ece9df118aefbe5b23ef18d59d15b63ac84075242': 'В разговорной модели форму выбираем по первой группе слов — a bed или two chairs. В формальном тексте можно разделить список на два предложения.',
    '9665733abec8665efb23d5df923a40376b14331f41943ec1dfb8088a131aca83': 'Sugar здесь неисчисляемое. В кратком ответе на Was there…? сохраняем there и прошедшую форму was.',
    'aaf6f4ee37d67b84a97f58143582d84b883a9aa1516d5497ec28702e03cace42': 'В вопросе ставим is перед there. Далее следуют going to be и название события.',
    'c3af0cdc2dedb79d7e7fd254a0903a5c8afcdd1208c3e3ca4ae1e6f118245076': 'Сначала ставим How many lessons, затем will there be. В конце указываем время. Дословный порядок из русского языка здесь не подходит.',
    '4173485da1580ab33b8760e3e346b5d99f6e161fd6039b49c47441ef48e9a832': 'Прошедшее время уже выражено формой didn’t. Для письменной работы используем didn’t use to be.',
    'dc58f3f466308b24b89d558f72ef6eb532db41cfecc6eb6d24fc38697192b6a1': 'В ответе на What’s this? можно сказать It’s my new phone. Несколько ключей заменяет they, поэтому во втором ответе нужно they’re.',
    '8fc26581f5d491572c3210793a60a573d5dc86b70c1a86a5597a397d37fc13d3': 'This и these указывают на близкие вещи. That и those — на более далёкие. Для одного предмета используем this или that, для нескольких — these или those.',
    '4a8746d1c079063413011945aef67c0ec66a17819133bfad593855824a2f41f2': 'Для одного предмета — Yes, it is. Для нескольких предметов — No, they aren’t или No, they are not.',
    'b422b3146f20e01eb8b5aa5ef06d9934b1198154e8879e262a18ed722cbdd2a2': 'В первом предложении this само выступает подлежащим. Во втором подлежащее — вся группа this book, затем ставим is.',
    '3d573c515769a59edda3f47444cdf7d32b497ae76a4e72e057b730c24b7f8eff': 'О погоде и времени говорим с формальным подлежащим it. Перевод — «На улице холодно, и уже полночь».',
    'e3648ce020665a217d4eb92bb12611a5016a81b08a772e04a3b3c111f6fd7097': 'Когда после before сразу идёт действие без отдельного подлежащего, нужна форма going. В when it comes to слово to — предлог, поэтому используем buying.',
    '664d68b003f4e359501516a2c755e567015035480dceaa8ada2cf48b8c45862f': 'Для вежливой просьбы можно начать с I’d like to. Обмен на другой размер — exchange a shirt for a different size. Примерить куртку — try on that jacket. Для сравнения двух цен используй cheaper than.',
    'dd2eb168c7c930d49d594a71372101531450ace0f2646b53f6f5768d768ffffd': 'Для отсутствия молока вчера подходят There was no milk и There wasn’t any milk. Сейчас бутылок две, поэтому нужны there are и bottles of milk. Сахар не считаем поштучно, поэтому начинаем с How much sugar и ставим will перед подлежащим.',
}

def released_question(q):
    item = {k:v for k,v in q.items() if k not in ("explanation","studentTip","source","topic","page","review","grading","evidence")}
    # Public explanations are separate from the teacher's private notes. An
    # explicit empty value also lets the teacher clear a legacy/public hint.
    note = (q.get("explanation") or "").strip()
    prefix = "Для ученика:"
    if "studentTip" in q:
        tip = q["studentTip"].strip()
    elif note.startswith(prefix):
        tip = note.splitlines()[0][len(prefix):].strip()
    else:
        key = digest(encode([q.get(k) for k in ("type","prompt","left","options","key","answer","gaps")]))
        tip = _STUDENT_NOTES.get(key, "")
    if tip:
        item["studentTip"] = tip
    if q["type"] in ("blank","short","open"):
        item["practiceMode"] = q.get("grading",{}).get("mode","manual" if q["type"]=="open" else "flexible")
    return item

def student_view(work, student, db=None):
    details = {key: work[key] for key in ("title", "group", "subject", "status", "showResults", "demo")}
    if work.get("kind"):
        details["kind"] = work["kind"]
    details["questionCount"] = len(work["questions"])
    if student and db is not None and (recordings := audio.numbers(DATA, work["id"])):
        details["audio"] = recordings
    if student:
        rule=homework.rule_for_student(db,work["id"],student) if db is not None else None
        if rule:
            student={**student,"homeworkAttempt":homework.attempt_number(db,student)}
            details["showResults"] = bool(work["showResults"] and homework.final_keys(db,work,student,rule))
            if not student["submittedAt"] and homework.blocked(rule):
                details["status"] = "closed"
        revealed = details["showResults"] and student["submittedAt"]
        if revealed:
            if work.get("audioScriptsOpen") and work.get("audioScripts"):
                details["audioScripts"] = [{k:v for k,v in entry.items() if k != "hideWords"} for entry in work["audioScripts"]]
            if work.get("practiceEnabled") is False:
                details["practiceEnabled"]=False
            details["questions"] = [
                released_question(q)
                for q in work["questions"]
            ]
        else:
            details["questions"] = [
                {
                    key: q[key]
                    for key in ("type", "prompt", "options", "points", "instruction", "left")
                    if key in q
                }
                for q in work["questions"]
            ]
            student = {**student, "grades": [None] * len(student["grades"]), "feedback": ""}
        if db is not None:
            if monitor.on(work) or monitor.revision(db,work):
                details.update(monitor.sync(db,work,student))
                # The homework deadline may close this student's view independently.
                if rule and not student['submittedAt'] and homework.blocked(rule):details['status']='closed'
            if monitor.shuffled(db,work,student):
                student=monitor.display(work,student,details)
            if student.get('submittedAt'):
                student={**student,'controlAtSubmit':monitor.submission(db,student)}
    if db is not None and student and chat.is_open(work,student):
        details["chat"]=chat.thread(db,student["id"])
    return {"work": details, "student": student}


def finish_test(db, work, data=None):
    """Called by the teacher only. Finalize the latest saved state in one transaction."""
    require(work["status"] in ("active", "closed"), "Сначала опубликуйте работу.", 409)
    wid = work["id"]
    roster = []
    unfinished = []
    submitted = guests = hw_count = empty = 0
    for s in work["students"]:
        if s.get("demo"):
            continue
        pid = profiles.owned(db,s["id"])
        if not pid:
            link = db.execute("SELECT profile_id FROM knowledge_links WHERE attempt_id=?", (s["id"],)).fetchone()
            pid = link[0] if link else None
        rule = homework.rule_for_student(db,wid,s)
        roster.append((s["id"],pid,rule))
        guests += int(not pid)
        if s.get("submittedAt"):
            submitted += 1
        elif rule:
            hw_count += 1
        else:
            unfinished.append(s)
            empty += int(not any(a.strip() for a in s["answers"]))
    # Accept last-second answer saves, but never silently include a new pupil.
    version = digest(encode([wid, work["updatedAt"],work["status"],roster]))
    if data is None:
        return dict(version=version,closed=work["status"]=="closed",publish=work["showResults"],
                    practice=work.get("practiceEnabled",True),submitted=submitted,
                    unfinished=len(unfinished),guests=guests,empty=empty,homework=hw_count)
    keys={"version","complete","publish","practice"}
    require(set(data)==keys and all(type(data[k]) is bool for k in keys-{"version"}))
    require(not data["practice"] or data["publish"],"Для тренировки откройте результаты.")
    require(data["version"]==version,"Работа или список участников изменились. Откройте окно заново.",409)
    stamp = now()
    if data["complete"]:
        for s in unfinished:
            for i,(q,answer) in enumerate(zip(work["questions"],s["answers"])):
                if s["grades"][i] is None and not answer_complete(q,answer):
                    points=0
                    if answer.strip() and q["type"]=="match" and q.get("partialCredit"):
                        parts=indices(q,answer)
                        points=round(q["points"]*sum(a==b for a,b in zip(parts,q["key"]))/len(parts),2)
                    elif answer.strip() and q["type"]=="gaps":
                        parts=gap_answers(q,answer)
                        hits=sum(advanced_normalize(a) in {advanced_normalize(v) for v in options}
                                 for a,options in zip(parts,q["gaps"]) if a.strip())
                        points=round(q["points"]*hits/len(parts),2)
                    s["grades"][i]=points
            s["submittedAt"]=stamp
            s["finishedByTeacher"]=True
            s["revisionNumber"]=s.get("revisionNumber",0)+1
            monitor.submitted(db,work,s)
            store_student(db,s)
            try:
                profiles.auto_link(db,work,s)
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
    spec=json.loads(db.execute("SELECT spec FROM works WHERE id=?",(wid,)).fetchone()[0])
    monitor.close(db,work)
    spec.update(status="closed",showResults=data["publish"],practiceEnabled=data["practice"])
    db.execute("UPDATE works SET updated=?,spec=? WHERE id=?",(stamp,encode(spec),wid))
    return dict(completed=len(unfinished) if data["complete"] else 0,guests=guests,
                published=data["publish"],practice=data["practice"])


def grade_student(db, work, sid, data):
    row = db.execute("SELECT state FROM students WHERE id=? AND work=?", (sid, work["id"])).fetchone()
    require(row is not None, "Ученик не найден.", 404)
    student = json.loads(row["state"])
    questions = work["questions"]
    rule=homework.rule_for_student(db,work["id"],student)
    if rule:
        require(not data.get("reopen"),"Для ДЗ используйте повторную попытку в кабинете или назначьте копию.",409)
        require(student["submittedAt"],"Дождитесь сдачи текущей попытки.",409)
        require(data.get("revisionNumber")==student.get("revisionNumber",0),
                "Попытка изменилась. Обновите мониторинг и откройте оценивание заново.",409)
    if data.get("reopen") is True:
        require(work["status"] == "active", "Сначала возобновите работу для класса.", 409)
        student.pop("finishedByTeacher",None)
        student["submittedAt"] = None
        student["revisionNumber"] = student.get("revisionNumber", 0) + 1
        student["grades"] = [auto_grade(q, a) for q, a in zip(questions, student["answers"])]
    if "grades" in data:
        grades = data["grades"]
        require(isinstance(grades, list) and len(grades) == len(questions), "Проверьте количество оценок.")
        for q, value in zip(questions, grades):
            require(
                value is None or (type(value) in (int, float) and 0 <= value <= q["points"]),
                "Баллы должны быть от нуля до максимума за вопрос.",
            )
        student["grades"] = grades
    if "feedback" in data:
        student["feedback"] = text(data["feedback"], 4000, "Комментарий", required=False, multiline=True)
    store_student(db, student)
    return student


def mark_presence(student, work, ngrok=False):
    student["lastSeen"] = now()
    if ngrok and getattr(getattr(globals().get("LESSON"),"usage",None),"eco",False):
        student["presenceTimeoutMs"]=145000 if work["status"]=="active" and not student["submittedAt"] else 330000
        return
    # More relaxed presence indicator for clients with fewer periodic requests.
    student["presenceTimeoutMs"] = (85000 if work["status"] == "active" and
        not student["submittedAt"] else 150000) if ngrok else 20000


def save_answers(db, work, student, data, ngrok=False):
    questions = work["questions"]
    submit = data.get("submit", False)
    require(
        data.get("studentId", student["id"]) == student["id"],
        "В другой вкладке сменился участник. Войдите снова.",
        401,
    )
    require(isinstance(submit, bool))
    rule=homework.rule_for_student(db,work["id"],student)
    if rule:
        require(type(data.get("homeworkAttempt")) is int and data["homeworkAttempt"]==homework.attempt_number(db,student),
                "Попытка изменилась. Откройте задание заново из кабинета.",401)
    if "controlSync" in data:
        require(data['controlSync'] is True and set(data)<={'controlSync','studentId','homeworkAttempt'} and data.get('studentId')==student['id'])
        return monitor.sync(db,work,student)
    if "controlEvent" in data:
        require( isinstance(data["controlEvent"],dict) and set(data)<={"controlEvent","studentId","homeworkAttempt"} and data.get("studentId")==student["id"])
        return monitor.update(db,work,student,data["controlEvent"])
    if "answers" in data or submit:
        if monitor.on(work):
            require(not monitor.read(db,student["id"])["paused"],"Тест приостановлен преподавателем.",409)
        if "answers" in data and monitor.shuffled(db,work,student):
            data={**data,"answers":monitor.canonical(work,student,data["answers"])}
        revision = student.get("revisionNumber", 0)
        require(
            data.get("revisionNumber", None if rule else revision) == revision,
            "Ответы изменились на другом устройстве. Обновите страницу.",
            409,
        )
        require(work["status"] == "active", "Учитель завершил работу. Новые ответы не принимаются.", 409)
        require(not homework.blocked(rule),
                "Срок домашнего задания истёк. Обратитесь к преподавателю.",409)
        require(not student["submittedAt"], "Работа уже сдана. Обновите страницу.", 409)
        answers = data.get("answers", student["answers"])
        require(isinstance(answers, list) and len(answers) == len(questions), "Проверьте количество ответов.")
        for i, (q, answer) in enumerate(zip(questions, answers)):
            require(
                isinstance(answer, str) and len(answer) <= 4000 and "\x00" not in answer,
                f"Ответ {i + 1} должен содержать не более 4000 символов.",
            )
            if q["type"] in ("multi", "match","order") and answer:
                indices(q,answer)
            if q["type"]=="gaps" and answer:
                gap_answers(q,answer)
            if q["type"]=="correction":
                require(len(answer)<=500,f"Ответ {i+1}: не более 500 символов.")
            if submit:
                require(answer_complete(q,answer),f"Вопрос {i+1}. Заполните все части ответа.")
            if q["type"] in ("choice", "tf") and answer:
                require(answer in q["options"], f"Выберите один из вариантов в вопросе {i + 1}.")
            if answer != student["answers"][i]:
                student["grades"][i] = auto_grade(q, answer)
        student["answers"] = answers
        student["revisionNumber"] = revision + 1
        if submit:
            require(all(answer.strip() for answer in answers), "Ответьте на все вопросы перед сдачей работы.")
            student["submittedAt"] = now()
            monitor.submitted(db,work,student)
    mark_presence(student, work, ngrok)
    store_student(db, student)
    if submit:
        try:
            profiles.auto_link(db,work,student)
        except knowledge.KnowledgeError as exc:
            raise Problem(str(exc),exc.status) from None
    return student_view(work, student, db)


class Handler(BaseHTTPRequestHandler):
    remote_student = False
    server_version = "Pulse/1"
    sys_version = ""
    timeout = 20

    def log_request(self, *args):
        # Never print pupils' invitation codes to the console.
        pass

    def log_message(self, *args):
        pass

    def respond(self, content, status=200, mime="application/json; charset=utf-8", filename=None,
                cache="no-store", etag=None):
        binary = content if isinstance(content, bytes) else encode(content).encode("utf-8")
        # The browser already holds this version of a program file: send headers only.
        if etag and etag in [x.strip() for x in self.headers.get("If-None-Match", "").split(",")]:
            status, binary = 304, b""
        meter = getattr(self, "request_meter", None)
        compressed = False
        # Standard negotiated gzip substantially reduces repeated 100-question payloads.
        if meter is not None and len(binary) >= 1024 and self.accepts_gzip() and (
            mime.startswith(("text/", "application/json", "image/svg"))):
            packed = gzip.compress(binary, compresslevel=5)
            if len(packed) < len(binary):
                binary, compressed = packed, True
        if meter is not None:
            meter.record(0 if self.command == "HEAD" else len(binary),self.meter_run,
                         self.meter_actor,self.meter_saved and status==200)
        self.send_response(status)
        if meter is not None:
            self.send_header("Vary", "Accept-Encoding")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Type", mime)
        if filename:
            fallback = "Pulse_report.zip" if mime == "application/zip" else "Pulse_report.pdf"
            self.send_header("Content-Disposition", f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename, safe='')}")
        elif mime == "application/zip":
            self.send_header("Content-Disposition", 'attachment; filename="Pulse.zip"')
        self.send_header("Content-Length", str(len(binary)))
        self.send_header("Cache-Control", cache)
        if etag:
            self.send_header("ETag", etag)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(), microphone=(self), geolocation=()")
        policy = (
            "default-src 'self'; base-uri 'none'; form-action 'self'; "
            "object-src 'none'; img-src 'self' data: blob:; font-src 'self' data:; "
            "style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; media-src 'self' blob:"
        )
        if self.path.split("?")[0] in ("/ocr/worker.min.js", "/ocr/pdf.worker.js"):
            policy = policy.replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';")
        if not PREVIEW:
            policy += "; frame-ancestors 'none'"
            self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", policy)
        for cookie in self.cookies:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(binary)

    def respond_sound(self, sound):
        # The browser may keep its own copy, but must ask every time: sign-in is checked first,
        # and an unchanged recording is then answered with 304 and no sound bytes.
        self.respond(sound.data, mime=sound.mime, cache="private, no-cache",
                     etag='W/"' + hashlib.sha256(sound.data).hexdigest()[:24] + '"')

    def accepts_gzip(self):
        for item in self.headers.get("Accept-Encoding", "").lower().split(","):
            fields = item.strip().split(";")
            if fields[0].strip() != "gzip":
                continue
            for option in fields[1:]:
                key, _, val = option.strip().partition("=")
                if key.strip() == "q":
                    try:
                        return 0 < float(val) <= 1
                    except ValueError:
                        return False
            return True
        return False

    def serve_static(self, path):
        require(self.command in ("GET", "HEAD"), "Метод не поддерживается.", 405)
        decoded = unquote(path)
        require(
            "\\" not in decoded and ".." not in decoded.split("/") and "\x00" not in decoded,
            "Страница не найдена.",
            404,
        )
        candidate = (PUBLIC / decoded.lstrip("/")).resolve()
        require(candidate.is_relative_to(PUBLIC), "Страница не найдена.", 404)
        if not candidate.is_file():
            require(not candidate.suffix, "Страница не найдена.", 404)
            candidate = PUBLIC / "index.html"
        require(candidate.is_file(), "Файл не найден.", 404)
        mime = {
            ".js": "text/javascript",
            ".css": "text/css",
            ".html": "text/html; charset=utf-8",
            ".wasm": "application/wasm",
            ".gz": "application/gzip",
            ".woff2": "font/woff2",
            ".zip": "application/zip",
            ".svg": "image/svg+xml",
        }
        content = candidate.read_bytes()
        # Only program files reach this point; pupil data and API answers stay "no-store".
        # Fonts never change. Everything else is re-checked every time, so updates show at once.
        self.respond(
            content,
            cache="max-age=604800" if candidate.suffix == ".woff2" else "no-cache",
            etag='W/"' + hashlib.sha256(content).hexdigest()[:24] + '"',
            mime=mime.get(candidate.suffix)
            or mimetypes.guess_type(candidate.name)[0]
            or "application/octet-stream",
        )

    def cookie(self, name):
        jar = SimpleCookie()
        try:
            jar.load(self.headers.get("Cookie", ""))
        except CookieError:
            return ""
        return jar[name].value if name in jar else ""

    def set_cookie(self, name, value, *, path="/api/", ttl=COOKIE_TTL):
        proxied_tls = PREVIEW and (
            self.headers.get("X-Forwarded-Proto") == "https"
            or self.headers.get("Host", "") == os.getenv("CODEX_PREVIEW_HOST")
        )
        flags = "SameSite=None; Secure; Partitioned" if proxied_tls else "SameSite=Lax"
        if self.remote_student:
            flags = "SameSite=Lax; Secure"
        if name == "pulse_teacher" and value != "signedout":
            ttl = 8 * 3600
        self.cookies.append(f"{name}={value}; Path={path}; Max-Age={ttl}; HttpOnly; {flags}")

    def require_pupil(self, db, code):
        """Only a signed-in pupil may use the sound encoder, and not too often."""
        token_hash = digest(self.cookie("pulse_" + code))
        require(db.execute("SELECT 1 FROM sessions JOIN students ON students.id=sessions.student "
                           "JOIN works ON works.id=students.work WHERE works.code=? AND sessions.token_hash=? "
                           "AND sessions.expires>?", (code, token_hash, int(time.time()))).fetchone(),
                "Сначала войдите в работу.", 401)
        check_attempts(("voice", token_hash), 10, 60)

    def session(self, db, student=None, code=None, ttl=None):
        if code:
            name, path = "pulse_" + code, f"/api/join/{code}"
        else:
            name, path = "pulse_teacher", "/api/"
        db.execute(
            "DELETE FROM sessions WHERE token_hash=? OR expires < ?",
            (digest(self.cookie(name)), int(time.time())),
        )
        token = secrets.token_urlsafe(32)
        ttl = ttl or (COOKIE_TTL if student else 8 * 3600)
        db.execute("INSERT INTO sessions VALUES (?,?,?)",(digest(token),student,int(time.time())+ttl))
        self.set_cookie(name,token,path=path,ttl=ttl)
        return digest(token)

    def teacher(self, db):
        return bool(
            db.execute(
                "SELECT 1 FROM sessions WHERE student IS NULL AND token_hash=? AND expires>?",
                (digest(self.cookie("pulse_teacher")), int(time.time())),
            ).fetchone()
        )

    def require_teacher(self, db):
        require(self.teacher(db), "Войдите в кабинет учителя.", 401)

    def profile(self, db, authorized=True):
        return dict(
            teacher=authorized,
            name=setting(db, "name") if authorized else "Учитель",
            urls=URLS if authorized and not PREVIEW and not LESSON else [],
            preview=PREVIEW,
            remote=bool(LESSON),
        )

    def teacher_route(self, db, action, data):
        if self.command == "GET" and action == "session":
            authorized = self.teacher(db)
            if PREVIEW and not authorized and self.cookie("pulse_teacher") != "signedout":
                self.session(db)
                set_setting(db, "local_login_used", "1")
                authorized = True
            return self.profile(db, authorized)
        if self.command == "POST" and action == "login":
            password = data.get("password")
            check_attempts(("teacher", self.client_address[0]), 10)
            require(
                isinstance(password, str)
                and len(password) <= 128
                and verify(password, setting(db, "password")),
                "Неверный пароль.",
                401,
            )
            self.session(db)
            set_setting(db, "local_login_used", "1")
            return self.profile(db)
        if self.command == "POST" and action == "logout":
            db.execute("DELETE FROM sessions WHERE token_hash=?", (digest(self.cookie("pulse_teacher")),))
            self.set_cookie("pulse_teacher", "signedout")
            return {"ok": True}
        if self.command == "POST" and action == "settings":
            self.require_teacher(db)
            name = text(data.get("name", setting(db, "name")), 80, "Имя")
            set_setting(db, "name", name)
            if data.get("password") not in ("", None):
                password = data["password"]
                require(
                    isinstance(password, str) and 8 <= len(password) <= 128 and password.strip(),
                    "Пароль должен содержать от 8 до 128 символов.",
                )
                set_setting(db, "password", password_hash(password))
                db.execute("DELETE FROM sessions WHERE student IS NULL")
                self.session(db)
                password_note(
                    "Пароль изменён в личном кабинете. Для сброса выполните python server.py --reset-password"
                )
            return self.profile(db)
        raise Problem("Страница не найдена.", 404)

    def work_route(self, db, path, data):
        self.require_teacher(db)
        method = self.command
        if path[0] == "trash":
            if len(path)==1 and method=="GET":
                return work_trash.listing(db,DATA,work_by_id)
            if len(path)==4 and path[1]=="media" and path[3]=="restore" and method=="POST":
                item=db.execute("SELECT * FROM removed_media WHERE id=?",(path[2],)).fetchone()
                require(item,"Копия не найдена.",404)
                work=work_by_id(db,item["work_id"])
                require(not work_trash.contains(db,work["id"]),"Сначала восстановите работу из корзины.",409)
                try:work_trash.restore_media(db,work,item,DATA,now())
                except audio.AudioError as exc:raise Problem(str(exc),exc.status) from None
                return {"ok":True}
            if len(path)==3 and method=="POST":
                work=work_by_id(db,path[1])
                require(work_trash.contains(db,work["id"]),"Работа не в корзине.",409)
                if path[2]=="restore":
                    work_trash.restore(db,work,now());return {"ok":True}
                if path[2]=="purge":
                    require(type(data.get("confirm")) is bool and type(data.get("questions")) is int and type(data.get("students")) is int and data=={**work_trash.summary(work),"confirm":True},"Подтвердите название, число вопросов и учеников заново.",409)
                    # Durable recovery copies protect against a partial filesystem failure.
                    work_trash.save_audio(db,work,DATA,None,now(),remove=False)
                    db.execute("BEGIN IMMEDIATE")
                    require(work_trash.contains(db,work["id"]),"Работа уже восстановлена. Удаление отменено.",409)
                    require(work_trash.summary(work_by_id(db,work["id"]))==work_trash.summary(work),"Данные изменились. Подтвердите удаление заново.",409)
                    with audio.SAVE_LOCK:audio.remove(DATA,work["id"])
                    work_trash.log(db,work,"work_purged",now())
                    db.execute("DELETE FROM works WHERE id=?",(work["id"],))
                    return {"ok":True}
            raise Problem("Страница не найдена.",404)
        if path==["bank"] and method=="POST":
            import question_bank
            return question_bank.route(db,data,require,text,question,work_spec,create_work)
        if path[0]=="journal":
            try:
                return journal.route(db,path,method,data,now())
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
        if path[0]=="homework":
            try:
                if path==["homework"] and method=="GET":
                    return {"rows":cabinet.homework_list(db)}
                if len(path)==3:
                    pid,wid=path[1:]
                    knowledge.profile(db,pid)
                    require(cabinet.assigned(db,wid,pid),"Сначала назначьте работу ученику.",404)
                    w=from_work(db.execute("SELECT * FROM works WHERE id=?",(wid,)).fetchone())
                    st=cabinet.attempt(db,wid,pid)
                    if method=="PATCH":
                        r=homework.settings(db,wid,pid,w,st,data)
                        return {"homework":homework.summary(db,w,r,st,True)}
                    if method=="GET":
                        r=homework.rule(db,wid,pid)
                        require(r,"Домашнее задание не найдено.",404)
                        return {"homework":homework.summary(db,w,r,st,True),"questions":w["questions"],
                                "archives":homework.archive(db,st)}
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
            raise Problem("Страница не найдена.",404)
        if path[0]=="assignments" and len(path)==2:
            pid=path[1]
            try:
                if method=="GET":
                    result=cabinet.manage(db,pid)
                    result["cabinetUrl"]=LESSON.origin+"/cabinet" if LESSON and LESSON.state=="ready" and LESSON.origin else ""
                    return result
                require(set(data)=={"workId"} and isinstance(data["workId"],str),"Выберите работу.")
                if method=="POST":return cabinet.add(db,pid,data["workId"],now())
                if method=="DELETE":return cabinet.remove(db,pid,data["workId"])
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
            raise Problem("Страница не найдена.",404)
        if path[0] == "smart":
            try:
                if path == ["smart","status"] and method == "GET":
                    return smart.api_status()
                if len(path)==3:
                    wid,action=path[1:]
                    work=work_by_id(db,wid)
                    if action=="queue" and method=="GET":
                        return {"rows":smart.queue(work,True),"history":smart.history(db,work)}
                    if action=="settings" and method=="PATCH":
                        require(not work["students"] and work["status"]=="draft",
                                "Настройки письменных ответов можно менять в черновике без участников.",409)
                        require(data.get("updatedAt")==work["updatedAt"],"Работа изменилась. Обновите страницу.",409)
                        rows=data.get("questions")
                        require(isinstance(rows,list) and len(rows)<=100,"Проверьте настройки.")
                        seen=set()
                        for row in rows:
                            require(isinstance(row,dict) and set(row)<={"index","grading","alternatives"}
                                    and type(row.get("index")) is int and 0<=row["index"]<len(work["questions"])
                                    and row["index"] not in seen,"Неверный индекс вопроса.")
                            i=row["index"];seen.add(i);q=work["questions"][i]
                            require(q["type"] in smart.TYPES,"Настройки только для письменных ответов.")
                            q["grading"]=row.get("grading")
                            if "alternatives" in row and q["type"] in ("short","blank"):
                                q["alternatives"]=row["alternatives"]
                        spec=work_spec({**work,"questions":work["questions"]})
                        db.execute("UPDATE works SET updated=?,spec=? WHERE id=?",(now(),encode(spec),wid))
                        return work_by_id(db,wid)
                    if action=="prepare" and method=="POST":
                        return {"report":smart.prepare(db,work,data,now())}
                    if action=="preview" and method=="POST":
                        _,results,_=smart.validate_result(db,work,data.get("text"))
                        return {"results":results}
                    if action=="apply" and method=="POST":
                        return smart.apply(db,work,data,now(),store_student)
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
            raise Problem("Страница не найдена.",404)
        if path[0] == "adaptive":
            try:
                if path == ["adaptive", "export"] and method == "POST":
                    return adaptive.export(db, data, dt.datetime.now(dt.timezone.utc))
                if len(path)==3 and path[1]=="profiles" and method=="GET":
                    return adaptive.list_exports(db,path[2])
                if path in (["adaptive","import-preview"],["adaptive","import"]) and method=="POST":
                    def create_assigned(db,spec):
                        wid=create_work(db,spec)
                        cabinet.add(db,data["profileId"],wid,now())
                        return wid
                    return adaptive.import_draft(db,data,path[-1]=="import-preview",import_test,work_spec,create_assigned)
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
            raise Problem("Страница не найдена.",404)
        if path[0] == "knowledge":
            try:
                if len(path)==4 and path[1]=="profiles" and path[3]=="avatar":
                    return avatars.route(db,path[2],method,data)
                if len(path)==4 and path[1]=="profiles" and path[3]=="access":
                    if method=="POST":
                        require(data.get("confirm") is True,"Подтвердите выпуск нового кода.")
                        return profiles.issue(db,path[2],now())
                    if method=="DELETE":
                        require(data.get("confirm") is True,"Подтвердите отключение кода.")
                        return profiles.revoke(db,path[2])
                result=knowledge.route(db,path,method,data)
                if len(path)==3 and path[1]=="profiles" and method=="GET":
                    result["journal"]=journal.profile_summary(db,path[2])
                return result
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
        if path == ["demos"] and method == "DELETE":
            # Examples also go to the trash; never remove an actual pupil's records.
            ids=[r[0] for r in db.execute("SELECT id FROM works WHERE demo=1 AND NOT EXISTS (SELECT 1 FROM students WHERE work=works.id AND demo=0)")]
            for wid in ids:work_trash.move(db,work_by_id(db,wid),now())
            return {"ok": True}
        if path in (["works", "import-preview"], ["works", "import"]) and method == "POST":
            require(set(data) <= {"text", "reviewed"}, "Неверные параметры импорта.")
            preview = path[-1] == "import-preview"
            spec, warnings = import_test(data.get("text"), False if preview else data.get("reviewed", False))
            if preview:
                return {"work": spec, "warnings": warnings, "scriptsAdded": len(spec.get("audioScripts", []))}
            # Import creates only a new draft; no existing work is updated.
            wid = create_work(db, spec)
            return {"id": wid, "warnings": warnings, "scriptsAdded": len(spec.get("audioScripts", []))}
        if path == ["works"]:
            if method == "GET":
                ids = db.execute("SELECT id FROM works ORDER BY created DESC, rowid DESC")
                participation = teacher_participation(db)
                # A deadline set for any pupil marks the work as homework in the teacher's list.
                assigned = {row[0] for row in db.execute("SELECT DISTINCT work_id FROM homework_rules")}
                return {"works": [
                    {**work_by_id(db, row[0]), "participation": participation.get(row[0], {"dates": [], "participants": []}),
                     **({"hasHomework": True} if row[0] in assigned else {}),
                     **({"hasAudio": True} if audio.numbers(DATA, row[0]) else {})}
                    for row in ids
                ]}
            if method == "POST":
                wid = create_work(db, work_spec(data))
                return work_by_id(db, wid)
        if path[0] == "works" and len(path) >= 2:
            wid = path[1]
            work = work_by_id(db, wid)
            require(not work_trash.contains(db,wid) or method=="GET", "Сначала восстановите работу из корзины.",409)
            if len(path) == 3 and path[2] == "listening-review" and method == "PATCH":
                require(not work.get("demo"), "Выберите свою работу.", 404)
                stored = json.loads(db.execute("SELECT spec FROM works WHERE id=?", (wid,)).fetchone()[0])
                # Metadata-only operation; never replace questions or touch student rows.
                if set(data) == {"text"}:
                    incoming, _ = import_test(data["text"], reviewed=True)
                    old_questions = stored["questions"]
                    require(len(incoming["questions"]) == len(old_questions), "Число вопросов отличается.")
                    def identity(q):
                        return {k:q.get(k) for k in ("type","prompt","instruction","options","answer","left","key","gaps","points")}
                    require(all(identity(a)==identity(b) for a,b in zip(old_questions,incoming["questions"])), "Вопросы, порядок, ключи или баллы отличаются. Выберите JSON этой работы.")
                    old_scripts = {s["number"]:s for s in stored.get("audioScripts",[])}
                    for entry in incoming.get("audioScripts",[]):
                        require(entry["number"] in old_scripts and old_scripts[entry["number"]]["text"]==entry["text"], "Номер или текст скрипта отличается. Данные не изменены.")
                        if "hideWords" in entry:
                            old_scripts[entry["number"]]["hideWords"] = entry["hideWords"]
                    for existing, new in zip(old_questions,incoming["questions"]):
                        if "evidence" in new:
                            existing["evidence"] = new["evidence"]
                else:
                    require(set(data)=={"questionIndex","evidence"}, "Нужны номер вопроса и evidence.")
                    index = data["questionIndex"]
                    require(type(index) is int and 0 <= index < len(stored["questions"]), "Неверный номер вопроса.")
                    if data["evidence"] is None:
                        stored["questions"][index].pop("evidence",None)
                    else:
                        try: stored["questions"][index]["evidence"] = audio_scripts.validate_evidence(data["evidence"])
                        except audio_scripts.ScriptError as exc: raise Problem(str(exc)) from None
                warnings = audio_scripts.evidence_warnings(stored)
                db.execute("UPDATE works SET spec=? WHERE id=?", (encode(stored),wid))
                return {"ok":True,"warnings":warnings}
            if len(path) == 3 and path[2] == "audio-scripts":
                require(not work.get("demo"), "Выберите свою работу.", 404)
                if method == "GET":
                    return {"audioScripts": work.get("audioScripts", []), "open": bool(work.get("audioScriptsOpen"))}
                require(method in ("PATCH", "DELETE"), "Метод не поддерживается.", 405)
                stored = json.loads(db.execute("SELECT spec FROM works WHERE id=?", (wid,)).fetchone()[0])
                if method == "PATCH" and set(data) == {"open"}:
                    require(type(data["open"]) is bool, "Неверная настройка доступа.")
                    require(not data["open"] or stored.get("audioScripts"), "Сначала добавьте скрипт.")
                    stored["audioScriptsOpen"] = data["open"]
                else:
                    require(set(data) == {"number"} if method == "DELETE" else
                            ("number" in data and set(data) <= {"number","text","vocabulary","hideWords"} and len(data)>1),
                            "Нужны номер записи и текст или словарь.")
                    number = data.get("number")
                    require(type(number) is int and 0 <= number <= audio_scripts.MAX_NUMBER, "Неверный номер записи.")
                    previous = next((entry for entry in stored.get("audioScripts", []) if entry["number"] == number), None)
                    scripts = [entry for entry in stored.get("audioScripts", []) if entry["number"] != number]
                    if method == "DELETE" and previous:
                        work_trash.save_script(db,work,previous,now())
                    if method == "PATCH":
                        require(previous is not None or "text" in data, "Сначала добавьте скрипт.")
                        scripts.append({**(previous or {}), **data})
                        if previous and "text" in data and data["text"] != previous["text"]:
                            for q in stored["questions"]:
                                e=q.get("evidence")
                                if e and e["audioScriptNumber"]==number:
                                    e.pop("occurrence",None)
                    stored["audioScripts"] = script_fields({"audioScripts": scripts})["audioScripts"]
                    if not scripts:
                        stored["audioScriptsOpen"] = False
                db.execute("UPDATE works SET spec=?,updated=? WHERE id=?", (encode(stored),now(),wid))
                return {"audioScripts": stored.get("audioScripts", []), "open": bool(stored.get("audioScriptsOpen"))}
            if len(path)==3 and path[2]=="resume" and method=="POST":
                return monitor.resume(db,work,data)
            if len(path)==3 and path[2]=="finish" and method in ("GET","POST"):
                return finish_test(db,work,data if method=="POST" else None)
            if len(path) == 3 and path[2] in ("remediation-preview", "remediation") and method == "POST":
                return remediation_request(db, work, data, path[2] == "remediation")
            if len(path) == 4 and path[2] == "chat" and method in ("POST","PATCH"):
                student=next((x for x in work["students"] if x["id"]==path[3] and not x.get("demo")),None)
                require(student,"Ученик не найден.",404)
                if method == "PATCH":
                    return chat.read(db,student["id"],data,True)
                return chat.add(db,work,student,data,True)
            if len(path) == 5 and path[2] == "chat" and method in ("GET","POST"):
                student=next((x for x in work["students"] if x["id"]==path[3] and not x.get("demo")),None)
                require(student,"Ученик не найден.",404)
                if method == "GET":
                    return chat.voice(db,student["id"],path[4])
                require(path[4] == "voice" and isinstance(data,chat.Voice),"Страница не найдена.",404)
                return chat.add(db,work,student,data,True)
            if len(path) == 4 and path[2] == "students" and method == "PATCH":
                return grade_student(db, work, path[3], data)
            if len(path) == 2:
                if method == "GET":
                    threads=chat.overview(db,work)
                    return {**monitor.teacher(db,work),**({"chat":threads} if threads else {}),
                            **({"listening":True} if audio.numbers(DATA,wid) else {})}
                if method == "DELETE":
                    work_trash.move(db,work,now())
                    return {"ok": True, "trashed": True}
                if method == "PATCH" and set(data) == {"kind"}:
                    # Changing only the label must not touch dates, pupils, status or questions.
                    stored = json.loads(db.execute("SELECT spec FROM works WHERE id=?", (wid,)).fetchone()[0])
                    stored.pop("kind", None)
                    stored.update(work_kind(data))
                    db.execute("UPDATE works SET spec=? WHERE id=?", (encode(stored), wid))
                    return work_by_id(db, wid)
                if method == "PATCH":
                    changes = {k: v for k, v in data.items() if k in WORK_KEYS}
                    if isinstance(changes.get("audioScripts"), list):
                        prior = {entry["number"]: entry for entry in work.get("audioScripts", [])}
                        changes["audioScripts"] = [
                            {**{k:v for k,v in prior.get(entry.get("number") if type(entry.get("number")) is int else None,{}).items() if k in ("vocabulary","hideWords")}, **entry}
                            if isinstance(entry, dict) else entry
                            for entry in changes["audioScripts"]
                        ]
                    spec = work_spec({**work, **changes})
                    control_changed = 'control' in changes and monitor.settings(work.get('control',{}))!=spec.get('control')
                    if control_changed:
                        require(data.get('expectedControlRevision',monitor.revision(db,work))==monitor.revision(db,work),
                                'Режим уже изменён. Откройте настройки заново.',409)
                        require(data.get('controlCounts',monitor.counts(work))==monitor.counts(work),
                                'Число участников изменилось. Проверьте его и сохраните ещё раз.',409)
                    if 'showResults' not in changes or changes.get('showResults')==work['showResults']:
                        spec['showResults']=work['showResults']
                    if spec["status"]=="closed":monitor.close(db,work)
                    if "practiceEnabled" in work:
                        spec["practiceEnabled"]=work["practiceEnabled"]
                    if work["students"]:
                        require(
                            [{k:v for k,v in q.items() if k not in ("studentTip","evidence")} for q in spec["questions"]]
                            == [{k:v for k,v in q.items() if k not in ("studentTip","evidence")} for q in work["questions"]],
                            "Уже есть участники. Создайте копию, чтобы изменить вопросы.",
                            409,
                        )
                        require(
                            spec["status"] != "draft", "Работу с участниками нельзя вернуть в черновики.", 409
                        )
                    if control_changed:
                        monitor.change(db,work,spec['control'])
                        work_trash.log(db,work,'control_changed',now(),details=dict(before=monitor.settings(work.get('control',{})),after=spec['control'],**monitor.counts(work)))
                    db.execute("UPDATE works SET updated=?, spec=? WHERE id=?", (now(), encode(spec), wid))
                    return work_by_id(db, wid)
        raise Problem("Страница не найдена.", 404)

    def cabinet_owner(self,db):
        return cabinet.owner(db,self.cookie("pulse_cabinet"))

    def cabinet_route(self,db,path,data):
        action=path[1:] or ["session"]
        try:
            if action==["login"] and self.command=="POST":
                require(set(data)=={"profileCode"},"Введите персональный код.")
                ip=self.client_address[0]
                if self.remote_student:
                    addr=self.proxy_last("X-Forwarded-For" if LESSON.provider=="ngrok" else "CF-Connecting-IP")
                    try:ip=str(ipaddress.ip_address(addr))
                    except ValueError:pass
                check_attempts(("profile-ip",ip),60)
                check_attempts(("cabinet-global",),500)
                p=profiles.authenticate(db,data["profileCode"])
                token=cabinet.start(db,p["id"],digest(self.cookie("pulse_cabinet")))
                self.set_cookie("pulse_cabinet",token,path="/",ttl=cabinet.TTL)
                self.meter_actor="p"+p["id"]
                return cabinet.dashboard(db,p["id"])
            if self.request_meter:
                actor=self.cabinet_owner(db)
                if actor:self.meter_actor="p"+actor
            if action==["logout"] and self.command=="POST":
                cabinet.end(db,digest(self.cookie("pulse_cabinet")))
                self.set_cookie("pulse_cabinet","",path="/",ttl=0)
                return {"ok":True}
            pid=self.cabinet_owner(db)
            require(pid,"Войдите в личный кабинет ученика.",401)
            if action==["session"] and self.command=="GET":
                return cabinet.dashboard(db,pid)
            if action in (["open"],["retry"]) and self.command=="POST":
                retry=action==["retry"]
                require(set(data)==({"workId","attemptNumber"} if retry else {"workId"}) and isinstance(data["workId"],str),"Выберите работу.")
                wid=data["workId"]
                require(not work_trash.contains(db,wid),"Работа недоступна.",404)
                cabinet.ensure(db,wid,pid)
                w=from_work(db.execute("SELECT * FROM works WHERE id=?",(wid,)).fetchone())
                require(w["status"]!="draft","Учитель ещё не открыл работу.",404)
                existing=cabinet.attempt(db,wid,pid)
                rule=homework.rule(db,wid,pid)
                if retry:
                    student=homework.retry(db,w,existing,rule,data["attemptNumber"],now())
                    mark_presence(student,w,self.is_ngrok())
                    store_student(db,student)
                else:
                    require(not homework.blocked(rule) or (existing and existing.get("submittedAt")),
                            "Срок домашнего задания истёк. Обратитесь к преподавателю.",409)
                    student=profiles.get_attempt(db,w,knowledge.profile(db,pid),new_student,mark_presence,store_student,self.is_ngrok())
                monitor.freeze(db,w,student)
                if retry:
                    db.execute('DELETE FROM pulse_control WHERE student=?',(student['id'],))
                token_hash=self.session(db,student["id"],w["code"],ttl=cabinet.TTL)
                db.execute("INSERT INTO cabinet_launches VALUES (?,?)",(token_hash,digest(self.cookie("pulse_cabinet"))))
                return {"url":"/join/"+w["code"]+"?cabinet=1"}
            raise Problem("Страница не найдена.",404)
        except knowledge.KnowledgeError as exc:
            raise Problem(str(exc),exc.status) from None

    def join_route(self, db, path, data, cabinet_only=False):
        code = path[1]
        work = work_by_code(db, code)
        cookie_name = "pulse_" + code
        token_hash = digest(self.cookie(cookie_name))
        private=cabinet.private(db,work["id"])
        pid=self.cabinet_owner(db)
        exclusive=private or cabinet_only
        if exclusive:
            require(pid and cabinet.allowed(db,work["id"],pid),
                    "Войдите в кабинет ученика, чтобы открыть назначенную работу.",403)
            require(path[2:]!=["login"],"Откройте работу из личного кабинета.",403)
        if path[2:] == ["logout"] and self.command == "POST":
            db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
            self.set_cookie(cookie_name, "", ttl=0, path=f"/api/join/{code}")
            return {"ok": True}
        if path[2:] == ["login"] and self.command == "POST":
            if "profileCode" in data:
                require(set(data)=={"profileCode"},"Используйте персональный код отдельно от имени и ПИН.")
                ip=self.client_address[0]
                if self.remote_student:
                    forwarded=(self.proxy_last("X-Forwarded-For") if LESSON.provider=="ngrok"
                               else self.proxy_last("CF-Connecting-IP"))
                    try:ip=str(ipaddress.ip_address(forwarded))
                    except ValueError:pass
                check_attempts(("profile-ip",ip),60)
                check_attempts(("profile-work",code),240)
                try:
                    profile=profiles.authenticate(db,data["profileCode"])
                    student=profiles.get_attempt(db,work,profile,new_student,mark_presence,store_student,self.is_ngrok())
                except knowledge.KnowledgeError as exc:
                    raise Problem(str(exc),exc.status) from None
                monitor.freeze(db,work,student)
                self.session(db,student["id"],code)
                return student_view(work,student,db)
            name = text(data.get("name"), 80, "Имя")
            require(len(name) >= 2, "Укажите имя длиной от 2 до 80 символов.")
            pin = data.get("pin")
            require(
                isinstance(pin, str) and re.fullmatch(r"[0-9]{4,8}", pin),
                "ПИН-код должен содержать от 4 до 8 цифр.",
            )
            key = identity(name)
            ip = self.client_address[0]
            if self.remote_student:
                # Each provider appends or sets its own address. Never trust a
                # Cloudflare header supplied by a client on an ngrok tunnel.
                forwarded = (self.proxy_last("X-Forwarded-For") if LESSON.provider == "ngrok"
                             else self.proxy_last("CF-Connecting-IP"))
                try:
                    ip = str(ipaddress.ip_address(forwarded))
                except ValueError:
                    pass
                check_attempts(("account", code, key), 12)
                check_attempts(("class", code), 240)
            check_attempts(("student", code, key, ip), 10)
            check_attempts(("register", code, ip), 180)
            row = db.execute(
                "SELECT * FROM students WHERE work=? AND name_key=?", (work["id"], key)
            ).fetchone()
            if row:
                require(not row["demo"], "Это имя занято в примере. Укажите имя и фамилию с инициалом.", 409)
                require(row["pin_hash"] and not profiles.owned(db,row["id"]) and verify(pin,row["pin_hash"]),
                        "Имя занято или введён неверный ПИН-код. Для постоянной карточки используйте персональный код.",401)
                student = json.loads(row["state"])
                mark_presence(student, work, self.is_ngrok())
                store_student(db, student)
            else:
                require(
                    work["status"] == "active",
                    "Учитель завершил работу. Вход доступен только участникам.",
                    409,
                )
                student = new_student(name, len(work["questions"]))
                mark_presence(student, work, self.is_ngrok())
                insert_student(db, work["id"], student, password_hash(pin))
            self.session(db, student["id"], code)
            return student_view(work, student, db)
        if len(path) == 4 and path[2] == "audio" and self.command == "GET":
            row = db.execute(
                "SELECT students.id FROM students JOIN sessions ON students.id=sessions.student "
                "WHERE students.work=? AND sessions.token_hash=? AND sessions.expires>?",
                (work["id"], token_hash, int(time.time())),
            ).fetchone()
            require(row and work["status"] != "draft" and (not exclusive or profiles.owned(db,row["id"])==pid),
                    "Сначала войдите в работу.", 401)
            try:
                return audio.load(DATA, work["id"], path[3])
            except audio.AudioError as exc:
                raise Problem(str(exc), exc.status) from None
        talk = ((path[2:] == ["chat"] and self.command in ("GET", "POST", "PATCH"))
                or (path[2:] == ["chat", "voice"] and self.command == "POST")
                or (len(path) == 4 and path[2] == "voice" and self.command == "GET"))
        if talk or (len(path) == 2 and self.command in ("GET", "PATCH")):
            row = db.execute(
                "SELECT students.state FROM students JOIN sessions ON students.id=sessions.student "
                "WHERE students.work=? AND sessions.token_hash=? AND sessions.expires>?",
                (work["id"], token_hash, int(time.time())),
            ).fetchone()
            student = json.loads(row["state"]) if row else None
            launched=db.execute("SELECT cabinet_hash FROM cabinet_launches WHERE token_hash=?",(token_hash,)).fetchone()
            if launched and (not pid or launched[0]!=digest(self.cookie("pulse_cabinet"))):
                student=None
            if exclusive and (not student or profiles.owned(db,student["id"])!=pid):
                raise Problem("Откройте работу заново из личного кабинета.",401)
            if talk:
                require(student and work["status"] != "draft", "Сначала войдите в работу.", 401)
                if self.command == "GET":
                    require(chat.is_open(work, student), "Переписка доступна только во время теста.", 409)
                    if path[2] == "voice":
                        return chat.voice(db, student["id"], path[3])
                    return {"messages": chat.thread(db, student["id"])}
                if self.command == "PATCH":
                    require(chat.is_open(work,student),"Переписка доступна только во время теста.",409)
                    return chat.read(db,student["id"],data,False)
                check_attempts(("chat", student["id"]), 20, 60)
                if path[2:] == ["chat", "voice"]:
                    require(isinstance(data, chat.Voice), "Страница не найдена.", 404)
                return chat.add(db, work, student, data, False)
            if self.command == "GET":
                return student_view(work, student, db)
            require(student, "Снова войдите с персональным кодом или по имени и ПИН-коду.", 401)
            return save_answers(db, work, student, data, self.is_ngrok())
        raise Problem("Страница не найдена.", 404)

    def request_body(self, max_length):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise Problem("Неверная длина запроса.") from None
        require(0 <= length <= max_length, "Запрос слишком большой. Размер PDF ограничен 15 МБ.", 413)
        if not length:
            return {}
        require(self.headers.get_content_type() == "application/json", "Ожидается JSON.", 415)
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            # Reject invalid Unicode surrogates, non-finite numbers and excessive nesting.
            encode(data).encode("utf-8")
        except (ValueError, UnicodeError, RecursionError):
            raise Problem("Не удалось прочитать запрос.") from None
        require(isinstance(data, dict))
        return data

    def api(self, path):
        method = self.command
        require(
            self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin"),
            "Откройте сайт напрямую.",
            403,
        )
        origin = self.headers.get("Origin")
        if origin:
            allowed = [self.headers.get("Host", "").lower()]
            if PREVIEW:
                allowed.append(self.headers.get("X-Forwarded-Host", "").lower())
                allowed.append(os.environ.get("CODEX_PREVIEW_HOST", "").lower())
            require(
                origin.lower() in {f"{scheme}://{host}" for scheme in ("http", "https") for host in allowed},
                "Проверьте адрес сайта.",
                403,
            )
        mutate = method in ("POST", "PATCH", "DELETE")
        if not PREVIEW and path[0] not in ("join","cabinet"):
            if path == ["teacher", "session"] and method == "GET" and self.client_address[0] != "127.0.0.1":
                return self.profile(None, False)
            require(
                self.client_address[0] == "127.0.0.1"
                and self.headers.get("Host", "").lower().split(":")[0] in ("localhost", "127.0.0.1")
                and not self.headers.get("X-Forwarded-For"),
                "Кабинет доступен только на компьютере учителя.",
                403,
            )
        if len(path)==3 and path[0]=="smart" and path[2]=="api" and method=="POST":
            # Auth, explicit consent, and snapshot verification before leaving the DB transaction.
            require(not PREVIEW,"API отключён в предпросмотре.",403)
            with database() as db:
                self.require_teacher(db)
                require(smart.api_status()["enabled"],"OpenAI API отключён.",409)
                body=self.request_body(MAX_BODY)
                work=work_by_id(db,path[1])
                try:
                    report=smart.report_for_api(db,work,body)
                except knowledge.KnowledgeError as exc:
                    raise Problem(str(exc),exc.status) from None
            try:
                result=smart.call_api(report)
                with database() as db:
                    self.require_teacher(db)
                    smart.validate_result(db,work_by_id(db,path[1]),result)
                return {"text":result}
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc),exc.status) from None
        if path[0] == "ai":
            with database() as db:
                self.require_teacher(db)
            require(
                not PREVIEW,
                "Для подключения к Ollama запустите English with Antony на Mac. В предпросмотре можно использовать генератор по правилам.",
                403,
            )
            try:
                if method == "GET" and path == ["ai", "models"]:
                    return ai.models()
                if method == "GET" and path == ["ai", "job"]:
                    return AI.status()
                if method == "POST" and len(path) == 2:
                    data = self.request_body(MAX_GENERATE if path[1] in ("generate", "analyze") else 2048)
                    if path[1] == "cancel":
                        return AI.cancel(data.get("id"))
                    if path[1] in ("generate", "analyze", "pull"):
                        return AI.start(path[1], data)
            except ai.Failure as exc:
                raise Problem(str(exc), 422) from None
            raise Problem("Страница не найдена.", 404)
        if path[0] == "tunnel":
            require(LESSON and not PREVIEW, "Для удалённого урока используйте Start.command.", 403)
            with database() as db:
                self.require_teacher(db)
            if path == ["tunnel"] and method == "GET":
                return LESSON.status()
            require(method == "POST", "Метод не поддерживается.", 405)
            body = self.request_body(2048)
            if path==["tunnel","history"]:
                before=body.get("before",0)
                require(type(before) is int and 0<=before<2**63 and LESSON.usage is not None)
                try:
                    history=LESSON.usage.history(LESSON.run_id,before)
                except (sqlite3.Error,OSError):
                    raise Problem("История расхода временно недоступна.",503)
                names={"":"Общие запросы"}
                with database() as db:
                    for item in history["items"]:
                        for rec in item["actors"]:
                            ref=rec.pop("ref")
                            rec["common"]=not ref
                            if ref not in names:
                                if ref.startswith("p"):
                                    r=db.execute("SELECT name FROM knowledge_profiles WHERE id=?",(ref[1:],)).fetchone()
                                    names[ref]=r[0] if r else "Удалённый профиль"
                                else:
                                    r=db.execute("SELECT state FROM students WHERE id=?",(ref[1:],)).fetchone()
                                    names[ref]=(json.loads(r[0])["name"]+" · гость") if r else "Удалённая попытка"
                            rec["name"]=names[ref]
                return history
            if path==["tunnel","economy"]:
                require(type(body.get("enabled")) is bool and LESSON.usage is not None)
                require(LESSON.usage.economy(body["enabled"]),"Не удалось сохранить настройку.",503)
                return LESSON.status()
            if path==["tunnel","switch-cloudflare"]:
                with LESSON.control:
                    require(body.get("confirm") is True and LESSON.provider=="ngrok" and LESSON.run_id
                            and body.get("run")==LESSON.run_id and LESSON.state in ("ready","reconnecting"),
                            "Подключение изменилось. Проверьте текущий статус урока.",409)
                    require(find_agent("cloudflared"),"ngrok оставлен включённым. "+NOT_FOUND,409)
                    LESSON.stop(switching=True)
                    return LESSON.start("cloudflare")
            if path in (["tunnel", "start"], ["tunnel", "start-ngrok"], ["tunnel", "start-cloudflare"]):
                provider = path[1].removeprefix("start-") if path[1] != "start" else body.get("provider", LESSON.provider)
                require(provider in PROVIDERS, "Неизвестный способ подключения.")
                with LESSON.control:
                    require(LESSON.state not in ("starting", "ready", "reconnecting") or LESSON.provider == provider,
                            "Сначала завершите текущий удалённый урок.", 409)
                    return LESSON.start(provider)
            if path == ["tunnel", "stop"]:
                return LESSON.stop()
            if path == ["tunnel", "share"]:
                with LESSON.lock, database() as db:
                    w = work_by_id(db, str(body.get("id", "")))
                    require(not work_trash.contains(db,w["id"]),"Сначала восстановите работу из корзины.",409)
                    require(w["status"] == "active", "Сначала откройте работу.", 409)
                    require(
                        LESSON.state == "ready" and LESSON.origin == body.get("origin"),
                        "Подключение изменилось. Снова откройте приглашение.",
                        409,
                    )
                    if cabinet.private(db,w["id"]):
                        return {"url":LESSON.origin+"/cabinet"}
                    LESSON.grants.add(w["code"])
                    return {"url": LESSON.origin + "/join/" + w["code"]}
            raise Problem("Страница не найдена.", 404)
        if path == ["generate"] and method == "POST":
            with database() as db:
                self.require_teacher(db)
            return run_generator(self.request_body(MAX_GENERATE))
        if path == ["knowledge", "exports"] and method == "POST":
            with database() as db:
                self.require_teacher(db)
                data = self.request_body(16384)
                try:
                    snapshot = progress_reports.prepare(db, data)
                except knowledge.KnowledgeError as exc:
                    raise Problem(str(exc), exc.status) from None
            try:
                return progress_reports.generate(snapshot)
            except knowledge.KnowledgeError as exc:
                raise Problem(str(exc), exc.status) from None
        avatar_upload=len(path)==4 and path[:2]==["knowledge","profiles"] and path[3]=="avatar"
        audio_upload = len(path)==2 and path[0]=="audio"
        if audio_upload and method == "POST":
            # Check the sign-in before accepting a large body.
            with database() as db:
                self.require_teacher(db)
        data = self.request_body(avatars.ENCODED+1024 if avatar_upload else audio.ENCODED+1024 if audio_upload else MAX_BODY) if mutate else {}
        if method == "POST" and len(path) == 5 and path[0] == "works" and path[2] == "chat" and path[4] == "voice":
            with database() as db:
                self.require_teacher(db)
            data = chat.prepare(data)
        # The same upload from a pupil page opened on this computer or in the local network.
        if method == "POST" and len(path) == 4 and path[0] == "join" and path[2:] == ["chat", "voice"]:
            with database() as db:
                self.require_pupil(db, path[1])
            data = chat.prepare(data)
        # A recording upload only reads the database: no write lock while the sound is being compressed.
        with database(write=(mutate and not (audio_upload and method=="POST")) or path == ["teacher", "session"]) as db:
            if path[0] == "audio":
                self.require_teacher(db)
                ids = [row[0] for row in db.execute("SELECT id FROM works WHERE demo=0")]
                if method == "GET" and len(path) == 1:
                    return {"works": {wid: found for wid in ids if (found := audio.numbers(DATA, wid))}}
                require(len(path) in (2, 3) and path[1] in ids, "Работа не найдена.", 404)
                number = path[2] if len(path) == 3 else None
                require(not work_trash.contains(db,path[1]) or method=="GET", "Сначала восстановите работу из корзины.",409)
                try:
                    if method == "GET" and number is not None:
                        return audio.load(DATA, path[1], number)
                    if method == "POST" and number is None:
                        return audio.save(DATA, path[1], data.get("data"), data.get("number"))
                    if method == "DELETE":
                        work_trash.save_audio(db,work_by_id(db,path[1]),DATA,number,now())
                        return {"ok": True}
                except audio.AudioError as exc:
                    raise Problem(str(exc), exc.status) from None
                raise Problem("Метод не поддерживается.", 405)
            if path == ["chat", "unread"] and method == "GET":
                self.require_teacher(db)
                return {"items": [x for x in chat.unread(db) if not work_trash.contains(db, x["work"])]}
            if path[0] == "teacher" and len(path) == 2:
                return self.teacher_route(db, path[1], data)
            if path[0] == "cabinet":
                return self.cabinet_route(db,path,data)
            if path[0] == "join" and len(path) >= 2:
                return self.join_route(db, path, data)
            return self.work_route(db, path, data)

    def is_ngrok(self):
        return bool(self.remote_student and LESSON and getattr(LESSON, "provider", "") == "ngrok")

    def dispatch(self):
        self.cookies = []
        self.request_meter = None
        self.meter_actor = ""
        self.meter_saved = False
        self.meter_run = None
        if self.is_ngrok():
            # Capture this request's meter before a concurrent tunnel stop/switch.
            with LESSON.lock:
                if (LESSON.provider == "ngrok" and self.public_origin_matches()
                        and self.proxy_last("X-Forwarded-Proto").lower() == "https"):
                    self.request_meter = LESSON.usage
                    self.meter_run = LESSON.run_id
        try:
            try:
                path = urlsplit(self.path).path
                if self.remote_student:
                    self.student_only(path)
                elif path.startswith("/api/"):
                    payload = self.api(path[5:].rstrip("/").split("/"))
                    if isinstance(payload, audio.Sound):
                        self.respond_sound(payload)
                    elif isinstance(payload, avatars.Picture):
                        self.respond(payload.data, mime="image/png")
                    elif isinstance(payload, progress_reports.Download):
                        self.respond(payload.data, mime=payload.mime, filename=payload.filename)
                    else:
                        self.respond(payload)
                else:
                    if path=="/cabinet":self.serve_static("/cabinet.html")
                    elif re.fullmatch(r"/join/[a-zA-Z0-9_-]{14}",path) and urlsplit(self.path).query=="cabinet=1":
                        self.serve_static("/pupil.html")
                    else:self.serve_static(path)
            except (Problem,monitor.MonitorError,chat.ChatError) as exc:
                self.cookies = []
                self.respond({"error": str(exc)}, exc.status)
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                return
            except Exception:
                self.cookies = []
                traceback.print_exc()
                self.respond({"error": "Ошибка сервера. Повторите запрос."}, HTTPStatus.INTERNAL_SERVER_ERROR)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    do_GET = do_POST = do_PATCH = do_DELETE = do_HEAD = dispatch


class StudentHandler(Handler):
    """Different listening socket and dispatch tree. Never forwards to the dashboard."""

    remote_student = True
    files = {"/pupil.js", "/style.css", "/student.css", "/pulse.svg", "/cabinet.css", "/cabinet.js", "/advanced-formats.js", "/advanced-formats.css"} | {
        "/" + f.name for f in PUBLIC.glob("*.woff2")
    }

    def proxy_last(self, name):
        return ",".join(self.headers.get_all(name, [])).split(",")[-1].strip()

    def public_origin_matches(self):
        return bool(LESSON.origin and self.headers.get("Host", "").lower() == urlsplit(LESSON.origin).netloc)

    def student_only(self, path):
        request = self.command
        require(
            self.proxy_last("X-Forwarded-Proto").lower() == "https",
            "Откройте ссылку HTTPS, которую дал учитель.",
            403,
        )
        require(self.public_origin_matches(), "Адрес урока изменился или урок завершён.", 403)
        if request == "GET" and path == LESSON.probe and LESSON.proof:
            return self.respond(LESSON.proof, mime="text/plain")
        if path in self.files and request in ("GET", "HEAD") and LESSON.origin:
            return self.serve_static(path)
        if path=="/cabinet":
            require(request in ("GET","HEAD") and LESSON.state=="ready","Кабинет недоступен.",404)
            return self.serve_static("/cabinet.html")
        if path in ("/api/cabinet/session","/api/cabinet/login","/api/cabinet/logout","/api/cabinet/open","/api/cabinet/retry"):
            require((request=="GET" and path.endswith("/session")) or (request=="POST" and not path.endswith("/session")),"Страница недоступна.",404)
            if request=="POST":
                require(self.headers.get("Origin","").lower()==LESSON.origin and self.headers.get("Sec-Fetch-Site","same-origin")=="same-origin",
                        "Откройте ссылку непосредственно в браузере.",403)
            body=self.request_body(4096) if request=="POST" else {}
            with LESSON.lock:
                require(LESSON.state=="ready" and self.public_origin_matches(),"Урок завершён.",403)
                if request=="POST":require(self.headers.get("Origin","").lower()==LESSON.origin,"Адрес урока изменился.",403)
                with database(write=request=="POST") as db:
                    result=self.cabinet_route(db,path[5:].split("/"),body)
            return self.respond(result)
        match = re.fullmatch(r"(/api)?/join/([a-zA-Z0-9_-]{14})(/(?:login|logout|chat|chat/voice|voice/[0-9]{1,12}|audio/[0-9]{1,6}))?", path)
        require(match, "Страница недоступна.", 404)
        api, code, suffix = match.groups()
        # A current cabin session may access just its explicitly assigned or owned work,
        # independently of public invitation grants. Check again under the write lock.
        def cabin_allowed(db):
            row=db.execute("SELECT id FROM works WHERE code=? AND demo=0",(code,)).fetchone()
            return bool(row and LESSON.state=="ready" and cabinet.allowed(db,row[0],self.cabinet_owner(db)))
        with database() as db:
            row=db.execute("SELECT id FROM works WHERE code=?",(code,)).fetchone()
            require(row and not work_trash.contains(db,row[0]),"Работа недоступна.",404)
            require(code in LESSON.grants or cabin_allowed(db),"Приглашение недействительно.",404)
        if not api:
            require(request in ("GET", "HEAD") and not suffix, "Страница недоступна.", 404)
            return self.serve_static("/pupil.html")
        require(
            ((suffix or "").startswith("/audio/") and request == "GET") or (suffix in ("/login", "/logout") and request == "POST")
            or (not suffix and request in ("GET", "PATCH")) or (suffix == "/chat" and request in ("GET", "POST", "PATCH"))
            or (suffix == "/chat/voice" and request == "POST") or ((suffix or "").startswith("/voice/") and request == "GET"),
            "Страница недоступна.",
            404,
        )
        if request != "GET":
            require(
                self.headers.get("Origin", "").lower() == LESSON.origin
                and self.headers.get("Sec-Fetch-Site", "same-origin") == "same-origin",
                "Откройте ссылку с устройства ученика.",
                403,
            )
        limit = MAX_BODY if request == "PATCH" else chat.ENCODED + 1024 if suffix == "/chat/voice" else 4096
        body = self.request_body(limit) if request != "GET" else {}
        if suffix == "/chat/voice":
            # Only a signed-in pupil gets to use the encoder, and never while other pupils wait for the lock.
            with database() as db:
                self.require_pupil(db, code)
            body = chat.prepare(body)
        # Recheck access after reading the body. Revocation waits for committed writes only.
        with LESSON.lock:
            require(self.public_origin_matches(), "Урок завершён.", 403)
            if request != "GET":
                require(self.headers.get("Origin", "").lower() == LESSON.origin, "Адрес урока изменился.", 403)
            with database(write=request != "GET") as db:
                granted=code in LESSON.grants
                require(granted or cabin_allowed(db),"Приглашение недействительно.",404)
                result = self.join_route(db, path[5:].split("/"), body,cabinet_only=not granted)
                sound = result if isinstance(result, audio.Sound) else None
                if sound:
                    result = {}
                if self.request_meter and result.get("student"):
                    sid=result["student"]["id"]
                    pid=profiles.owned(db,sid)
                    self.meter_actor="p"+pid if pid else "s"+sid
                    self.meter_saved = request=="PATCH" and "answers" in body
                    if self.request_meter.eco:
                        result["work"]["eco"]=True
        if sound:
            return self.respond_sound(sound)
        self.respond(result)


class Server(ThreadingHTTPServer):
    request_queue_size = 128


def main():
    global PREVIEW, DATA, DB, URLS, LESSON, AI
    if len(sys.argv) == 5 and sys.argv[1] == "--generate":
        generator_worker(*sys.argv[2:])
        return
    parser = argparse.ArgumentParser(description="English with Antony — локальный кабинет учителя")
    parser.add_argument("--preview", action="store_true", help="Только для закрытого личного предпросмотра")
    parser.add_argument(
        "--tunnel", action="store_true", help="Включить выбор удалённого подключения для учеников"
    )
    parser.add_argument("--tunnel-provider", choices=PROVIDERS, help="Сразу запустить выбранный туннель (для проверки)")
    parser.add_argument("--open", action="store_true", help="Открыть кабинет в браузере после запуска")
    parser.add_argument("--reset-password", action="store_true", help="Сбросить пароль учителя и завершить")
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "3000")))
    args = parser.parse_args()
    if sys.stdout:
        sys.stdout.reconfigure(errors="replace")
    PREVIEW = args.preview
    if PREVIEW and (args.tunnel or not os.getenv("CODEX_PREVIEW_HOST") or not (PUBLIC / "codex").is_dir()):
        parser.error("Режим предпросмотра недоступен.")
    DATA = Path(os.getenv("PULSE_DATA") or ROOT / ("preview-data" if PREVIEW else "data")).resolve()
    if DATA.is_relative_to(PUBLIC):
        parser.error("Папка данных не должна быть внутри public.")
    DB = DATA / "pulse.sqlite3"
    if args.reset_password:
        initialize(reset=True)
        print("Новый пароль учителя сохранён в", DATA / "teacher.txt")
        return
    try:
        server = Server(("127.0.0.1" if args.tunnel else "0.0.0.0", args.port), Handler)
    except OSError as exc:
        parser.exit(
            1,
            f"Не удалось запустить сервер на порту {args.port}. Закройте вторую копию или выберите другой порт.\n{exc}\n",
        )
    with server:
        initialize()
        if not PREVIEW:
            import pulse_backup
            pulse_backup.start(DB)
        AI = ai.Manager(DATA, lambda pdf: run_generator({"pdf": pdf}, extract=True), question)
        if not PREVIEW:
            with database(True) as db:
                db.execute("DELETE FROM sessions WHERE student IS NULL")
        URLS = lan_urls(server.server_port)
        url = f"http://127.0.0.1:{server.server_port}"
        print("English with Antony • Кабинет учителя    " + url)
        if PREVIEW:
            print("Режим закрытого предпросмотра. Все посетители могут войти в кабинет учителя.")
        else:
            print("Пароль учителя • начальный пароль в", DATA / "teacher.txt")
            if args.tunnel:
                gate = Server(("127.0.0.1", 0), StudentHandler)
                LESSON = Lesson(gate, UsageMeter(DATA / "ngrok_usage.sqlite3"))
                threading.Thread(target=gate.serve_forever, daemon=True).start()
                print("Выберите Cloudflare или ngrok в кабинете учителя.")
            else:
                print("В локальной сети           " + (", ".join(URLS) or "не удалось определить адрес"))
        print("Не закрывайте окно до конца занятия. Для остановки нажмите Ctrl+C.", flush=True)

        def interrupt(*_):
            raise KeyboardInterrupt

        for sig in (signal.SIGTERM, getattr(signal, "SIGHUP", signal.SIGTERM)):
            signal.signal(sig, interrupt)
        try:
            if LESSON and args.tunnel_provider:
                LESSON.start(args.tunnel_provider)
            if args.open:
                import webbrowser

                threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            AI.shutdown()
            if LESSON:
                LESSON.stop()
                gate.shutdown()
                gate.server_close()


if __name__ == "__main__":
    main()
