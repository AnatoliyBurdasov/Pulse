"""Permanent pupil credentials and attempt ownership.

The code is a high-entropy bearer secret, issued once to the teacher. Only its
digest is persisted. No name-based account matching and no code in URLs.
"""
import base64
import hashlib
import json
import re
import secrets
import knowledge

def require(ok,message,status=400):
    knowledge.require(ok,message,status)

def canonical(code):
    if not isinstance(code,str) or len(code)>64:return None
    s=re.sub(r"[\s-]","",code).upper()
    if s.startswith("P") and len(s)==17:s=s[1:]
    return s if re.fullmatch(r"[A-Z2-7]{16}",s) else None

def code_digest(code):
    return hashlib.sha256(("pulse-profile-v1:"+code).encode("ascii")).hexdigest()

def issue(db,pid,now):
    knowledge.profile(db,pid)
    raw=base64.b32encode(secrets.token_bytes(10)).decode("ascii")
    # 80 random bits. Check rare digest collision instead of replacing another profile.
    while db.execute("SELECT 1 FROM profile_credentials WHERE code_hash=?",(code_digest(raw),)).fetchone():
        raw=base64.b32encode(secrets.token_bytes(10)).decode("ascii")
    db.execute("INSERT INTO profile_credentials(profile_id,code_hash,issued_at) VALUES(?,?,?) "
        "ON CONFLICT(profile_id) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at",
        (pid,code_digest(raw),now))
    revoke_sessions(db,pid)
    return {"code":"P-"+"-".join(raw[i:i+4] for i in range(0,16,4)),"issuedAt":now}

def revoke_sessions(db,pid):
    db.execute("DELETE FROM sessions WHERE student IN (SELECT attempt_id FROM profile_attempts WHERE profile_id=?)",(pid,))
    db.execute("DELETE FROM cabinet_sessions WHERE profile_id=?",(pid,))

def revoke(db,pid):
    knowledge.profile(db,pid)
    db.execute("DELETE FROM profile_credentials WHERE profile_id=?",(pid,))
    revoke_sessions(db,pid)
    return {"ok":True}

def authenticate(db,code):
    raw=canonical(code)
    row=db.execute("SELECT profile_id FROM profile_credentials WHERE code_hash=?",(code_digest(raw),)).fetchone() if raw else None
    require(row is not None,"Неверный или отключённый персональный код. Обратитесь к преподавателю.",401)
    return knowledge.profile(db,row["profile_id"])

def owned(db,attempt_id):
    row=db.execute("SELECT profile_id FROM profile_attempts WHERE attempt_id=?",(attempt_id,)).fetchone()
    return row["profile_id"] if row else None

def get_attempt(db,work,profile,new_student,mark_presence,store_student,ngrok):
    wid,pid=work["id"],profile["id"]
    require(not work.get("demo"),"Для демонстрационной работы используйте обычный вход.",409)
    # Already authenticated attempt (including an unfinished one).
    row=db.execute("SELECT s.id,s.state FROM profile_attempts a JOIN students s ON s.id=a.attempt_id "
                   "WHERE a.work_id=? AND a.profile_id=?",(wid,pid)).fetchone()
    if row:
        s=json.loads(row["state"])
        # The display name remains the name at original participation; changing
        # the permanent profile label does not change historical exports.
        mark_presence(s,work,ngrok);store_student(db,s)
        return s
    # A teacher linked this historical attempt to this exact profile. Promote it
    # on successful code login; never infer ownership using a matching name.
    row=db.execute("SELECT s.id,s.state FROM knowledge_links l JOIN students s ON s.id=l.attempt_id "
        "WHERE s.work=? AND l.profile_id=? AND s.demo=0",(wid,pid)).fetchone()
    if row:
        sid=row["id"]
        require(owned(db,sid) in (None,pid),"Результат принадлежит другой карточке.",409)
        # Revoke old guest sessions; PIN login is no longer allowed.
        db.execute("DELETE FROM sessions WHERE student=?",(sid,))
        db.execute("UPDATE students SET pin_hash=NULL WHERE id=?",(sid,))
        s=json.loads(row["state"])
    else:
        require(work["status"]=="active","Работа завершена. Войти можно только в ранее начатую работу.",409)
        s=new_student(profile["name"],len(work["questions"]));sid=s["id"]
        # Duplicate names intentionally allowed between two authenticated pupils.
        # A namespaced key is never used for guest authentication.
        db.execute("INSERT INTO students(id,work,name_key,pin_hash,demo,state) VALUES(?,?,?,?,?,?)",
                   (sid,wid,"\x00profile:"+pid,None,0,json.dumps(s,ensure_ascii=False,separators=(",",":"))))
    db.execute("INSERT INTO profile_attempts(work_id,profile_id,attempt_id) VALUES(?,?,?)",(wid,pid,sid))
    mark_presence(s,work,ngrok);store_student(db,s)
    # If a previously linked attempt was already submitted, its existing link
    # is kept. New attempts become history only after submission.
    return s

def auto_link(db,work,s):
    if not s.get("submittedAt"):return
    pid=owned(db,s["id"])
    if pid is None:return
    current=db.execute("SELECT profile_id FROM knowledge_links WHERE attempt_id=?",(s["id"],)).fetchone()
    require(current is None or current[0]==pid,"Результат уже связан с другой карточкой.",409)
    if current:return
    other=db.execute("SELECT 1 FROM knowledge_links l JOIN students s ON s.id=l.attempt_id "
        "WHERE l.profile_id=? AND s.work=?",(pid,work["id"])).fetchone()
    require(not other,"В карточке уже есть другая работа этого теста. Обратитесь к преподавателю.",409)
    db.execute("INSERT INTO knowledge_links(attempt_id,profile_id) VALUES(?,?)",(s["id"],pid))
