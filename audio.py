"""One short recording per work, kept as a file in the data folder."""
import base64
import binascii
import os
from pathlib import Path

LIMIT = 10 * 1024 * 1024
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


def find(data_dir, wid):
    """The work id must come from the database, never straight from a request."""
    for ext in TYPES:
        path = Path(data_dir) / "audio" / f"{wid}.{ext}"
        if path.is_file():
            return path
    return None


def load(data_dir, wid):
    path = find(data_dir, wid)
    if not path:
        raise AudioError("У этой работы нет аудиозаписи.", 404)
    return Sound(path.read_bytes(), TYPES[path.suffix[1:]])


def remove(data_dir, wid):
    while path := find(data_dir, wid):
        path.unlink()


def save(data_dir, wid, encoded):
    try:
        raw = base64.b64decode(encoded, validate=True) if isinstance(encoded, str) else b""
    except (binascii.Error, ValueError):
        raw = b""
    ext = kind(raw)
    if not ext:
        raise AudioError("Выберите аудиофайл MP3, M4A или WAV.")
    if len(raw) > LIMIT:
        raise AudioError("Запись больше 10 МБ. Возьмите более короткую или сожмите в MP3.", 413)
    folder = Path(data_dir) / "audio"
    folder.mkdir(mode=0o700, exist_ok=True)
    temp = folder / f"{wid}.part"
    with open(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        out.write(raw)
    remove(data_dir, wid)
    os.replace(temp, folder / f"{wid}.{ext}")
    return {"ok": True, "size": len(raw)}
