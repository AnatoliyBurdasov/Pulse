"""Teacher-only lesson diary and explicit attendance. Activity is evidence, not attendance."""
from collections import Counter
from datetime import datetime, timezone, timedelta
import json
import secrets
import knowledge

require = knowledge.require
STATUSES = ("planned", "completed", "cancelled", "rescheduled")
EXTRA = {"sick":"excused","notice":"excused","trial":"present","noshow":"absent"}
ATTENDANCE = tuple(EXTRA) + ("unmarked", "present", "late", "absent", "excused")
FIELDS = {"title","group","startAt","endAt","status","notes","homework","nextPlan","workId","participants"}

def stamp(value):
    require(isinstance(value,str) and len(value)<=40,"Укажите корректные дату и время.")
    try:
        d=datetime.fromisoformat(value.replace("Z","+00:00"))
        require(d.tzinfo is not None and 2000<=d.year<=2100,"Укажите время с часовым поясом.")
        return d.astimezone(timezone.utc)
    except (ValueError,OverflowError):
        require(False,"Укажите корректные дату и время.")

def iso(d):
    return d.isoformat(timespec="seconds").replace("+00:00","Z")

def window(data):
    start,end=stamp(data.get("startAt")),stamp(data.get("endAt"))
    require(timedelta(0)<end-start<=timedelta(hours=24),"Конец урока должен быть позже начала (до 24 часов).")
    return start,end

def multiline(value,limit):
    require(isinstance(value,str) and len(value)<=limit and "\x00" not in value,
            f"Текст должен содержать не более {limit} символов.")
    return value.strip()

def work_spec(db,wid):
    if wid is None:return None
    require(isinstance(wid,str),"Некорректная работа.")
    row=db.execute("SELECT spec,demo FROM works WHERE id=?",(wid,)).fetchone()
    require(row and not row["demo"],"Работа не найдена или является примером.",404)
    return json.loads(row["spec"])

def validate_ids(db,ids):
    require(isinstance(ids,list) and 1<=len(ids)<=200 and all(isinstance(p,str) for p in ids),
            "Выберите от 1 до 200 учеников.")
    require(len(set(ids))==len(ids),"Ученик добавлен дважды.")
    rows=db.execute("SELECT id FROM knowledge_profiles WHERE id IN (%s)" % ",".join("?" for _ in ids),ids)
    require({r[0] for r in rows}==set(ids),"Одна из карточек не найдена.",404)

def validate(db,data):
    require(set(data)==FIELDS,"Заполните поля занятия.")
    start,end=window(data)
    status=data["status"]
    require(status in STATUSES,"Выберите статус урока.")
    require(status!="completed" or start<=datetime.now(timezone.utc),"Нельзя отметить будущий урок проведённым.")
    roster=data["participants"]
    require(isinstance(roster,list) and 1<=len(roster)<=200,"Выберите от 1 до 200 учеников.")
    require(all(isinstance(p,dict) and set(p)=={"profileId","attendance","note"} for p in roster),
            "Проверьте список учеников.")
    validate_ids(db,[p["profileId"] for p in roster])
    for p in roster:
        require(p["attendance"] in ATTENDANCE,"Выберите допустимый статус посещаемости.")
    work_spec(db,data["workId"])
    spec=dict(title=knowledge.caption(data["title"],200,True),group=knowledge.caption(data["group"],160),
              startAt=iso(start),endAt=iso(end),status=status,notes=multiline(data["notes"],4000),
              homework=multiline(data["homework"],4000),nextPlan=multiline(data["nextPlan"],4000))
    participants=[dict(profileId=p["profileId"],attendance=p["attendance"],note=multiline(p["note"],2000)) for p in roster]
    return spec,participants,data["workId"]

