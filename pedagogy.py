"""Conservative, independent checks and small hand-authored ESL choice bank.
The bank is used only with literal evidence of the particular rule in the assigned
passage. Unrecognized objectives still use the general Ollama pipeline.
"""
import re


def norm(s):
    return " ".join(s.casefold().replace("’", "'").split())


BE = {"is", "are", "was", "were", "am", "has", "have", "do", "does", "there is", "there are"}
PREPS = set("in on under above below behind beside near at between inside outside".split()) | {"next to", "in front of"}
QUANT = {"some", "any", "no", "not any", "a", "an", "much", "many"}
COUNTABLE = set("book pen pencil apple orange egg chair desk table computer cat dog child bottle glass cup sandwich teacher student room car box bag".split())
MASS = set("water milk rice furniture information advice luggage money homework equipment traffic".split())


def category(topic):
    t = norm(topic)
    if re.search(r"short answers?|кратк\w* ответ", t):
        return "short"
    if re.search(r"prepositions? of place|place prepositions?|предлог\w* места", t):
        return "place"
    if re.search(r"how (?:many|much)|much\s*[/&-]\s*many|many\s*[/&-]\s*much", t):
        return "how"
    if re.search(r"\bno\s*\+\s*nouns?\b|negation with ['\u2019]?no\b", t):
        return "no"
    if re.search(r"\bsome\b.*\bany\b|\bany\b.*\bsome\b", t):
        return "quant"
    if re.search(r"\bof phrases?\b|units? of measure|using ['\u2019]?of['\u2019]? with quantities", t):
        return "of"
    if re.search(r"\bplural (?:endings?|formation|nouns?)\b|pluralization", t):
        return "plural_y" if re.search(r"\by\b", t) else "plural"
    if re.search(r"\b(?:un)?countable nouns?\b|\bcountable\b.*\buncountable\b", t):
        return "count"
    if re.search(r"asking for information|existential questions|there (?:is|are|be).*questions?", t):
        return "question"
    if re.search(r"\bthere (?:is|are|be)\b", t):
        return "there"
    if re.search(r"indefinite articles?|articles? a[/ ]an|\ba\s*/\s*an\b", t):
        return "article"
    return ""


GOALS = {
    "of": "Choose of or the correct unit-of-measure phrase; NOT is/are.",
    "place": "Choose the actual spatial preposition, with explicit spatial context; NOT is/are.",
    "quant": "Choose some, any or no in a context that uniquely determines it; NOT is/are.",
    "no": "Choose the negative determiner no with explicit negative context (not merely is/are).",
    "how": "Choose much or many after how, or distinguish whole quantity questions; NOT is/are.",
    "plural": "Choose the correct plural noun ending or form; NOT is/are.",
    "plural_y": "Choose the correct plural noun ending with y (e.g. consonant+y changes to ies).",
    "count": "Distinguish countable and uncountable nouns or their valid quantities; NOT just is/are.",
    "short": "Select the short answer to a question. Explicitly require a SHORT affirmative or negative answer.",
    "question": "Test question formation or interrogative word order; not an affirmative statement.",
    "article": "Choose the required article by sound and context.",
    "there": "Test existence, number agreement or explicitly requested existential form.",
}


def goal(topic, focus):
    c = category(topic)
    return GOALS.get(c, focus)


