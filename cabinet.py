"""Student cabinet: explicit assignments, separate identity sessions, safe result projection."""
import hashlib
import json
import secrets
import time
import re
import knowledge
import homework
import work_trash
import avatars

TTL = 8 * 3600
def require(ok,message,status=400):
    knowledge.require(ok,message,status)
def digest(token):
    return hashlib.sha256(token.encode("utf8")).hexdigest()

def cleanup(db):
    db.execute("DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM cabinet_launches WHERE cabinet_hash IN (SELECT token_hash FROM cabinet_sessions WHERE expires<=?))",(int(time.time()),))
    db.execute("DELETE FROM cabinet_sessions WHERE expires<=?",(int(time.time()),))

def end(db,token_hash):
    db.execute("DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM cabinet_launches WHERE cabinet_hash=?)",(token_hash,))
    db.execute("DELETE FROM cabinet_sessions WHERE token_hash=?",(token_hash,))

def start(db,pid,old_hash):
    cleanup(db)
    end(db,old_hash)
    raw=secrets.token_urlsafe(32)
    db.execute("INSERT INTO cabinet_sessions VALUES (?,?,?)",(digest(raw),pid,int(time.time())+TTL))
    return raw

def owner(db,token):
    row=db.execute("SELECT s.profile_id FROM cabinet_sessions s JOIN profile_credentials c ON c.profile_id=s.profile_id WHERE s.token_hash=? AND s.expires>?",(digest(token),int(time.time()))).fetchone()
    return row[0] if row else None

def private(db,wid):
    return bool(db.execute("SELECT 1 FROM cabinet_private_works WHERE work_id=?",(wid,)).fetchone())

def assigned(db,wid,pid):
    return bool(pid and db.execute("SELECT 1 FROM cabinet_assignments WHERE work_id=? AND profile_id=?",(wid,pid)).fetchone())

def attempt(db,wid,pid):
    if not pid:return None
    row=db.execute("""SELECT s.state FROM students s WHERE s.work=? AND s.demo=0 AND
       (EXISTS(SELECT 1 FROM profile_attempts a WHERE a.attempt_id=s.id AND a.profile_id=?)
        OR EXISTS(SELECT 1 FROM knowledge_links l WHERE l.attempt_id=s.id AND l.profile_id=?))""",(wid,pid,pid)).fetchone()
    return json.loads(row[0]) if row else None

def allowed(db,wid,pid):
    return bool(pid and not work_trash.contains(db,wid) and (assigned(db,wid,pid) if private(db,wid) else attempt(db,wid,pid)))

def ensure(db,wid,pid):
    require(allowed(db,wid,pid),"Эта работа не назначена вашему профилю. Откройте кабинет ученика.",403)

def add(db,pid,wid,now):
    knowledge.profile(db,pid)
    require(not work_trash.contains(db,wid),"Сначала восстановите работу из корзины.",409)
    r=db.execute("SELECT demo,spec FROM works WHERE id=?",(wid,)).fetchone()
    require(r and not r["demo"],"Работа не найдена или является примером.",404)
    if assigned(db,wid,pid):return {"ok":True}
    w=json.loads(r["spec"])
    require(w["status"] in ("draft","active"),"Нельзя назначить завершённую работу. Создайте копию.",409)
    if not private(db,wid):
        require(not db.execute("SELECT 1 FROM students WHERE work=?",(wid,)).fetchone(),
                "В общей работе уже есть участники. Создайте копию для персонального назначения.",409)
    db.execute("INSERT OR IGNORE INTO cabinet_private_works VALUES (?)",(wid,))
    db.execute("INSERT INTO cabinet_assignments VALUES (?,?,?)",(wid,pid,now))
    return {"ok":True}

def remove(db,pid,wid):
    knowledge.profile(db,pid)
    require(assigned(db,wid,pid),"Назначение не найдено.",404)
    require(not attempt(db,wid,pid),"Ученик уже начал работу. Для прекращения приёма завершите её; история сохранится.",409)
    db.execute("DELETE FROM cabinet_assignments WHERE work_id=? AND profile_id=?",(wid,pid))
    # Keep private marker even after the last assignment; never silently publish.
    return {"ok":True}

def manage(db,pid):
    p=knowledge.profile(db,pid)
    entries=[]
    for r in db.execute("""SELECT w.id,w.spec, EXISTS(SELECT 1 FROM cabinet_private_works v WHERE v.work_id=w.id) AS private,
        EXISTS(SELECT 1 FROM cabinet_assignments a WHERE a.work_id=w.id AND a.profile_id=?) AS assigned,
        EXISTS(SELECT 1 FROM students s WHERE s.work=w.id) AS has_students
        FROM works w WHERE w.demo=0 ORDER BY w.updated DESC,w.id""",(pid,)):
        w=json.loads(r["spec"])
        if not r["assigned"] and (w["status"]=="closed" or (r["has_students"] and not r["private"])):continue
        st=attempt(db,r["id"],pid) if r["assigned"] else None
        hw=homework.summary(db,w,homework.rule(db,r["id"],pid),st,True) if r["assigned"] else None
        entries.append(dict(id=r["id"],title=w["title"],subject=w["subject"],group=w["group"],status=w["status"],
                            assigned=bool(r["assigned"]),private=bool(r["private"]),questions=len(w["questions"]),
                            started=bool(st),homework=hw))
    return {"profile":p,"works":entries}

