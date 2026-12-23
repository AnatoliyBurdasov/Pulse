"""Private messages between the teacher and one pupil while a test is running."""
import datetime as dt

LENGTH = 500   # characters in one message
COUNT = 100    # messages kept in one pupil's thread

TABLE = ("CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, "
         "student TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, "
         "teacher INTEGER NOT NULL, text TEXT NOT NULL, created TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0)")


class ChatError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def is_open(work, student):
    return work["status"] == "active" and not student.get("submittedAt")


def thread(db, sid):
    rows = db.execute("SELECT id,teacher,text,created FROM messages WHERE student=? ORDER BY id", (sid,))
    return [dict(id=r[0], teacher=bool(r[1]), text=r[2], at=r[3]) for r in rows]


def add(db, work, student, data, teacher):
    if not is_open(work, student):
        raise ChatError("Переписка доступна только во время теста.", 409)
    text = data.get("text") if isinstance(data, dict) and set(data) == {"text"} else None
    text = text.strip() if isinstance(text, str) else ""
    if not 0 < len(text) <= LENGTH:
        raise ChatError(f"Напишите сообщение длиной до {LENGTH} символов.")
    if db.execute("SELECT count(*) FROM messages WHERE student=?", (student["id"],)).fetchone()[0] >= COUNT:
        raise ChatError("В этой переписке слишком много сообщений.", 409)
    db.execute("INSERT INTO messages(student,teacher,text,created) VALUES (?,?,?,?)",
               (student["id"], int(teacher), text,
                dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")))
    return {"messages": thread(db, student["id"])}


def read(db, sid):
    """The teacher has opened the thread."""
    db.execute("UPDATE messages SET seen=1 WHERE student=? AND teacher=0", (sid,))
    return {"ok": True}


def overview(db, work):
    """Threads for the teacher's live screen: {pupil id: {messages, unread}}."""
    found = {}
    rows = db.execute("SELECT m.student,m.id,m.teacher,m.text,m.created,m.seen FROM messages m "
                      "JOIN students s ON s.id=m.student WHERE s.work=? ORDER BY m.id", (work["id"],))
    for sid, mid, teacher, text, created, seen in rows:
        item = found.setdefault(sid, {"messages": [], "unread": 0})
        item["messages"].append(dict(id=mid, teacher=bool(teacher), text=text, at=created))
        if not teacher and not seen:
            item["unread"] += 1
    return found