def attendance_stats(entries):
    """Only held lessons and explicitly marked attendance count toward percentage."""
    held=[a for a in entries if a["status"]=="completed"]
    counts=Counter(EXTRA.get(a["attendance"],a["attendance"]) for a in held)
    present=counts["present"]+counts["late"]
    marked=len(held)-counts["unmarked"]
    return dict(held=len(held),marked=marked,present=present,late=counts["late"],
                absent=counts["absent"],excused=counts["excused"],unmarked=counts["unmarked"],
                percent=round(100*present/marked,1) if marked else None)

def row_by_id(db,lid):
    r=db.execute("SELECT * FROM journal_lessons WHERE id=?",(lid,)).fetchone()
    require(r,"Запись урока не найдена.",404)
    return r

def roster_for(db,lid):
    special=json.loads(row_by_id(db,lid)["spec"]).get("special",{})
    return [dict(profileId=r["profile_id"],name=r["name"],group=r["group_label"],attendance=special.get(r["profile_id"],r["attendance"]),note=r["note"])
            for r in db.execute("""SELECT a.*,p.name,p.group_label FROM journal_attendance a
              JOIN knowledge_profiles p ON p.id=a.profile_id WHERE lesson_id=? ORDER BY a.position""",(lid,))]

def activity(db,data):
    require(set(data)=={"workId","startAt","endAt","profileIds"},"Укажите тест, время урока и участников.")
    start,end=window(data);ids=data["profileIds"];validate_ids(db,ids)
    wid=data["workId"];require(wid is not None,"Выберите тест.")
    w=work_spec(db,wid)
    vals={pid:{"startedAt":None,"submittedAt":None,"lastSeen":None} for pid in ids}
    def inside(value):
        if not isinstance(value,str) or not value:return None
        try:
            dt=datetime.fromisoformat(value.replace("Z","+00:00"))
            return iso(dt.astimezone(timezone.utc)) if dt.tzinfo is not None and start<=dt<=end else None
        except (ValueError,OverflowError):
            return None
    for r in db.execute("""SELECT s.id,s.state,COALESCE(a.profile_id,l.profile_id) AS owner
        FROM students s LEFT JOIN profile_attempts a ON a.attempt_id=s.id
        LEFT JOIN knowledge_links l ON l.attempt_id=s.id WHERE s.work=? AND s.demo=0""",(wid,)):
        pid=r["owner"]
        if pid not in vals:continue
        snapshots=[json.loads(r["state"])]
        # Preserve evidence from any completed earlier retry of the same work.
        snapshots.extend(json.loads(a[0]) for a in db.execute("SELECT state FROM homework_attempts WHERE student_id=?",(r["id"],)))
        v=vals[pid]
        for s in snapshots:
            for key in ("startedAt","submittedAt","lastSeen"):
                t=inside(s.get(key))
                if t and (not v[key] or (t<v[key] if key=="startedAt" else t>v[key])):
                    v[key]=t
    return {"workTitle":w["title"],"activity":[{"profileId":pid,**v} for pid,v in vals.items()]}

def detail(db,lid):
    r=row_by_id(db,lid);spec=json.loads(r["spec"]);people=roster_for(db,lid)
    return dict(id=lid,revision=r["revision"],createdAt=r["created"],updatedAt=r["updated"],
                **{k:v for k,v in spec.items() if k!="special"},workId=r["work_id"],participants=people,
                activity=activity(db,{"workId":r["work_id"],"startAt":spec["startAt"],"endAt":spec["endAt"],
                                      "profileIds":[p["profileId"] for p in people]})["activity"] if r["work_id"] else [])

