"""Short recordings of a work, kept as files in the data folder: <work>.<number>.<type>."""
import base64
import binascii
import os
from pathlib import Path
import subprocess
import threading

SAVE_LOCK = threading.Lock()

LIMIT = 10 * 1024 * 1024
COUNT = 20
ENCODED = 4 * ((LIMIT + 2) // 3)
TYPES = {"mp3": "audio/mpeg", "m4a": "audio/mp4", "wav": "audio/wav"}
# macOS has this encoder built in. Elsewhere the recording is simply stored as uploaded.
ENCODER = "/usr/bin/afconvert"
BITRATE = 64000     # mono AAC: transparent for speech
WORTH = 0.8         # keep the copy only if it saves at least a fifth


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
    for key, path in found.items():
        path.unlink()
        # The untouched upload, kept beside the smaller copy.
        stem = wid if key == 0 else f"{wid}.{key}"
        for ext in TYPES:
            (Path(data_dir) / "audio_original" / f"{stem}.{ext}").unlink(missing_ok=True)


def compress(source, target):
    """True when `target` now holds a clearly smaller speech-quality copy of `source`."""
    if not os.access(ENCODER, os.X_OK):
        return False
    try:
        done = subprocess.run(
            [ENCODER, str(source), str(target), "-f", "m4af", "-d", "aac",
             "-b", str(BITRATE), "-s", "2", "-q", "127", "-c", "1", "--mix"],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
        if done.returncode == 0 and 0 < target.stat().st_size <= source.stat().st_size * WORTH:
            os.chmod(target, 0o600)
            return True
    except (OSError, subprocess.SubprocessError):
        pass
    target.unlink(missing_ok=True)
    return False


def save(data_dir, wid, encoded, number=None):
    """Add a recording after existing ones, or to a named empty script slot."""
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
    folder = Path(data_dir) / "audio"
    folder.mkdir(mode=0o700, exist_ok=True)
    # A name of its own, so that two uploads at once cannot overwrite each other.
    temp = folder / f"{wid}.{os.urandom(6).hex()}.part"
    with open(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:
        out.write(raw)
    small = temp.with_suffix(".small")
    smaller = compress(temp, small)
    try:
        with SAVE_LOCK:
            found = files(data_dir, wid)
            if len(found) >= COUNT:
                raise AudioError(f"В одной работе может быть не больше {COUNT} записей.", 409)
            number = number if number is not None else max(found, default=0) + 1
            if type(number) is not int or not 1 <= number <= 999999:
                raise AudioError("Номер записи: целое число от 1 до 999999.")
            if number in found:
                raise AudioError("Запись с таким номером уже есть. Сначала уберите её.", 409)
            if not smaller:
                os.replace(temp, folder / f"{wid}.{number}.{ext}")
                return {"ok": True, "number": number, "size": len(raw), "original": len(raw)}
            originals = Path(data_dir) / "audio_original"
            originals.mkdir(mode=0o700, exist_ok=True)
            os.replace(temp, originals / f"{wid}.{number}.{ext}")
            size = small.stat().st_size
            os.replace(small, folder / f"{wid}.{number}.m4a")
            return {"ok": True, "number": number, "size": size, "original": len(raw)}
    finally:
        temp.unlink(missing_ok=True)
        small.unlink(missing_ok=True)
