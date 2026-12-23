"""Private profile avatars, stored as small canonical PNGs. No external image service."""
import base64
import binascii
from dataclasses import dataclass
import hashlib
import struct
import zlib

from knowledge import require, profile

SIZE = 192
PIXELS = SIZE * SIZE * 3
ENCODED = (PIXELS + 2) // 3 * 4

@dataclass(frozen=True)
class Picture:
    data: bytes

def _chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", binascii.crc32(kind + data) & 0xffffffff)

def png_from_rgb(value):
    # The browser decodes the chosen photo, crops and sends exactly 192x192
    # opaque RGB pixels. Reject every other format/size; never keep the
    # original file, EXIF, filename, potentially active markup or image headers.
    require(isinstance(value, str) and len(value) == ENCODED, "Неверный размер изображения.")
    try:
        pixels = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        require(False, "Не удалось прочитать изображение.")
    require(len(pixels) == PIXELS, "Неверный размер изображения.")
    stride = SIZE * 3
    raw = b"".join(b"\x00" + pixels[i:i+stride] for i in range(0, PIXELS, stride))
    header = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", header) + _chunk(b"IDAT", zlib.compress(raw, 6)) + _chunk(b"IEND", b"")

def picture(db, pid):
    row = db.execute("SELECT png FROM profile_avatars WHERE profile_id=?", (pid,)).fetchone()
    return bytes(row[0]) if row else None

def data_url(db, pid):
    image = picture(db, pid)
    return "data:image/png;base64," + base64.b64encode(image).decode("ascii") if image else None

def route(db, pid, method, data):
    profile(db, pid)
    if method == "GET":
        image = picture(db, pid)
        require(image, "Фото ещё не добавлено.", 404)
        return Picture(image)
    if method == "PATCH":
        require(set(data) == {"rgb"}, "Выберите фотографию.")
        image = png_from_rgb(data["rgb"])
        version = hashlib.sha256(image).hexdigest()[:24]
        db.execute("""INSERT INTO profile_avatars(profile_id,png,version) VALUES(?,?,?)
                      ON CONFLICT(profile_id) DO UPDATE SET png=excluded.png,version=excluded.version""",
                   (pid, image, version))
        return {"avatarVersion": version}
    if method == "DELETE":
        require(not data, "Неверные параметры удаления.")
        db.execute("DELETE FROM profile_avatars WHERE profile_id=?", (pid,))
        return {"avatarVersion": None}
    require(False, "Метод недоступен.", 405)