def dashboard(db,pid):
    p=knowledge.profile(db,pid)
    entries=[];topics={};trend=[]
    for r in db.execute("""SELECT w.id,w.spec,w.updated,a.assigned_at
          FROM works w LEFT JOIN cabinet_assignments a ON a.work_id=w.id AND a.profile_id=?
          WHERE w.demo=0 AND (a.profile_id IS NOT NULL OR
            EXISTS(SELECT 1 FROM profile_attempts x WHERE x.work_id=w.id AND x.profile_id=?) OR
            EXISTS(SELECT 1 FROM knowledge_links l JOIN students s ON s.id=l.attempt_id WHERE s.work=w.id AND l.profile_id=?))
          ORDER BY w.updated DESC,w.id""",(pid,pid,pid)):
        w=json.loads(r["spec"]);wid=r["id"]
        trashed=work_trash.contains(db,wid)
        if w["status"]=="draft":continue
        s=attempt(db,wid,pid)
        submitted=s.get("submittedAt") if s else None
        status="submitted" if submitted else "closed" if w["status"]=="closed" else "in_progress" if s else "new"
        hw=homework.summary(db,w,homework.rule(db,wid,pid),s)
        reveal=bool(submitted and w["showResults"])
        score=None;feedback=""
        if reveal:
            earned=possible=0;checked=0;missed=0
            for q,g in zip(w["questions"],s.get("grades",[])):
                if not knowledge.valid_grade(g,q["points"]):continue
                earned+=g;possible+=q["points"];checked+=1
                if g<q["points"]:missed+=1
                name=q.get("topic") or "Без темы"
                key=(w["subject"],knowledge.norm(name))
                t=topics.setdefault(key,dict(subject=w["subject"],topic=name,earned=0,possible=0,checked=0))
                t["earned"]+=g;t["possible"]+=q["points"];t["checked"]+=1
            score=dict(earned=earned,possible=possible,checked=checked,total=len(w["questions"]),
                       percent=round(100*earned/possible,2) if possible else None)
            if not hw or homework.final_keys(db,w,s,hw):
                if w.get("practiceEnabled",True):
                    score["practiceCount"]=missed
                else:
                    score["practiceDisabled"]=True
                feedback=s.get("feedback","")
            if checked==len(w["questions"]) and possible:
                trend.append(dict(title="Архивный результат" if trashed else w["title"],subject=w["subject"],date=submitted,percent=score["percent"]))
        if not trashed:entries.append(dict(id=wid,title=w["title"],subject=w["subject"],status=status,questionCount=len(w["questions"]),
            assigned=bool(r["assigned_at"]),assignedAt=r["assigned_at"],submittedAt=submitted,
            answered=answered_count(w["questions"],s.get("answers",[])) if s and not submitted else None,
            canOpen=bool(allowed(db,wid,pid) and (w["status"]=="active" or s)
                         and (not hw or not hw["blocked"] or submitted)),score=score,feedback=feedback,
            resultsVisible=reveal,homework=hw))
    for t in topics.values():t["percent"]=round(t["earned"]/t["possible"]*100,2)
    return dict(profile={**{k:p[k] for k in ("name","group")}, "avatar":avatars.data_url(db,pid)},works=entries,
        topics=sorted(topics.values(),key=lambda t:(t["subject"],t["percent"],t["topic"])),
        trend=sorted(trend,key=lambda x:x["date"]))

def answered_count(questions, answers):
    total=0
    for q,a in zip(questions,answers):
        if not a.strip():continue
        if q["type"] in ("order","gaps"):
            try:
                vals=json.loads(a)
                if not isinstance(vals,list):continue
                if q["type"]=="order":
                    if len(vals)!=len(q["options"]) or not all(type(x) is int for x in vals) or set(vals)!=set(range(len(q["options"]))):continue
                elif len(vals)!=len(q["gaps"]) or not all(isinstance(x,str) and x.strip() for x in vals):continue
            except (ValueError,TypeError,RecursionError):continue
        total+=1
    return total


def homework_list(db):
    rows=[]
    for r in db.execute("""SELECT w.id,w.spec,a.profile_id FROM homework_rules a
                           JOIN works w ON w.id=a.work_id WHERE w.demo=0 ORDER BY w.updated DESC,w.id"""):
        w=json.loads(r["spec"]);pid=r["profile_id"];wid=r["id"]
        p=knowledge.profile(db,pid)
        st=attempt(db,wid,pid)
        rows.append(dict(workId=wid,profileId=pid,title=w["title"],name=p["name"],group=p["group"],
                         subject=w["subject"],questionCount=len(w["questions"]),answered=answered_count(w["questions"],st["answers"]) if st else 0,
                         homework=homework.summary(db,w,homework.rule(db,wid,pid),st,True)))
    return rows
