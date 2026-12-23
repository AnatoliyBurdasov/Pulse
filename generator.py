"""Offline extraction of worksheets, definitions and fill-in-the-blank questions.

All answer keys originate in the uploaded material, except the results of
simple arithmetic. Never guess the correct option on an unkeyed worksheet.
"""
from __future__ import annotations

import io
import random
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass

from pypdf import PdfReader

PAGE_LIMIT = 100
TEXT_LIMIT = 300_000
ITEM_LIMIT = 1000
WORD = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*", re.UNICODE)
NUMBER = re.compile(r"(?<![\w.,])\d{1,7}(?:[.,]\d{1,4})?(?!\w)")
ITEM = re.compile(r"^(?:(?:задание|вопрос|упражнение|question|№)\s*)?(\d{1,3})\s*(?:[.:](?!\d)|[)\]])\s*", re.I)
OPTION = re.compile(r"(?:^|\s)(?:[+*✓]\s*)?[(]?([а-жa-h])(?:[)]|[.](?=\s))\s*", re.I)
NUM_OPTION = re.compile(r"(?:^|\s)(?:[+*✓]\s*)?[(]?([1-8])\)\s*")
ANSWER = re.compile(r"(?:^|\s)(?:правильный\s+|correct\s+)?(?:ответ|answer)\s*[:\-–—]\s*", re.I)
TASK = re.compile(
    r"^(?:реши(?:те)?|вычисли(?:те)?|укажи(?:те)?|определи(?:те)?|заполни(?:те)?|назови(?:те)?|"
    r"опиши(?:те)?|объясни(?:те)?|докажи(?:те)?|сравни(?:те)?|выбери(?:те)?|найди(?:те)?|"
    r"запиши(?:те)?|напиши(?:те)?|расскажи(?:те)?|перечисли(?:те)?|приведи(?:те)?|составь(?:те)?|"
    r"раскрой(?:те)?|построй(?:те)?|сформулируй(?:те)?|закончи(?:те)?|установи(?:те)?|"
    r"дополни(?:те)?|продолжи(?:те)?|подбери(?:те)?|исправь(?:те)?|верно ли|сколько|"
    r"solve|calculate|explain|compare|choose|describe|list|find|write|complete|define)\b", re.I,
)
ARITHMETIC = re.compile(
    r"(?:(?:вычисли(?:те)?|реши(?:те)?|сколько будет|calculate)\s*[:.]?\s*)?"
    r"(-?\d{1,6})\s*([+\-–−*/:×·÷])\s*(-?\d{1,6})\s*(?:=\s*)?[?._…]*", re.I,
)
DEFINITION = re.compile(
    r"^(.{2,65}?)\s+(?:[-–—]\s+(?:это\s+)?|это\s+|представляет собой\s+|"
    r"is\s+(?:a\s+|an\s+)?|refers to\s+)(.{3,})$", re.I,
)
NAMED = re.compile(
    r"\b(?:называ(?:ется|ют|ются)|именуется|is called|are called)\s+[«\"]?([^,.!?»\"]{2,64}?)"
    r"(?=[»\"]|[.!]?$| (?:из-за|благодаря|за |потому |в честь |по причине |because |due to ))", re.I)
YEAR = re.compile(r"\b[Вв] (\d{3,4}) году\b")
FINAL_PREDICATE = re.compile(
    r"(.{2,}) ((?:был[аио]? \w+(?:ен|ан|ян|ён|т)[аыо]?)|"
    r"(?:(?:родил|начал|состоял|завершил|закончил)(?:ся|ась|ось|ись)|произош(?:ёл|ел|ла|ло|ли)))$")
# Used only to locate the subject in short declarative sentences.
SUBJECT = re.compile(
    r"^([А-ЯЁA-Z][\w-]+(?: (?:[а-яёА-ЯЁa-zA-Z-]+|и [а-яё-]+)){0,2}?) "
    r"(?:(?:обычно|часто|также|примерно) )?"
    r"(?:был[аио]?|стал[аио]?|[\w-]+(?:ет|ут|ют|ит|ат|ят)(?:ся)?|are|is|was|were|has|have)\b")
