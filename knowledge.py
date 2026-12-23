"""Teacher-only longitudinal report. Explicit identity links; no AI or grade mutation."""
import hashlib
import json
import math
import re
import secrets
import unicodedata

class KnowledgeError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status

def require(ok, message, status=400):
    if not ok:
        raise KnowledgeError(message, status)

def norm(value):
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).split()).casefold()

def caption(value, limit, required=False):
    require(isinstance(value, str), "Проверьте имя и группу.")
    value = " ".join(value.split())
    require(len(value) <= limit and "\x00" not in value and (value or not required),
            "Укажите имя и проверьте длину полей.")
    return value

def ids_of(data, empty=False):
    ids = data.get("attemptIds", [])
    require(isinstance(ids, list) and (empty or ids) and len(ids) <= 250 and
            all(isinstance(x, str) and re.fullmatch(r"[0-9a-f]{24}", x) for x in ids) and
            len(ids) == len(set(ids)), "Выберите от 1 до 250 разных результатов.")
    return ids

def profile(db, pid):
    row = db.execute("SELECT id,name,group_label FROM knowledge_profiles WHERE id=?", (pid,)).fetchone()
    require(row is not None, "Карточка ученика не найдена.", 404)
    access=db.execute("SELECT issued_at FROM profile_credentials WHERE profile_id=?",(pid,)).fetchone()
    reserved=db.execute("SELECT count(*) FROM profile_attempts WHERE profile_id=?",(pid,)).fetchone()[0]
    photo=db.execute("SELECT version FROM profile_avatars WHERE profile_id=?",(pid,)).fetchone()
    return dict(id=row["id"], name=row["name"], group=row["group_label"],
                accessEnabled=bool(access),accessIssuedAt=access[0] if access else None,authenticatedAttempts=reserved,avatarVersion=photo[0] if photo else None)

QUERY = """SELECT s.id AS attempt_id,s.state,s.work,w.spec,
                  l.profile_id,pa.profile_id AS authenticated_profile
           FROM students s JOIN works w ON w.id=s.work
           LEFT JOIN knowledge_links l ON l.attempt_id=s.id
           LEFT JOIN profile_attempts pa ON pa.attempt_id=s.id
           WHERE s.demo=0 AND w.demo=0"""

def attempt(row):
    w, s = json.loads(row["spec"]), json.loads(row["state"])
    return dict(id=row["attempt_id"],workId=row["work"],title=w["title"],
                name=s["name"],group=w.get("group",""),subject=w.get("subject",""),
                submittedAt=s.get("submittedAt"),profileId=row["profile_id"],authenticated=bool(row["authenticated_profile"])),w,s

def catalog(db):
    profiles = [dict(id=r["id"], name=r["name"], group=r["group_label"], count=r["count"],accessEnabled=bool(r["enabled"]),avatarVersion=r["avatar_version"]) for r in db.execute(
        """SELECT p.id,p.name,p.group_label,count(l.attempt_id) AS count, EXISTS(SELECT 1 FROM profile_credentials c WHERE c.profile_id=p.id) AS enabled, (SELECT version FROM profile_avatars a WHERE a.profile_id=p.id) AS avatar_version FROM knowledge_profiles p
           LEFT JOIN knowledge_links l ON l.profile_id=p.id GROUP BY p.id ORDER BY p.name,p.id""")]
    attempts=[]
    for r in db.execute(QUERY):
        a,_,_ = attempt(r)
        if a["submittedAt"] or a["profileId"]:
            attempts.append(a)
    attempts.sort(key=lambda a: (a["submittedAt"] or "", a["id"]), reverse=True)
    import payments
    protected={x['pid'] for x in payments.load(db)['rows']}
    for table in ("profile_attempts","journal_attendance","cabinet_assignments","adaptive_exports"):
        protected.update(r[0] for r in db.execute("SELECT DISTINCT profile_id FROM "+table))
    return dict(profiles=profiles, attempts=attempts, rosterGroups=[r[0] for r in db.execute("SELECT label FROM roster_groups")],
        archived=[r[0] for r in db.execute("SELECT pid FROM roster_archive")],protected=list(protected))