def write(db,lid,data,now,update=False):
    if update:
        r=row_by_id(db,lid)
        require(type(data.get("revision")) is int and data["revision"]==r["revision"],
                "Запись изменилась. Обновите журнал и откройте урок заново.",409)
        data={k:v for k,v in data.items() if k!="revision"}
    spec,roster,wid=validate(db,data)
    special={p["profileId"]:p["attendance"] for p in roster if p["attendance"] in EXTRA}
    if special:spec["special"]=special
    packed=json.dumps(spec,ensure_ascii=False,separators=(",",":"))
    if update:
        db.execute("UPDATE journal_lessons SET spec=?,work_id=?,updated=?,revision=revision+1 WHERE id=?",(packed,wid,now,lid))
        db.execute("DELETE FROM journal_attendance WHERE lesson_id=?",(lid,))
    else:
        db.execute("INSERT INTO journal_lessons(id,spec,work_id,created,updated,revision) VALUES(?,?,?,?,?,1)",(lid,packed,wid,now,now))
    db.executemany("INSERT INTO journal_attendance(lesson_id,profile_id,attendance,note,position) VALUES(?,?,?,?,?)",
                   [(lid,p["profileId"],EXTRA.get(p["attendance"],p["attendance"]),p["note"],i) for i,p in enumerate(roster)])
    return detail(db,lid)

def catalog(db):
    profiles=[dict(id=r["id"],name=r["name"],group=r["group_label"]) for r in db.execute(
        "SELECT id,name,group_label FROM knowledge_profiles ORDER BY name,id")]
    works=[]
    for r in db.execute("SELECT id,spec FROM works WHERE demo=0 ORDER BY updated DESC,id"):
        w=json.loads(r["spec"])
        works.append(dict(id=r["id"],title=w["title"],group=w["group"],status=w["status"]))
    grouped={}
    for r in db.execute("""SELECT a.lesson_id,a.profile_id,a.attendance,p.name
          FROM journal_attendance a JOIN knowledge_profiles p ON p.id=a.profile_id ORDER BY a.position"""):
        grouped.setdefault(r["lesson_id"],[]).append(dict(profileId=r["profile_id"],attendance=r["attendance"],name=r["name"]))
    lessons=[]
    for r in db.execute("SELECT id,spec,work_id,revision FROM journal_lessons"):
        s=json.loads(r["spec"]);people=grouped.get(r["id"],[])
        for item in people:item["attendance"]=s.get("special",{}).get(item["profileId"],item["attendance"])
        lessons.append(dict(id=r["id"],revision=r["revision"],workId=r["work_id"],participants=people,
            **{k:s[k] for k in ("title","group","startAt","endAt","status")},
            stats=attendance_stats([{"status":s["status"],"attendance":p["attendance"]} for p in people])))
    lessons.sort(key=lambda l:(l["startAt"],l["id"]),reverse=True)
    return dict(profiles=profiles,works=works,lessons=lessons)

def profile_summary(db,pid):
    entries=[]
    for r in db.execute("""SELECT l.id,l.spec,l.work_id,a.attendance,a.note FROM journal_attendance a
              JOIN journal_lessons l ON l.id=a.lesson_id WHERE a.profile_id=?""",(pid,)):
        s=json.loads(r["spec"])
        entries.append(dict(id=r["id"],workId=r["work_id"],attendance=s.pop("special",{}).get(pid,r["attendance"]),individualNote=r["note"],**s))
    entries.sort(key=lambda a:(a["startAt"],a["id"]),reverse=True)
    return dict(stats=attendance_stats(entries),recent=entries[:8],total=len(entries))

def route(db,path,method,data,now):
    if path==["journal","payments"]:
        import payments
        return payments.route(db,method,data)
    if path==["journal","desk"]:
        require(False,"Обновите страницу и откройте «Оплаты».",410)
    if path==["journal"]:
        if method=="GET":return catalog(db)
        if method=="POST":return write(db,secrets.token_hex(12),data,now)
    if path==["journal","activity"] and method=="POST":return activity(db,data)
    if len(path)==2:
        lid=path[1]
        if method=="GET":return detail(db,lid)
        if method=="PATCH":return write(db,lid,data,now,True)
        if method=="DELETE":
            r=row_by_id(db,lid)
            require(set(data)=={"revision"} and type(data["revision"]) is int and data["revision"]==r["revision"],
                    "Запись изменилась. Обновите журнал.",409)
            db.execute("DELETE FROM journal_lessons WHERE id=?",(lid,))
            return {"ok":True}
    require(False,"Страница не найдена.",404)
