"""Per-profile homework rules and immutable completed attempt history."""
import datetime as dt
import json
import knowledge

require = knowledge.require

def instant(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))

def utcnow():
    return dt.datetime.now(dt.timezone.utc)

def rule(db, wid, pid):
    if not pid:
        return None
    r = db.execute("SELECT due_at,max_attempts,allow_late FROM homework_rules WHERE work_id=? AND profile_id=?", (wid,pid)).fetchone()
    return dict(dueAt=r[0],maxAttempts=r[1],allowLate=bool(r[2])) if r else None

def rule_for_student(db, wid, s):
    if not s:
        return None
    row = db.execute("SELECT profile_id FROM profile_attempts WHERE attempt_id=? AND work_id=?", (s["id"],wid)).fetchone()
    return rule(db,wid,row[0]) if row else None

def expired(r):
    return bool(r and r["dueAt"] and utcnow() >= instant(r["dueAt"]))

def blocked(r):
    return bool(expired(r) and not r["allowLate"])

def archive(db,s):
    if not s:
        return []
    return [dict(number=x[0],state=json.loads(x[1])) for x in db.execute(
        "SELECT attempt_no,state FROM homework_attempts WHERE student_id=? ORDER BY attempt_no",(s["id"],))]

def attempt_number(db,s):
    return 1+db.execute("SELECT count(*) FROM homework_attempts WHERE student_id=?",(s["id"],)).fetchone()[0]

def score(work,s):
    grades=[(g,q["points"]) for q,g in zip(work["questions"],s["grades"]) if knowledge.valid_grade(g,q["points"])]
    earned=sum(g for g,p in grades); possible=sum(p for g,p in grades)
    return dict(earned=earned,possible=possible,checked=len(grades),total=len(work["questions"]),
                percent=round(100*earned/possible,2) if possible else None)

def checked(work,s):
    return score(work,s)["checked"]==len(work["questions"])

def summary(db,work,r,s,teacher=False):
    if not r:return None
    archives=archive(db,s)
    n=len(archives)+1 if s else 0
    submitted=s.get("submittedAt") if s else None
    late=bool(submitted and r["dueAt"] and instant(submitted)>=instant(r["dueAt"]))
    overdue=bool(not submitted and expired(r) and work["status"]!="draft")
    status=("draft" if work["status"]=="draft" else "late" if late else "submitted" if submitted
            else "overdue" if overdue else "closed" if work["status"]=="closed" else "in_progress" if s else "new")
    records=archives+([dict(number=n,state=s)] if submitted else [])
    history=[dict(number=a["number"],submittedAt=a["state"]["submittedAt"],
                 score=score(work,a["state"]) if teacher or work["showResults"] else None) for a in records]
    return dict(**r,status=status,attemptNumber=n,completedAttempts=len(records),overdue=overdue,
                blocked=blocked(r),late=late,canRetry=bool(submitted and n<r["maxAttempts"] and
                work["status"]=="active" and not blocked(r) and checked(work,s)),
                waitingForReview=bool(submitted and n<r["maxAttempts"] and not checked(work,s)),
                history=history)

def settings(db, wid, pid, work, s, data):
    existing=rule(db,wid,pid)
    if data.get("enabled") is False:
        require(set(data)=={"enabled"},"Некорректные настройки.")
        require(not s,"После начала работы нельзя отключать режим ДЗ.",409)
        db.execute("DELETE FROM homework_rules WHERE work_id=? AND profile_id=?",(wid,pid))
        return None
    require(set(data)=={"enabled","dueAt","maxAttempts","allowLate"} and data["enabled"] is True,
            "Укажите настройки домашней работы.")
    due=data["dueAt"]; limit=data["maxAttempts"]; late=data["allowLate"]
    require(type(limit) is int and 1<=limit<=5 and type(late) is bool,"От 1 до 5 попыток; выберите политику срока.")
    if due is not None:
        try:
            require(isinstance(due,str) and len(due)<=40,"Некорректный срок.")
            d=instant(due)
            require(d.tzinfo is not None and 2000<=d.year<=2100,"Укажите дату со временем и часовым поясом.")
            due=d.astimezone(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00","Z")
        except (ValueError,OverflowError,TypeError):
            require(False,"Некорректный срок сдачи.")
    require(work["status"]!="closed","Сначала возобновите работу.",409)
    require(not s or existing,"Ученик уже начал обычную работу. Назначьте копию как ДЗ.",409)
    require(not s or limit==existing["maxAttempts"],"После начала нельзя изменять число попыток.",409)
    db.execute("""INSERT INTO homework_rules(work_id,profile_id,due_at,max_attempts,allow_late)
                  VALUES(?,?,?,?,?) ON CONFLICT(work_id,profile_id) DO UPDATE SET
                  due_at=excluded.due_at,max_attempts=excluded.max_attempts,allow_late=excluded.allow_late""",
               (wid,pid,due,limit,int(late)))
    return rule(db,wid,pid)

def retry(db,work,s,r,expected,now):
    require(s and r,"Домашнее задание не найдено.",404)
    state=summary(db,work,r,s)
    require(type(expected) is int and expected==state["attemptNumber"],"Попытка изменилась. Обновите кабинет.",409)
    require(state["canRetry"],"Повторная попытка недоступна: проверьте срок, лимит и завершение проверки.",409)
    db.execute("INSERT INTO homework_attempts VALUES (?,?,?)",(s["id"],expected,json.dumps(s,ensure_ascii=False)))
    db.execute("DELETE FROM sessions WHERE student=?",(s["id"],))
    return dict(s,answers=[""]*len(work["questions"]),grades=[None]*len(work["questions"]),
                revisionNumber=s.get("revisionNumber",0)+1,feedback="",startedAt=now,lastSeen=now,submittedAt=None)

def final_keys(db,work,s,r=None):
    r=r or rule_for_student(db,work["id"],s)
    return not r or bool(s.get("submittedAt") and attempt_number(db,s)>=r["maxAttempts"])