def link(db, pid, ids):
    profile(db, pid)
    if not ids:
        return
    rows = list(db.execute(QUERY + " AND s.id IN (%s)" % ",".join("?" for _ in ids), ids))
    require(len(rows)==len(ids), "Часть результатов не найдена или относится к примеру.", 409)
    occupied = {r["work"] for r in db.execute(
        "SELECT s.work FROM knowledge_links l JOIN students s ON s.id=l.attempt_id WHERE l.profile_id=?", (pid,))}
    staged=[]
    for row in rows:
        a,_,_=attempt(row)
        require(a["submittedAt"], "Привязывать можно только сданные работы.", 409)
        require(a["profileId"] in (None,pid), "Результат уже привязан к другой карточке. Сначала отвяжите его.", 409)
        owner=row["authenticated_profile"]
        require(owner in (None,pid),"Этот результат получен по персональному коду другой карточки.",409)
        reserved=db.execute("SELECT attempt_id FROM profile_attempts WHERE work_id=? AND profile_id=?",
                            (a["workId"],pid)).fetchone()
        require(not reserved or reserved[0]==a["id"],
                "У ученика уже есть начатая работа по персональному коду этого теста.",409)
        if a["profileId"] == pid:
            continue
        require(a["workId"] not in occupied,
                "В одной карточке не может быть двух участников одной работы. Выберите один результат.", 409)
        occupied.add(a["workId"])
        staged.append((a["id"],pid))
    db.executemany("INSERT INTO knowledge_links(attempt_id,profile_id) VALUES (?,?)", staged)

def create(db, data):
    require(set(data)<= {"name","group","attemptIds"}, "Неверные параметры карточки.")
    name=caption(data.get("name",""),120,True)
    group=caption(data.get("group",""),160)
    ids=ids_of(data,True)
    pid=secrets.token_hex(12)
    db.execute("INSERT INTO knowledge_profiles VALUES (?,?,?)",(pid,name,group))
    link(db,pid,ids)
    return profile(db,pid)

def update(db,pid,data):
    require(set(data)<= {"name","group"}, "Неверные параметры карточки.")
    old=profile(db,pid)
    name=caption(data.get("name",old["name"]),120,True)
    group=caption(data.get("group",old["group"]),160)
    db.execute("UPDATE knowledge_profiles SET name=?,group_label=? WHERE id=?",(name,group,pid))
    return profile(db,pid)

def unlink(db,pid,ids):
    profile(db,pid)
    linked={r[0] for r in db.execute("SELECT attempt_id FROM knowledge_links WHERE profile_id=?", (pid,))}
    require(set(ids)<=linked,"Некоторые результаты уже не привязаны к этой карточке.",409)
    for i in ids:
        require(not db.execute("SELECT 1 FROM profile_attempts WHERE attempt_id=?",(i,)).fetchone(),
                "Результат получен по персональному коду и не может быть отвязан от владельца.",409)
    db.executemany("DELETE FROM knowledge_links WHERE attempt_id=? AND profile_id=?",[(i,pid) for i in ids])
    return {"ok":True}

def delete(db,pid):
    profile(db,pid)
    require(not db.execute("SELECT 1 FROM knowledge_links WHERE profile_id=?", (pid,)).fetchone(),
            "Сначала отвяжите результаты. Оригинальные работы останутся в English with Antony.",409)
    require(not db.execute("SELECT 1 FROM profile_attempts WHERE profile_id=?",(pid,)).fetchone(),
            "Есть начатые работы по персональному коду. Отключите код, чтобы прекратить доступ.",409)
    require(not db.execute("SELECT 1 FROM journal_attendance WHERE profile_id=?",(pid,)).fetchone(),
            "Карточка используется в дневнике уроков. Сначала исключите ученика из соответствующих записей.",409)
    import payments
    require(not any(x['pid']==pid for x in payments.load(db)['rows']),
            "У ученика есть записи в таблице оплат.",409)
    for table in ("cabinet_assignments","adaptive_exports"):
        require(not db.execute("SELECT 1 FROM "+table+" WHERE profile_id=?",(pid,)).fetchone(),"У ученика есть задания или история. Перенесите карточку в архив.",409)
    db.execute("DELETE FROM knowledge_profiles WHERE id=?", (pid,))
    return {"ok":True}