def target_problem(q):
    c = category(q.get("topic", ""))
    p, inst = norm(q["prompt"]), norm(q.get("instruction", ""))
    key = norm(q.get("answer", ""))
    if q["type"] not in {"choice", "blank"} or not c:
        return ""
    if c in {"of", "place", "quant", "no", "how", "plural", "plural_y", "count", "article"} and key in BE:
        return "Пропуск проверяет форму глагола, а не выбранную грамматическую тему."
    if c == "place" and "___" in p and key not in PREPS and not any(prep in key.split() for prep in PREPS):
        return "Ключ не проверяет предлог места."
    if c == "of" and key != "of" and not re.search(r"\b(?:of|bottles?|glasses|glass|cups?|pieces?|liters?|slices?|kilos?|cartons?)\b", key):
        return "Ключ не проверяет конструкцию количества с of."
    if c == "quant" and not re.search(r"\b(?:some|any|no)\b", key):
        return "Ключ не проверяет some, any или no."
    if c == "no" and not re.search(r"\bno\b", key):
        return "Ключ не проверяет отрицание с no."
    if c == "how" and not re.search(r"\b(?:much|many)\b", key):
        return "Ключ не проверяет how much / how many."
    if c == "question" and "?" not in p and not re.search(r"\bquestion\b", p + " " + inst):
        return "Вопрос не проверяет образование вопросительной формы."
    if c == "short" and not re.search(r"\b(?:short|кратк\w*)\b", p + " " + inst):
        return "Укажите, что требуется именно краткий ответ, и задайте утвердительную или отрицательную форму."
    if c == "article" and key not in {"a", "an", "the", "no article", "zero article", "-", "—"} and not re.search(r"\b(?:a|an|the)\b", key):
        return "Ключ не проверяет артикль."
    return ""


def contradiction(q):
    p = norm(q["prompt"] + " " + q.get("instruction", ""))
    key = norm(q.get("answer", ""))
    if q["type"] in {"choice", "blank"} and key in BE:
        if re.search(r"(?:choose|select|fill in|выберите|вставьте).{0,35}(?:preposition|предлог)", p):
            return "Инструкция требует предлог, но ключ является глаголом."
        if re.search(r"(?:choose|select|выберите).{0,30}(?:quantifier|квантификатор)", p):
            return "Инструкция требует квантификатор, но ключ является глаголом."
    return ""


def explanation_problem(q):
    """Catch specific false countability claims and explanations selecting a different key."""
    e = norm(q.get("explanation", ""))
    full = norm(q["prompt"].replace("___", q.get("answer", "")))
    if q["type"] in {"choice", "blank"}:
        for noun in COUNTABLE:
            if not re.search(r"\b" + noun + r"\b", full):
                continue
            # Only local, explicit noun/label associations; avoid global generalizations.
            n = r"['«“\"]?"+noun+r"['»”\"]?"
            mass = r"(?:uncountable(?: noun)?|mass noun|неисчисляем\w*(?: существительн\w*)?|несч[её]тн\w*(?: существительн\w*)?)"
            if re.search(n+r"\s+(?:(?:is|это|является|—|-)\s+)*(?:an?\s+)?"+mass+r"\b", e) or re.search(mass+r"\s*[:—-]?\s*"+n+r"\b", e):
                return "Объяснение ошибочно называет исчисляемое существительное неисчисляемым."
        key = norm(q.get("answer", ""))
        m = re.search(r"(?:correct (?:answer|choice|preposition)|правильн\w* (?:ответ|выбор|предлог))\s*(?:is|—|:|=|-)?\s*[«'\"“]([a-z ]+)[»'\"”]", e)
        if m and m[1].strip() != key and m[1].strip() in {norm(o) for o in q.get("options", [])}:
            return "Объяснение называет другой вариант правильным."
    return ""


def ambiguity(q):
    if q["type"] != "choice":
        return ""
    p = norm(q["prompt"])
    opts = {norm(o) for o in q["options"]}
    # No versus a/an: both can be correct in a bare sentence.
    if re.search(r"\bthere\s+(?:is\s+)?___\s+\w+", p) and (
        ("is no" in opts and opts & {"is a", "is an"}) or ("no" in opts and opts & {"a", "an"})
    ):
        # Additional factual context or an explicit negative instruction can disambiguate.
        context = norm(q.get("instruction", "")) + " " + p
        if not re.search(r"\b(?:empty|nothing|negative|negation|not|none|zero|without|no)\b|отрицательн\w*|отрицани\w*", context) and len(re.findall(r"[.!?]\s+(?!choose|select)", p)) == 0:
            return "Без отрицательного контекста допустимы и no, и a/an."
    if re.search(r"\b(?:is|are) there\b[^?]*\?", p):
        answers = [o for o in opts if re.match(r"(?:yes|no),?\s+there(?:'s| is| are| isn't| aren't)\b", o)]
        directions = p + " " + norm(q.get("instruction", ""))
        agreed_polarities = {a.split(",")[0] for a in answers if (
            ("is there" in p and re.search(r"there(?:'s| is\b| isn't\b)", a)) or
            ("are there" in p and re.search(r"there (?:are|aren't)\b", a)))}
        if c := category(q.get("topic", "")):
            if c == "short" and {"yes","no"} <= agreed_polarities and not re.search(
                r"\b(?:affirmative|positive|negative)\b|утвердительн\w*|отрицательн\w*", directions
            ) and p.count("?") == 1 and not re.search(r"[.!]\s+(?:is|are) there",p):
                return "Для краткого ответа не задано, нужен Yes или No."
        if len(answers) >= 2 and not re.search(r"\bshort\b|кратк\w*", directions):
            # Same agreement, but different lengths (or polarities).
            agrees = [a for a in answers if ("is there" in p and re.search(r"there(?:'s| is\b| isn't\b)", a)) or ("are there" in p and re.search(r"there (?:are|aren't)\b", a))]
            if len(agrees) > 1:
                return "Допустимы несколько ответов; явно укажите форму краткого ответа."
    return ""