HEADING = re.compile(r"^(?:тема|раздел|глава|параграф|§|урок)\s*\d+\b", re.I)
# Distractors only. Never take a correct answer from this vocabulary.
VOCABULARY = """
Меркурий|Венера|Земля|Марс|Юпитер|Сатурн|Уран|Нептун
Солнце|Луна|Земля|Марс|Юпитер|Венера
Тихий океан|Атлантический океан|Индийский океан|Северный Ледовитый океан|Южный океан
Евразия|Северная Америка|Южная Америка|Африка|Антарктида|Австралия
Волга|Дон|Обь|Лена|Енисей|Нева|Амур
Россия|Китай|Индия|Германия|Испания|Франция|Италия|Великобритания|Япония
Москва|Лондон|Париж|Рим|Берлин|Мадрид|Пекин|Токио
Кислород|Углекислый газ|Водород|Азот|Гелий
Железо|Медь|Алюминий|Золото|Серебро|Свинец|Ртуть
Ядро|Мембрана|Митохондрия|Рибосома|Хлоропласт|Вакуоль|Цитоплазма
Митохондрии|Рибосомы|Хлоропласты|Вакуоли|Лизосомы
Клетка|Ткань|Орган|Система органов|Организм
Корень|Стебель|Лист|Цветок|Плод|Семя
Фотосинтез|Дыхание|Испарение|Брожение
Испарение|Конденсация|Плавление|Кристаллизация|Кипение
Сила|Масса|Скорость|Ускорение|Энергия|Давление|Мощность|Работа
Квадрат|Прямоугольник|Ромб|Трапеция|Параллелограмм
Существительное|Глагол|Прилагательное|Наречие|Местоимение|Числительное
Подлежащее|Сказуемое|Дополнение|Определение|Обстоятельство
""".strip().splitlines()
# Common function words, introductory expressions, and weak answer candidates.
STOP = set("""
это этот эта эти этого этой тот так такой также только который которых которая которое которые
какой какие какая как что чем чтобы для здесь там тогда когда уже при где ведь него ними она его
или одно есть через между было был были будут будет может могут можно должны самый самые
свой свои свое другие после если перед своей затем например более часто всегда обычно таким таких
наиболее является две три семь один года году годах протяжении благодаря каждого первые
собой поэтому всех очень основе процессе время сначала кроме каждый составляет состоит представляют
содержит имеет имеют зависит позволяет необходимо необходим весь нашей многие другом себя этом
однако главная важно следует обязательно нужно среди другой называются называется каковы почему
текста рисунке рисунок помощью иногда многих именно результате которой примерно вокруг
these those when what while much have has being this that with which among more some than they their
into only from such will known other between called about through small very during where many each using
there them another both including since under often first same make also most does found because number
""".split())


def _norm(s):
    return s.strip().casefold().replace("ё", "е")


def _contains(s, phrase):
    return re.search(r"(?<!\w)" + re.escape(_norm(phrase)) + r"(?!\w)", _norm(s)) is not None


def _clean(text):
    text = unicodedata.normalize("NFC", text).replace("\r\n", "\n").replace("\r", "\n").replace("\ufffd", " ")
    text = re.sub(r"[\x00-\x08\x0b-\x1f\u200b-\u200f\ufeff]", "", text)
    text = re.sub(r"(?<=[а-яёa-z])[-\u00ad][ \t]*\n\s*(?=[а-яёa-z])", "", text)
    return text.replace("\u00ad", "").replace("\u2011", "-")


def _lines(text):
    for row in _clean(text).splitlines():
        line = " ".join(row.split()).strip(" •●◦▪")
        if not line or re.fullmatch(r"(?:стр\.?|page)?\s*\d{1,5}(?:\s*(?:/|из|of)\s*\d+)?", line, re.I):
            continue
        if "http://" in line or "https://" in line or (len(line) < 90 and HEADING.match(line)):
            continue
        yield line


