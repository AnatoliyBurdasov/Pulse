"""Verbatim listening transcripts and optional contextual vocabulary, kept in work specs."""
import json
import re

MAX_TEXT = 50000
MAX_TOTAL = 200000
MAX_NUMBER = 999999
MAX_COUNT = 20
MAX_VOCABULARY = 2500
MAX_VOCABULARY_TOTAL = 10000
MAX_VOCABULARY_BYTES = 1536 * 1024
WORD = re.compile(r"[^\W_]+(?:[’'‐‑-][^\W_]+)*")


class ScriptError(ValueError):
    pass


def validate_vocabulary(vocab, prefix):
    if not isinstance(vocab, list) or len(vocab) > MAX_VOCABULARY:
        raise ScriptError(prefix + f"vocabulary: список до {MAX_VOCABULARY} элементов.")
    keys = set()
    for word in vocab:
        if not isinstance(word, dict) or set(word) != {"term", "translation"}:
            raise ScriptError(prefix + "В словаре нужны term и translation.")
        term, translation = word["term"], word["translation"]
        if not isinstance(term, str) or not isinstance(translation, str) or not term.strip() or not translation.strip() or len(term) > 150 or len(translation) > 250:
            raise ScriptError(prefix + "Термин (до 150 символов) и перевод (до 250) обязательны.")
        if any(ord(c) < 32 for c in term + translation):
            raise ScriptError(prefix + "Недопустимые управляющие символы в словаре.")
        if not all(WORD.fullmatch(part) for part in term.split()):
            raise ScriptError(prefix + "Термин должен содержать английское слово или выражение.")
        key = " ".join(term.lower().replace("’", "'").replace("‐", "-").replace("‑", "-").split())
        if key in keys:
            raise ScriptError(prefix + "Термин повторяется: " + term)
        keys.add(key)
    try:
        return len(json.dumps(vocab, ensure_ascii=False).encode("utf-8"))
    except UnicodeError:
        raise ScriptError(prefix + "Неверная кодировка словаря.") from None


def validate(value, *, imported=False):
    if not isinstance(value, list) or len(value) > MAX_COUNT:
        raise ScriptError(f"audioScripts: нужен список, не больше {MAX_COUNT} скриптов.")
    result, seen, total = [], set(), 0
    vocab_count = vocab_bytes = 0
    for i, item in enumerate(value, 1):
        prefix = f"Скрипт {i}. "
        if not isinstance(item, dict) or not {"number", "text"} <= set(item) <= {"number", "text", "vocabulary", "hideWords"}:
            raise ScriptError(prefix + 'Нужны number и text; vocabulary и hideWords необязательны.')
        number, text = item["number"], item["text"]
        if type(number) is not int or not (1 if imported else 0) <= number <= MAX_NUMBER:
            raise ScriptError(prefix + 'Неверный номер записи.')
        if number in seen:
            raise ScriptError(prefix + 'Номер записи повторяется.')
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT:
            raise ScriptError(prefix + f'Нужен непустой дословный текст до {MAX_TEXT} символов.')
        try:
            text.encode('utf-8')
        except UnicodeError:
            raise ScriptError(prefix + 'Неверная кодировка текста.') from None
        if any(ord(c) < 32 and c not in '\r\n\t' for c in text):
            raise ScriptError(prefix + 'Недопустимые управляющие символы.')
        total += len(text)
        if total > MAX_TOTAL:
            raise ScriptError(f"Общий размер скриптов — не больше {MAX_TOTAL} символов.")
        seen.add(number)
        entry = {"number": number, "text": text}
        if "vocabulary" in item:
            vocab = item["vocabulary"]
            vocab_bytes += validate_vocabulary(vocab, prefix)
            vocab_count += len(vocab)
            if vocab_count > MAX_VOCABULARY_TOTAL or vocab_bytes > MAX_VOCABULARY_BYTES:
                raise ScriptError("Словарь превышает общий лимит 10 000 элементов или 1,5 МБ.")
            entry["vocabulary"] = vocab
        if "hideWords" in item:
            entry["hideWords"] = validate_hide_words(item["hideWords"], prefix)
        result.append(entry)
    return sorted(result, key=lambda entry: entry["number"])


def validate_hide_words(value, prefix=""):
    if not isinstance(value, dict) or not set(value) <= {"verbs", "keywords"}:
        raise ScriptError(prefix + "hideWords: нужны списки verbs и keywords.")
    result = {}
    for key in ("verbs", "keywords"):
        terms = value.get(key, [])
        if not isinstance(terms, list) or len(terms) > MAX_VOCABULARY:
            raise ScriptError(prefix + "Слишком много терминов для скрытия.")
        seen = set()
        for term in terms:
            if not isinstance(term, str) or not term.strip() or len(term) > 150 or not all(WORD.fullmatch(part) for part in term.split()):
                raise ScriptError(prefix + "Неверный термин для скрытия.")
            norm = " ".join(term.casefold().split())
            if norm in seen:
                raise ScriptError(prefix + "Повторяющийся термин: " + term)
            seen.add(norm)
        result[key] = terms
    return result


def validate_evidence(value):
    if not isinstance(value, dict) or not {"audioScriptNumber", "phrase"} <= set(value) <= {"audioScriptNumber", "phrase", "occurrence"}:
        raise ScriptError("evidence: нужны audioScriptNumber и phrase; occurrence необязателен.")
    number, phrase = value["audioScriptNumber"], value["phrase"]
    if type(number) is not int or not 0 <= number <= MAX_NUMBER or not isinstance(phrase, str) or not phrase.strip() or len(phrase) > 4000:
        raise ScriptError("Неверный номер записи или дословная фраза evidence.")
    if "occurrence" in value and (type(value["occurrence"]) is not int or not 0 <= value["occurrence"] <= MAX_TEXT):
        raise ScriptError("Неверное место фразы evidence.")
    return dict(value)


def evidence_matches(text, phrase):
    return [m.start() for m in re.finditer(re.escape(phrase), text)]


def evidence_warnings(spec):
    scripts = {s["number"]: s["text"] for s in spec.get("audioScripts", [])}
    warnings = []
    for i, q in enumerate(spec["questions"], 1):
        e = q.get("evidence")
        if not e:
            continue
        matches = evidence_matches(scripts.get(e["audioScriptNumber"], ""), e["phrase"])
        if not matches:
            warnings.append(f"Вопрос {i}: фраза evidence не найдена в записи {e['audioScriptNumber']}.")
        elif ("occurrence" in e and e["occurrence"] >= len(matches)) or (len(matches) > 1 and "occurrence" not in e):
            warnings.append(f"Вопрос {i}: выберите нужное место фразы evidence.")
    return warnings
