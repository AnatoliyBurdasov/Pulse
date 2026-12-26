"""Private messages between the teacher and one pupil while a test is running."""
import base64
import binascii
import datetime as dt
import io
import json
from pathlib import Path
import tempfile
import wave

import audio

LENGTH = 500   # characters in one message
COUNT = 100    # messages kept in one pupil's thread
SECONDS = 60   # longest voice message
VOICES = 30    # voice messages kept in one pupil's thread
RATE = 16000   # the browser sends mono 16-bit WAV at this rate
WAV_LIMIT = (SECONDS + 1) * RATE * 2 + 44
ENCODED = 4 * ((WAV_LIMIT + 2) // 3)

TABLE = ("CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, "
         "student TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, "
         "teacher INTEGER NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0);"
         # The sound lives in the database, so backups and deletion of a pupil include it.
         "CREATE TABLE IF NOT EXISTS voices(message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, "
         "seconds INTEGER NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL);"
         "CREATE TABLE IF NOT EXISTS message_receipts(message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, read_at TEXT NOT NULL)")


class ChatError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def is_open(work, student):
    return work["status"] == "active" and not student.get("submittedAt")


def message(mid, teacher, text, created, seconds, read_at=None, seen=0):
    item = dict(id=mid, teacher=bool(teacher), text=text, at=created)
    if seconds is not None:
        item["voice"] = seconds
    if read_at or (not teacher and seen):
        item.update(read=True,readAt=read_at)
    return item


def thread(db, sid):
    rows = db.execute("SELECT m.id,m.teacher,m.text,m.created,v.seconds,r.read_at,m.seen FROM messages m "
                      "LEFT JOIN voices v ON v.message=m.id LEFT JOIN message_receipts r ON r.message=m.id WHERE m.student=? ORDER BY m.id", (sid,))
    return [message(*row) for row in rows]


class Voice:
    """A checked and compressed voice message, ready to be stored."""
    def __init__(self, data, mime, seconds):
        self.data, self.mime, self.seconds = data, mime, seconds


def prepare(body):
    """Check an upload and compress it. Done before the database is locked for writing."""
    encoded = body.get("voice") if isinstance(body, dict) and set(body) == {"voice"} else None
    try:
        raw = base64.b64decode(encoded, validate=True) if isinstance(encoded, str) else b""
        if len(raw) > WAV_LIMIT:
            raise ChatError(f"Голосовое сообщение длиннее {SECONDS} секунд.", 413)
        with wave.open(io.BytesIO(raw)) as source:
            if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, RATE):
                raise ChatError("Не удалось принять запись. Обновите страницу и запишите ещё раз.")
            frames = source.readframes(source.getnframes())
    except (binascii.Error, ValueError, EOFError, wave.Error):
        raise ChatError("Не удалось принять запись. Запишите ещё раз.") from None
    length = len(frames) / (RATE * 2)
    if length < 0.5:
        raise ChatError("Слишком короткая запись. Говорите чуть дольше.")
    if length > SECONDS + 1:
        raise ChatError(f"Голосовое сообщение длиннее {SECONDS} секунд.", 413)
    with tempfile.TemporaryDirectory() as folder:
        plain, small = Path(folder) / "voice.wav", Path(folder) / "voice.m4a"
        # Written anew, so nothing but the sound itself is kept.
        with wave.open(str(plain), "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(RATE)
            out.writeframes(frames)
        packed = audio.compress(plain, small)
        data = (small if packed else plain).read_bytes()
    return Voice(data, "audio/mp4" if packed else "audio/wav", max(1, min(SECONDS, round(length))))


def add(db, work, student, data, teacher):
    if not is_open(work, student):
        raise ChatError("Переписка доступна только во время теста.", 409)
    sound = data if isinstance(data, Voice) else None
    text = ""
    if not sound:
        text = data.get("text") if isinstance(data, dict) and set(data) == {"text"} else None
        text = text.strip() if isinstance(text, str) else ""
        if not 0 < len(text) <= LENGTH:
            raise ChatError(f"Напишите сообщение длиной до {LENGTH} символов.")
    if db.execute("SELECT count(*) FROM messages WHERE student=?", (student["id"],)).fetchone()[0] >= COUNT:
        raise ChatError("В этой переписке слишком много сообщений.", 409)
    if sound and db.execute("SELECT count(*) FROM voices v JOIN messages m ON m.id=v.message WHERE m.student=?",
                            (student["id"],)).fetchone()[0] >= VOICES:
        raise ChatError("Слишком много голосовых сообщений. Напишите текстом.", 409)
    row = db.execute("INSERT INTO messages(student,teacher,text,created) VALUES (?,?,?,?)",
                     (student["id"], int(teacher), text,
                      dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")))
    if sound:
        db.execute("INSERT INTO voices(message,seconds,mime,data) VALUES (?,?,?,?)",
                   (row.lastrowid, sound.seconds, sound.mime, sound.data))
    return {"messages": thread(db, student["id"])}


def voice(db, sid, mid):
    """The sound of one message, only from this pupil's own thread."""
    row = None
    if str(mid).isdigit() and len(str(mid)) <= 12:
        row = db.execute("SELECT v.data,v.mime FROM voices v JOIN messages m ON m.id=v.message "
                         "WHERE m.student=? AND m.id=?", (sid, int(mid))).fetchone()
    if not row:
        raise ChatError("Сообщение не найдено.", 404)
    return audio.Sound(bytes(row[0]), row[1])


def read(db, sid, data=None, teacher=True):
    """Acknowledge only the recipient's visible message IDs; server supplies time."""
    if data == {} or data is None:
        # Compatibility for an old teacher client: preserve its unread counter,
        # without inventing a first-view timestamp.
        if teacher:db.execute("UPDATE messages SET seen=1 WHERE student=? AND teacher=0",(sid,))
        return {"ok":True}
    ids=data.get('ids') if isinstance(data,dict) and set(data)=={'ids'} else None
    if not isinstance(ids,list) or not 0<len(ids)<=COUNT or any(type(i) is not int or i<=0 for i in ids):
        raise ChatError('Укажите сообщения, которые были видны.')
    timestamp=dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')
    for mid in set(ids):
        row=db.execute('SELECT teacher,seen FROM messages WHERE id=? AND student=?',(mid,sid)).fetchone()
        if row is None or bool(row[0])==teacher:continue
        if not (teacher and row[1]):
            db.execute('INSERT OR IGNORE INTO message_receipts VALUES (?,?)',(mid,timestamp))
        if teacher:db.execute('UPDATE messages SET seen=1 WHERE id=? AND student=?',(mid,sid))
    return {'messages':thread(db,sid)}


def unread(db):
    """Pupils with messages the teacher has not opened yet, across all works."""
    rows = db.execute("SELECT s.work,s.id,s.state,w.spec,count(*),max(m.id) FROM messages m "
                      "JOIN students s ON s.id=m.student JOIN works w ON w.id=s.work "
                      "WHERE m.teacher=0 AND m.seen=0 AND NOT s.demo GROUP BY s.id ORDER BY max(m.id) DESC")
    return [dict(work=r[0], student=r[1], name=json.loads(r[2])["name"], title=json.loads(r[3])["title"],
                 count=r[4], last=r[5]) for r in rows]


def overview(db, work):
    """Threads for the teacher's live screen: {pupil id: {messages, unread}}."""
    found = {}
    rows = db.execute("SELECT m.student,m.id,m.teacher,m.text,m.created,v.seconds,r.read_at,m.seen FROM messages m "
                      "JOIN students s ON s.id=m.student LEFT JOIN voices v ON v.message=m.id LEFT JOIN message_receipts r ON r.message=m.id "
                      "WHERE s.work=? ORDER BY m.id", (work["id"],))
    for sid, *row, seen in rows:
        item = found.setdefault(sid, {"messages": [], "unread": 0})
        item["messages"].append(message(*row,seen=seen))
        teacher = row[1]
        if not teacher and not seen:
            item["unread"] += 1
    return found
