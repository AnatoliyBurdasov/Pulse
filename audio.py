"""Short recordings of a work, kept as files in the data folder: <work>.<number>.<type>."""
import base64
import binascii
import os
from pathlib import Path

LIMIT = 10 * 1024 * 1024
COUNT = 20
ENCODED = 4 * ((LIMIT + 2) // 3)
TYPES = {"mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav"}


class AudioError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


class Sound:
    def __init__(self, data, mime):
        self.data, self.mime = data, mime


def kind(raw):
    if raw[:3] == b"ID3" or (len(raw) > 2 and raw[0] == 0xFF and raw[1] & 0xE0 == 0xE0):
        return "mp3"
    if raw[4:8] == b"ftyp":
        return "m4a"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WAVE":
        return "wav"
    return None


def files(data_dir, wid):
    """Number -> file. The work id must come from the database, never straight from a request.
    A file without a number is the single recording saved by the previous version: number 0."""
    found = {}
    for path in (Path(data_dir) / "audio").glob(f"{wid}.*"):
        parts = path.name.split(".")
        if parts[0] != wid or parts[-1] not in TYPES:
            continue
        if len(parts) == 2:
            found[0] = path
        elif len(parts) == 3 and parts[1].isdigit():
            found[int(parts[1])] = path
    return dict(sorted(found.items()))


def numbers(data_dir, wid):
    return list(files(data_dir, wid))


def load(data_dir, wid, number):
    path = files(data_dir, wid).get(int(number)) if str(number).isdigit() else None
    if not path:
        raise AudioError("Запись не найдена.", 404)
    return Sound(path.read_bytes(), TYPES[path.suffix[1:]])


def remove(data_dir, wid, number=None):
    found = files(data_dir, wid)
    if number is not None:
        if not str(number).isdigit() or int(number) not in found:
            raise AudioError("Запись не найдена.", 404)
        found = {int(number): found[int(number)]}
    for path in found.values():
        path.unlink()


def save(data_dir, wid, encoded):
    """Adds one more recording after the existing ones."""
    try:
        raw = base64.b64decode(encoded, validate=True) if isinstance(encoded, str) else b""
    except (binascii.Error, ValueError):
        raw = b""
    ext = kind(raw)
    if not ext:
        raise AudioError("Выберите аудиофайл MP3, M4A или WAV.")
    if len(raw) > LIMIT:
        raise AudioError("Запись больше 10 МБ. Возьмите более короткую или сожмите в MP3.", 413)
    found = files(data_dir, wid)
    if len(found) >= COUNT:
        raise AudioError(f"В одной работе может быть не больше {COUNT} записей.", 409)
    number = max(found, default=0) + 1
    folder = Path(data_dir) / "audio"
    folder.mkdir(mode=0o700, exist_ok=True)
    temp = folder / f"{wid}.part"
    with open(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        out.write(raw)
    os.replace(temp, folder / f"{wid}.{number}.{ext}")
    return {"ok": True, "number": number, "size": len(raw)}