def fingerprint(q):
    # Reordered choices and cosmetic differences in spelling/case are not a new
    # independent question. Include option text and matching left-hand prompts.
    fields=[norm(q.get("type")), norm(q.get("prompt")), sorted(norm(x) for x in q.get("options",[])),
            sorted(norm(x) for x in q.get("left",[]))]
    return hashlib.sha256(json.dumps(fields,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()[:24]

def valid_grade(g,maximum):
    return type(g) in (int,float) and math.isfinite(g) and 0<=g<=maximum

def report(db,pid):
    p=profile(db,pid)
    history=[]
    for row in db.execute(QUERY+" AND l.profile_id=?", (pid,)):
        a,w,s=attempt(row)
        # A reopened attempt is temporarily excluded from all historical scores.
        if a["submittedAt"]:
            grades=s.get("grades",[])
            facts=[]
            for i,q in enumerate(w["questions"]):
                m=q["points"]
                g=grades[i] if i<len(grades) else None
                topic=" ".join(unicodedata.normalize("NFKC",str(q.get("topic","") or "")).split())
                facts.append(dict(topic=topic,topicKey=norm(topic),fingerprint=fingerprint(q),
                                  maximum=m,grade=g if valid_grade(g,m) else None,
                                  difficulty=str(q.get("difficulty","") or "")))
            a["items"]=facts
            import monitor
            if monitor.on(w):
                x=monitor.read(db,s["id"])
                a["control"]={k:x[k] for k in ("exits","copy","paste","full","blur","away")}
                a["control"].update(duration=max(0,monitor.when(s["submittedAt"])-monitor.when(s["startedAt"])),tabs=w["control"]["tabs"])
        else:
            a["items"]=[]
        history.append(a)
    history.sort(key=lambda a: (a["submittedAt"] or "",a["id"]))
    return dict(profile=p,history=history)

def roster(db,data):
    op=data.get("op")
    if op in ("create","drop"):
        name=caption(data.get("label"),160,True)
        key=norm(name)
        require(key and key!=norm("Без группы"),"Укажите другое название группы.")
        used={norm(r[0]) for r in db.execute("SELECT DISTINCT group_label FROM knowledge_profiles WHERE id NOT IN (SELECT pid FROM roster_archive)")}
        if op=="create":
            require(key not in used and not db.execute("SELECT 1 FROM roster_groups WHERE label_key=?",(key,)).fetchone(),"Такая группа уже есть.",409)
            db.execute("INSERT INTO roster_groups VALUES (?,?)",(key,name))
        else:
            require(key not in used,"Можно удалить только пустую группу.",409)
            db.execute("DELETE FROM roster_groups WHERE label_key=?",(key,))
        return dict(label=name)
    pid=data.get("id")
    require(isinstance(pid,str),"Выберите карточку.")
    old=profile(db,pid)
    require(old['group']==data.get("previousGroup") and old['name']==data.get("name"),"Карточка уже изменилась. Обновите страницу.",409)
    archived=bool(db.execute("SELECT pid FROM roster_archive WHERE pid=?",(pid,)).fetchone())
    require(archived==(op=="restore"),"Статус карточки изменился. Обновите страницу.",409)
    if op=="move":
        target=caption(data.get("label"),160)
        if target:
            names={r[0] for r in db.execute("SELECT label FROM roster_groups UNION SELECT group_label FROM knowledge_profiles WHERE id NOT IN (SELECT pid FROM roster_archive)")}
            require(target in names,"Группа больше не существует. Обновите список.",409)
        db.execute("UPDATE knowledge_profiles SET group_label=? WHERE id=?",(target,pid))
    elif op=="remove":
        require(data.get("confirm") is True,"Подтвердите удаление.")
        return delete(db,pid)
    elif op=="archive":
        db.execute("INSERT INTO roster_archive(pid) VALUES (?)",(pid,))
    elif op=="restore":
        db.execute("DELETE FROM roster_archive WHERE pid=?",(pid,))
    else:
        raise KnowledgeError("Неизвестное действие.")
    return {"ok":True}

def route(db,path,method,data):
    if path==["knowledge","roster"] and method=="POST":
        return roster(db,data)
    if path == ["knowledge"] and method=="GET":
        return catalog(db)
    if path == ["knowledge","profiles"] and method=="POST":
        return create(db,data)
    if len(path)==3 and path[:2]==["knowledge","profiles"]:
        pid=path[2]
        if method=="GET": return report(db,pid)
        if method=="PATCH": return update(db,pid,data)
        if method=="DELETE": return delete(db,pid)
    if len(path)==4 and path[:2]==["knowledge","profiles"] and method=="POST":
        require(set(data)=={"attemptIds"},"Неверные параметры привязки.")
        pid=path[2]
        ids=ids_of(data)
        if path[3]=="link":
            link(db,pid,ids)
            return {"ok":True}
        if path[3]=="unlink":
            return unlink(db,pid,ids)
    raise KnowledgeError("Страница не найдена.",404)