# Each entry: evidence regex, prompt, options, key, Russian rationale, English rationale, focus.
# Examples are fresh applications of the rule, not claims about the source or real-world facts.
BANK = {
    "there": [
        (r"\bthere is (?:a|an|one)\b", "There ___ a lamp by the bed.", ["is","are","has","have"], "is", "Lamp — исчисляемое существительное в единственном числе; нужна форма is.", "A lamp is singular, so use is.", "Singular agreement"),
        (r"\bthere are (?:two|three|four|some|many|\d+|\w+s)\b", "There ___ three chairs in the room.", ["is","are","has","have"], "are", "Three chairs — множественное число; нужна форма are.", "The phrase 'three chairs' is plural, so use are.", "Plural agreement"),
        (r"\bthere is (?:some )?(?:water|milk|rice|money|furniture)\b", "There ___ some milk in the fridge.", ["are","is","have","has"], "is", "Milk — неисчисляемое существительное; используется is.", "Milk is a mass noun, so use is.", "Mass nouns"),
    ],
    "of": [
        (r"\b(?:bottles?|glasses|glass|cups?|pieces?|liters?|litres?|slices?|kilos?|cartons?) of [a-z]+", "There are two bottles ___ water.", ["at","of","on","from"], "of", "Количество выражается конструкцией bottles of water: единица измерения + of + вещество.", "Use of between a unit of measure and the substance.", "Unit + of + substance"),
        (r"\b(?:bottles?|glasses|glass|cups?|pieces?|liters?|litres?|slices?|kilos?|cartons?) of [a-z]+", "She drinks a cup ___ tea every morning.", ["in","at","of","to"], "of", "A cup of tea — чашка чая; of связывает ёмкость с содержимым.", "A cup of tea uses of to connect the container and its contents.", "Unit + of + substance"),
    ],
    "place": [
        (r"\bin (?:the|a|an|my|your) (?:box|bag|room|basket|fridge|kitchen|garden|classroom|house|car|drawer|cupboard|closet|cabinet|park|bottle|glass|cup)\b", "The toy is inside the box. There is a toy ___ the box.", ["under","in","on","next to"], "in", "Inside означает внутри; нужен предлог in.", "Inside the box means in the box.", "Location: in"),
        (r"\bon (?:the|a|an|my|your) (?:desk|table|wall|floor|shelf|bed|chair|sofa|board|ceiling|counter|surface)\b", "The keys are touching the top surface of the desk. They are ___ the desk.", ["in","under","on","behind"], "on", "Ключи лежат на поверхности стола; нужен on.", "On the surface of the desk means on the desk.", "Location: on"),
        (r"\bunder (?:the|a|an|my|your) (?:desk|table|shelf|bed|chair|sofa|counter|tree)\b", "The cat is below the chair, not touching it. It is ___ the chair.", ["on","under","in","above"], "under", "Кот находится ниже стула; здесь подходит under.", "Below the chair means under it in this context.", "Location: under"),
    ],
    "no": [
        (r"\b(?:there (?:is|are)|have|has)\s+no\s+[a-z]+|\bno\s*\+\s*noun", "The bag is empty. There is ___ apple in it.", ["an","a","no","some"], "no", "Сумка пуста. No уже выражает отрицание, артикль после него не нужен.", "The bag is empty. No is a determiner and needs no article after it.", "Negation with no"),
    ],
    "quant": [
        (r"\b(?:is|are|have|has|n't|not)\s+any\b|\bany\s+\w+", "The fridge is empty. There isn't ___ milk left at all.", ["many","a","some","any"], "any", "В нейтральном отрицательном предложении с неисчисляемым milk используется any.", "In this neutral negative sentence, use any with milk.", "Any in negatives"),
        (r"\b(?:is|are|have|has)\s+some\b", "I bought a few bananas. There are ___ bananas in my bag.", ["any","some","no","a"], "some", "A few bananas подтверждает наличие нескольких бананов; в этом утверждении нужно some.", "A few bananas establishes a positive quantity, so use some.", "Some in affirmative sentences"),
    ],
    "how": [
        (r"\bhow many\b", "How ___ pencils are in your bag?", ["much","any","many","some"], "many", "Pencils — исчисляемое существительное во множественном числе; нужен how many.", "Use how many with plural count nouns.", "How many + count nouns"),
        (r"\bhow much\b", "How ___ water is in the bottle?", ["many","some","much","any"], "much", "Water — неисчисляемое существительное; нужен how much.", "Use how much with mass nouns such as water.", "How much + mass nouns"),
    ],
    "short": [
        (r"\byes,?\s+there\s+is\b", "Is there a chair? Give a short affirmative answer: ___", ["Yes, there is.","Yes, there are.","Yes, it is.","Yes, there isn't."], "Yes, there is.", "В кратком утвердительном ответе на Is there...? используется Yes, there is.", "Reply to Is there...? with Yes, there is.", "Singular short affirmative answer"),
        (r"\bno,?\s+there\s+aren't\b", "Are there any chairs? Give a short negative answer: ___", ["No, there isn't.","No, there aren't.","No, they aren't.","Yes, there are."], "No, there aren't.", "На Are there...? краткий отрицательный ответ — No, there aren't.", "Reply to Are there...? with No, there aren't.", "Plural short negative answer"),
    ],
    "question": [
        (r"\bis there\b[^?]{0,130}\?", "___ there a library near your school?", ["Are","Have","Is","Do"], "Is", "Перед there в вопросе ставится Is, так как a library — единственное число.", "Use Is before there with the singular noun a library.", "Singular question"),
        (r"\bare there\b[^?]{0,130}\?", "___ there any pencils in your bag?", ["Is","Do","Have","Are"], "Are", "В вопросе с pencils во множественном числе используется Are there.", "Use Are there with the plural noun pencils.", "Plural question"),
    ],
    "plural": [
        (r"\b(?:pens|books|chairs|cats|dogs|apples)\b|\b(?:add|adding)\s+-?s\b|\+\s*-s\b", "There are two ___.", ["pen","pen's","pens","pens'"], "pens", "После two нужно множественное число pens; апостроф не образует множественное число.", "After two, use the plural pens, without an apostrophe.", "Regular plural -s"),
        (r"\b(?:boxes|watches|dishes|buses|classes)\b|(?:add|ending)\s+-?es\b", "There are three ___ on the shelf.", ["box","boxs","boxes","box's"], "boxes", "После окончания -x добавляется -es: box → boxes.", "Add -es after -x: box becomes boxes.", "Plural -es"),
    ],
    "plural_y": [
        (r"\b(?:babies|cities|parties|stories|puppies)\b|\bconsonant\s*\+\s*y\b", "The two ___ are sleeping.", ["babys","baby","babies","baby's"], "babies", "После согласной перед y во множественном числе y меняется на -ies: baby → babies.", "After a consonant, final y changes to -ies: baby becomes babies.", "Consonant + y plural"),
    ],
    "count_only": [
        (r"\b(?:books?|pens?|pencils?|apples?|eggs?|chairs?|cats?)\b", "Which noun is countable? ___", ["furniture","advice","book","information"], "book", "Book можно посчитать: one book, two books. Остальные слова в обычном смысле неисчисляемы.", "You can count books: one book, two books. The other nouns are normally uncountable.", "Countable noun"),
    ],
    "count": [
        (r"\bmoney\b", "Which expression is correct in everyday English? ___", ["a money","many money","some money","two money"], "some money", "Money в обычном значении неисчисляемое; можно сказать some money, но не a money.", "Money is normally uncountable; some money is correct.", "Mass noun: money"),
        (r"\bfurniture\b", "Which expression is correct in everyday English? ___", ["two furnitures","a furniture","two pieces of furniture","many furniture"], "two pieces of furniture", "Furniture неисчисляемое; отдельные предметы считаются с pieces of furniture.", "Furniture is uncountable; count individual pieces of furniture.", "Mass noun: furniture"),
        (r"\bwater\b", "Which noun is normally uncountable? ___", ["chair","pencil","water","book"], "water", "Water в обычном значении неисчисляемое, остальные существительные исчисляемые.", "Water is normally uncountable; the other nouns are countable.", "Countability"),
    ],
}