def _blocks(rows):
    """Keep wrapped lines together. Attach choices and local keys to their question."""
    current = ""
    rows = list(rows)
    last_option = -1
    for index, row in enumerate(rows):
        extension = OPTION.match(row) or ANSWER.match(row)
        # Treat consecutive 1) ... 2) ... lines as options only directly after
        # a question and only when the rows aren't themselves questions.
        if current.endswith(("?", ":")) and re.match(r"^1\)", row):
            end = index
            for k, part in enumerate(rows[index:index+8], 1):
                option = NUM_OPTION.match(part)
                if not option or int(option.group(1)) != k:
                    break
                body = part[option.end():]
                if not body or "?" in body or "=" in body or TASK.match(body) or ARITHMETIC.fullmatch(body):
                    break
                end = index + k - 1
            if end > index:
                last_option = end
        if index <= last_option:
            extension = True
        if (current and ITEM.match(current) and not ITEM.match(row)
                and not current.endswith("?") and len(current) < 1500
                and (TASK.match(row) or row.endswith("?"))):
            extension = True
        if current and (not extension or len(current) > 3200):
            likely_heading = (len(current) < 55 and not re.search(r"[.?!:]$", current)
                              and not ITEM.match(current) and len(current.split()) <= 6
                              and not TASK.match(current) and not DEFINITION.match(current))
            if (ITEM.match(row) or TASK.match(row) or current.endswith((".", "?", "!", "…"))
                    or ANSWER.search(current) or len(current) > 3200
                    or (row[0].isupper() and (likely_heading or DEFINITION.match(row)
                                              or DEFINITION.match(current) or OPTION.search(current)))):
                yield current
                current = ""
        current = f"{current} {row}".strip()
    if current:
        yield current


def _sentences(block):
    # Protect initials and frequent abbreviations before sentence splitting.
    block = re.sub(r"(?<!°)\b([А-ЯЁA-Z]|др|см|рис|т|е|д|т\.е|т\.д|им|гг|тыс|млн)\.(?=\s)", r"\1¤", block)
    for sentence in re.split(r"(?<=[.!?])\s+(?=[«\"А-ЯЁA-Z\d])|;\s+(?=[А-ЯЁA-Z])", block):
        sentence = sentence.replace("¤", ".").strip()
        if sentence:
            yield sentence


@dataclass
class Item:
    page: int
    text: str
    # worksheet, term, label, subject, year, number, word
    kind: str = ""
    answer: str = ""
    options: tuple = ()
    start: int = -1

    def hide(self, match, kind, group=0):
        self.answer = match.group(group)
        self.kind = kind
        self.start = match.start(group)


