"""Verbatim listening transcripts stored in work specs, never in public files."""
MAX_TEXT = 50000
MAX_TOTAL = 200000
MAX_NUMBER = 999999
MAX_COUNT = 20

class ScriptError(ValueError):
    pass

def validate(value, *, imported=False):
    if not isinstance(value, list) or len(value) > MAX_COUNT:
        raise ScriptError(f"audioScripts: нужен список, не больше {MAX_COUNT} скриптов.")
    result, seen, total = [], set(), 0
    for i, item in enumerate(value, 1):
        prefix = f"Скрипт {i}. "
        if not isinstance(item, dict) or set(item) != {"number", "text"}:
            raise ScriptError(prefix + 'Нужны только поля number и text.')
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
        # Do not trim, normalize, split or rewrite the teacher's text.
        result.append({"number": number, "text": text})
    return sorted(result, key=lambda entry: entry["number"])