def template(d, slot, block, level, prior):
    """Return a vetted, evidence-bound choice item, or None. No generic invented quotes."""
    if slot["kind"] != "choice" or d.get("translation") or d.get("notes", "").strip():
        return None
    if d["level"] not in ("A1", "A1–A2", "A2–B1", "B1") or d["difficulty"] not in ("Easy", "Mixed"):
        return None
    c = category(slot["topic"])
    page, passage = block[0]
    # Countability examples require an actual countability lesson, not just a mention of milk.
    if c == "count" and not re.search(r"(?i)countable|uncountable|исчисляем|сч[её]тн", passage):
        return None
    rows = BANK.get(c, [])
    scope = norm(slot["topic"] + " " + slot.get("focus",""))
    if c == "count" and "uncountable" not in norm(slot["topic"]) and "countable" in norm(slot["topic"]):
        rows = BANK["count_only"]
    if c == "there":
        if re.search(r"negative|negation|question|interrogative|short answer|quantifier", norm(slot.get("focus",""))):
            return None
        if re.fullmatch(r"there is", norm(slot["topic"])):
            rows = [r for r in rows if r[3] == "is"]
        elif re.fullmatch(r"there are", norm(slot["topic"])):
            rows = [r for r in rows if r[3] == "are"]
        elif "plural" in scope and "singular" not in scope:
            rows = sorted(rows, key=lambda r: r[3] != "are")
        elif "singular" in scope:
            rows = sorted(rows, key=lambda r: "Singular" not in r[-1])
    for pattern, prompt, options, key, ru, en, focus in rows:
        evidence = re.search(pattern, passage, re.I)
        if not evidence or any(norm(q["prompt"]) == norm(prompt) for q in prior):
            continue
        # Copy the surrounding local sentence, without inventing text or truncated words.
        start = max(passage.rfind(".",0,evidence.start()), passage.rfind("?",0,evidence.start()), passage.rfind("!",0,evidence.start())) + 1
        ends = [i for mark in ".?!" if (i:=passage.find(mark,evidence.end())) >= 0]
        end = min(ends)+1 if ends else len(passage)
        quote = passage[start:end].strip()
        if len(quote)>500:
            quote=evidence[0]
        if len(quote)<3:
            continue
        instruction = "Выберите один правильный ответ." if d["language"]=="Russian" else "Choose one correct answer."
        if c == "short":
            negative = "negative" in focus.casefold()
            instruction = (("Выберите краткий отрицательный ответ." if negative else "Выберите краткий утвердительный ответ.") if d["language"] == "Russian" else
                           ("Choose a short negative answer." if negative else "Choose a short affirmative answer."))
            prompt = prompt.split("?")[0] + "? — ___"
        q = dict(type="choice", prompt=prompt, options=list(options), answer=key, topic=slot["topic"], page=page, source=quote,
                 points=1, difficulty="Medium" if d["difficulty"] == "Mixed" and c in {"place", "no", "quant"} else "Easy", instruction=instruction,
                 explanation=ru if d.get("explanationLanguage",d["language"])=="Russian" else en,
                 studentTip=ru if d.get("explanationLanguage",d["language"])=="Russian" else en)
        return q, focus
    return None