def _worksheet(text, key, page):
    """Return an existing task, preserving unkeyed options for manual grading."""
    if match := ARITHMETIC.fullmatch(text):
        a, op, b = match.groups()
        a, b = int(a), int(b)
        if op in ":÷/":
            result = str(a // b) if b and a % b == 0 else ""
        else:
            result = str(a + b if op == "+" else a - b if op in "-−–" else a * b)
        return Item(page, f"{a} {op} {b} = ?", "worksheet", result)
    pieces = ANSWER.split(text, maxsplit=1)
    if len(pieces) > 1:
        text, key = pieces
    if not text or len(text) > 3900:
        return None
    key = key.strip().rstrip(".")
    options = list(OPTION.finditer(text))
    if len(options) < 2 and "1)" in text:
        options = list(NUM_OPTION.finditer(text))
    if len(options) >= 2 and options[0].group(1).lower() in ("a", "а", "1"):
        stem = text[:options[0].start()].strip()
        labels, values, marked = [], [], []
        for i, m in enumerate(options):
            end = options[i + 1].start() if i + 1 < len(options) else len(text)
            value = text[m.end():end].strip().rstrip(";")
            labels.append(_norm(m.group(1)))
            if "✓" in value or re.search(r"[+*✓]", m.group()):
                marked.append(labels[-1])
            values.append(value.strip("✓ "))
        if stem and all(values):
            if marked:
                key = marked[0] if len(marked) == 1 else ""
            clean_key = _norm(key.strip("() ."))
            # Numeric keys may refer to the label or literal answer. If these
            # interpretations disagree, a teacher should resolve it.
            ambiguous = clean_key.isdigit() and clean_key in labels and clean_key in values and (
                values[labels.index(clean_key)] != clean_key)
            if clean_key in labels:
                key = values[labels.index(clean_key)]
            else:
                for value in values:
                    if clean_key == _norm(value.rstrip(".")):
                        key = value
            if (not ambiguous and key in values and len(values) <= 8 and max(map(len, values)) <= 500
                    and len(set(map(_norm, values))) == len(values) and not _contains(stem, key)):
                return Item(page, stem, "worksheet", key, tuple(values))
            # No reliable answer key. Retain the options but require manual grading.
            return Item(page, stem + "\n" + "\n".join(f"{a}) {v}" for a, v in zip(labels, values)), "worksheet")
    if key and len(key) <= 500 and not _contains(text, key):
        return Item(page, text, "worksheet", key)
    if "?" in text or TASK.match(text) or "___" in text:
        return Item(page, text, "worksheet")
    return None


def _answer_key(text):
    """Read numbered keys at the end of a worksheet. Leave ambiguous entries ungraded."""
    delimiter = re.compile(r"(?:^|[\s;,])(\d{1,3})\s*[.)\-–—:]\s*", re.M)
    entries = list(delimiter.finditer(text))
    for index, m in enumerate(entries):
        end = entries[index + 1].start() if index + 1 < len(entries) else len(text)
        answer = text[m.end():end].strip(" \n\t\r.;,")
        if not answer or len(answer) > 120 or "\n" in answer or "?" in answer:
            continue
        if re.search(r"[,;/]", answer) and not re.fullmatch(r"-?\d+,\d+", answer):
            continue
        yield m.group(1), answer


def _extract(pages):
    # Some worksheets include a single answer key at the end.
    keys = {}
    blocks = []
    for page, text in pages:
        text, *tail = re.split(r"(?im)^[ \t]*(?:правильные\s+)?(?:ответы|answers|answer key)\s*:?\s*(?=\d)", text, maxsplit=1)
        if tail:
            keys.update(_answer_key(tail[0]))
        blocks.extend((page, b) for b in _blocks(_lines(text)))
    items = []
    seen = set()
    for page, block in blocks:
        number = ITEM.match(block)
        key = keys.get(number.group(1), "") if number else ""
        if number:
            block = block[number.end():].strip()
        # Numbered multi-sentence tasks may include important context.
        keep = ((number and ("?" in block or any(TASK.match(s) for s in _sentences(block))))
                or ANSWER.search(block) or len(OPTION.findall(block)) >= 2 or len(NUM_OPTION.findall(block)) >= 2)
        for s in ([block] if keep else _sentences(block)):
            norm = _norm(s.strip(".!? "))
            if norm in seen or not norm or len(s) > 3900:
                continue
            seen.add(norm)
            item = _worksheet(s, key, page)
            if not item and number and keep and any(TASK.match(part) for part in _sentences(s)):
                item = Item(page, s, "worksheet")
            if item:
                items.append(item)
            elif (len(s) <= 600 and not s.endswith(":") and not s.isupper()
                  and (DEFINITION.match(s) or SUBJECT.match(s) or len(WORD.findall(s)) >= 4)):
                items.append(Item(page, s))
            if len(items) == ITEM_LIMIT:
                return items
    return items


def _keywords(s):
    for match in WORD.finditer(s):
        w = _norm(match.group())
        if (4 <= len(w) <= 35 and w not in STOP
                and not w.endswith(("ется", "ются", "атся", "ится", "ятся", "ться",
                                    "ают", "уют", "яет", "ели", "али", "или", "ать", "ить", "ing"))
                and s.casefold().count(match.group().casefold()) == 1):
            yield match


def _subject(s):
    m = SUBJECT.match(s)
    if not m:
        return None
    phrase = _norm(m.group(1))
    if (phrase in STOP or phrase.split()[0] in ("перед", "после", "вместе", "между", "через", "ее",
                                              "все", "они", "она", "оно", "его", "наши", "данное")
            or phrase.endswith(("ом", "ой", "ым", "им", "ыми", "ами"))
            or phrase.startswith(("важнейшим ", "основным ", "главным "))):
        return None
    return m


def _annotate(item, frequencies):
    if item.kind:
        return
    s = item.text
    for regex in (NAMED, DEFINITION):
        match = regex.search(s)
        if match and 1 <= len(match.group(1).split()) <= 5 and not re.search(r"[,;:?!]", match.group(1)):
            term = match.group(1)
            if regex is DEFINITION:
                # In a fact such as “Столица Франции — Париж” the answer comes last.
                rhs = match.group(2).rstrip(".!")
                if (rhs and rhs[0].isupper() and len(rhs.split()) <= 3
                        and len(term.split()) >= 2 and not _contains(term, rhs)):
                    item.kind, item.answer, item.start = "label", rhs, match.start(2)
                    return
                if len(term.split()) > 3 and re.search(r"\b(?:при|для|после|в|на)\b", term, re.I):
                    continue
            rest = s[:match.start(1)] + " " + s[match.end(1):]
            if _norm(term) not in STOP and not _contains(rest, term):
                item.hide(match, "term" if regex is DEFINITION else "label", 1)
                return
    year = YEAR.search(s)
    if (year and s.count(year.group(1)) == 1 and len(s) > 18
            and not s[year.end():].startswith(",") and not YEAR.search(s, year.end())):
        item.hide(year, "year", 1)
        return
    for match in NUMBER.finditer(s):
        if s.count(match.group()) == 1 and not s[:match.start()].rstrip().endswith(("рис.", "стр.")):
            item.hide(match, "number")
            return
    subject = _subject(s)
    if subject and not _contains(s[subject.end(1):], subject.group(1)):
        item.hide(subject, "subject", 1)
        return

    def score(match):
        word = match.group()
        w = _norm(word)
        return (5 * (match.start() > 0 and word.istitle())
                + 4 * w.endswith(("ние", "ция", "ость", "ство", "изм", "зис", "tion"))
                - 4 * w.endswith(("ный", "ная", "ное", "ные", "ую", "ого", "ским", "ской", "ских", "ой"))
                + min(4, frequencies[w]) + min(len(w), 12) / 4)

    match = max(_keywords(s), key=score, default=None)
    if match:
        item.hide(match, "word")


def _numeric_options(value, rng):
    # Work in scaled integers to preserve decimal separators and precision.
    separator = "," if "," in value else "." if "." in value else ""
    places = len(value.split(separator)[-1]) if separator else 0
    n = int(value.replace(separator, "") if separator else value)
    factors = [1, 2, 3, 4, 5, 10, 20, 25]
    if abs(n) > 10_000:
        factors = [k * 10 ** (len(str(abs(n))) - 3) for k in factors]
    candidates = [n + sign * k for k in factors for sign in (-1, 1) if n < 0 or n + sign * k >= 0]
    for v in rng.sample(candidates, len(candidates)):
        if places:
            result = str(abs(v)).zfill(places + 1)
            yield ("-" if v < 0 else "") + result[:-places] + separator + result[-places:]
        else:
            yield str(v)


def _choices(item, pool, rng):
    answer = item.answer
    if item.options:
        return list(item.options)
    if re.fullmatch(r"-?\d{1,12}(?:[.,]\d{1,4})?", answer):
        alternatives = _numeric_options(answer, rng)
    else:
        # Favor terms from other definitions and grammatically similar words.
        def score(pair):
            candidate, kind = pair
            return (3 * (kind == item.kind)
                    + 6 * (kind in ("subject", "term") and item.kind in ("subject", "term"))
                    + 3 * (candidate[-2:].lower() == answer[-2:].lower())
                    + 2 * (candidate[-1:].lower() == answer[-1:].lower())
                    + 3 * (candidate[0].isupper() == answer[0].isupper())
                    + 3 * (len(candidate.split()) == len(answer.split())) + rng.random())
        compatible = [(word, kind) for word, kind in pool
                      if kind != "other" or (item.kind == "word" and word[-1:] == answer[-1:])
                      if len(word.split()) <= 3
                      if item.kind != "label" or (kind == "label" or answer[:1].isupper())
                      if item.kind not in ("subject", "term") or kind != "word"
                      if item.kind != "word" or kind in ("other", "word")]
        alternatives = [s for s, _ in sorted(compatible, key=score, reverse=True)]
        domains = [row.split("|") for row in VOCABULARY if _norm(answer) in _norm(row).split("|")]
        if domains:
            material = {_norm(word) for word, _ in pool}
            group = max(domains, key=lambda g: len(set(map(_norm, g)) & material))
            rng.shuffle(group)
            alternatives = sorted(group, key=lambda w: _norm(w) not in material)
            if answer.islower():
                alternatives = [s.lower() for s in alternatives]
    options = [answer]
    for alt in alternatives:
        if _norm(alt) == _norm(answer) or _contains(item.text, alt):
            continue
        if _norm(alt) in map(_norm, options):
            continue
        if item.start == 0:
            alt = alt[:1].upper() + alt[1:]
        options.append(alt)
        if len(options) == 4:
            break
    if len(options) < 3:
        return []
    rng.shuffle(options)
    return options


def _prompt(item, kind):
    if item.kind == "worksheet":
        if item.options and kind == "open":
            return item.text + "\n" + "\n".join(f"{i}) {v}" for i, v in enumerate(item.options, 1))
        return item.text
    english = not re.search("[а-яё]", item.text, re.I)
    if item.kind == "year":
        rest = " ".join(YEAR.sub("", item.text).split()).rstrip(" .!")
        if rest.startswith(("Первый ", "Первая ", "Первые ", "Первое ", "Второй ", "Впервые ", "Был ", "Была ", "Состоялся ")):
            rest = rest[0].lower() + rest[1:]
        predicate = FINAL_PREDICATE.fullmatch(rest)
        if predicate and "," not in rest:
            rest = f"{predicate.group(2)} {predicate.group(1)}"
        return f"В каком году {rest}?"
    gap = item.text[:item.start] + "____" + item.text[item.start + len(item.answer):]
    if kind == "open":
        if item.kind == "term" and item.start == 0:
            return (f'Explain the term “{item.answer}” in your own words.' if english
                    else f'Объясните своими словами, что означает понятие «{item.answer}».')
        instruction = "Fill in the blank and explain your answer." if english else "Заполните пропуск и объясните свой ответ."
    elif item.kind == "term" and re.search(r" — | – | - | это | is ", item.text):
        definition = DEFINITION.match(item.text).group(2).rstrip(".")
        if english:
            return f'Which term fits this definition?\n“{definition}”'
        return f'О чём идёт речь?\n«{definition}»'
    elif item.kind == "number":
        instruction = "Which number is missing?" if english else "Какое число пропущено?"
    else:
        instruction = "Fill in the blank." if english else "Заполните пропуск."
    return f"{instruction}\n{gap}"


def _generate(pages, count, mode, total, warnings):
    if type(count) is not int or not 1 <= count <= 30 or mode not in ("mixed", "choice", "short", "open"):
        raise ValueError("Выберите тип заданий и количество от 1 до 30.")
    items = _extract(pages)
    if len(items) >= ITEM_LIMIT:
        warnings.append("Обработана только первая часть материала. Для остальных заданий загрузите отрывок отдельно.")
    frequencies = Counter(_norm(m.group()) for item in items if not item.kind for m in _keywords(item.text))
    for item in items:
        _annotate(item, frequencies)
    candidates = [i for i in items if i.kind]
    if mode in ("choice", "short") and any(not i.answer for i in candidates):
        warnings.append("Вопросы без ключа пропущены. Для их проверки вручную выберите смешанный тип.")
    pool = {}
    for item in candidates:
        if item.kind in ("term", "word", "label", "subject") or (item.kind == "worksheet" and item.answer.isalpha()):
            pool.setdefault(_norm(item.answer), (item.answer, item.kind))
        if item.kind != "worksheet" and (subject := _subject(item.text)):
            first = subject.group(1)
            if _norm(first) not in STOP:
                pool.setdefault(_norm(first), (first, "subject"))
    for word, _ in frequencies.most_common(120):
        pool.setdefault(word, (word, "other"))

    rank = {"worksheet": 0, "term": 1, "year": 1, "label": 1, "number": 2, "subject": 2, "word": 3}
    rng = random.Random("\n".join(item.text for item in candidates))
    questions = []
    seen = set()
    ordered = sorted(enumerate(candidates), key=lambda p: rank[p[1].kind])
    # Preserve worksheet order, but sample longer chapters across their length.
    if len(ordered) > count and count > 1 and ordered[0][1].kind != "worksheet":
        selected = []
        for group in range(1, 4):
            subset = [p for p in ordered if rank[p[1].kind] == group]
            left = count - len(selected)
            if left < 1:
                break
            if len(subset) > left:
                selected += [subset[round(i * (len(subset) - 1) / max(1, left - 1))] for i in range(left)]
            else:
                selected += subset
        used = {index for index, _ in selected}
        ordered = selected + [p for p in ordered if p[0] not in used]
    for index, item in ordered:
        if len(questions) >= count:
            break
        kind = mode
        if kind == "mixed":
            if not item.answer:
                kind = "open"
            elif item.options:
                kind = "choice"
            elif item.kind == "worksheet":
                kind = "short"
            else:
                kind = ("choice", "short", "choice", "open")[len(questions) % 4]
                if kind == "open" and item.kind in ("number", "year"):
                    kind = "short"
        if kind != "open" and not item.answer:
            continue
        options = _choices(item, list(pool.values()), rng) if kind == "choice" else []
        if kind == "choice" and not options:
            if mode == "choice":
                continue
            kind = "short"
        prompt = _prompt(item, kind)
        if not prompt or len(prompt) > 4000 or _norm(prompt) in seen:
            continue
        if kind != "open" and _contains(prompt, item.answer):
            if mode in ("short", "choice"):
                continue
            kind, options = "open", []
        seen.add(_norm(prompt))
        questions.append((index, {
            "type": kind, "prompt": prompt, "options": options,
            "answer": item.answer if kind != "open" else "", "points": 1, "page": item.page,
        }))
    if not questions:
        if candidates and mode in ("choice", "short"):
            raise ValueError("Недостаточно данных для автоматической проверки. Выберите смешанный тип или открытые вопросы.")
        raise ValueError("Не удалось составить задания. Добавьте текст с определениями, фактами или вопросами.")
    if len(questions) < count:
        warnings.append(f"Удалось составить {len(questions)} из {count} заданий. Можно добавить вопросы вручную.")
    return {"questions": [q for _, q in sorted(questions)], "warning": " ".join(warnings), "pages": total}


def generate_text(text: str, count: int, mode: str) -> dict:
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Вставьте текст, по которому нужно составить задания.")
    warnings = ["Использованы первые 300 000 символов текста."] if len(text) > TEXT_LIMIT else []
    chunks = text[:TEXT_LIMIT].split("\f", PAGE_LIMIT - 1)
    return _generate(list(enumerate(chunks, 1)), count, mode, len(chunks), warnings)


def extract_pdf(content: bytes) -> dict:
    if not isinstance(content, bytes) or b"%PDF-" not in content[:1024]:
        raise ValueError("Выберите PDF-файл.")
    if len(content) > 15 * 1024 * 1024:
        raise ValueError("Размер PDF не должен превышать 15 МБ.")
    try:
        reader = PdfReader(io.BytesIO(content), strict=False)
        total = 0 if reader.is_encrypted else len(reader.pages)
    except Exception as exc:
        raise ValueError("Не удалось открыть PDF. Проверьте файл и защиту паролем.") from exc
    if reader.is_encrypted:
        raise ValueError("PDF защищён паролем. Загрузите копию без защиты.")
    warnings = []
    if total > PAGE_LIMIT:
        warnings.append(f"Обработаны первые {PAGE_LIMIT} страниц.")
    pages, remaining, skipped = [], TEXT_LIMIT, 0
    for index in range(min(total, PAGE_LIMIT)):
        try:
            text = reader.pages[index].extract_text() or ""
        except Exception:
            text = ""
        if not text.strip():
            skipped += 1
            continue
        pages.append((index + 1, text[:remaining]))
        remaining -= len(text)
        if remaining <= 0:
            warnings.append("Использованы первые 300 000 символов текста.")
            break
    if not pages:
        raise ValueError("В PDF нет доступного текста. Выберите «Скан PDF» для распознавания или вставьте текст вручную.")
    if skipped:
        warnings.append(f"Пропущено страниц без доступного текста — {skipped}.")
    return {"chunks": pages, "pages": total, "warnings": warnings}


def generate_pdf(content: bytes, count: int, mode: str) -> dict:
    doc = extract_pdf(content)
    return _generate(doc["chunks"], count, mode, doc["pages"], doc["warnings"])
