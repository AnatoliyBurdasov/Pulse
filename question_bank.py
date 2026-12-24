"""Teacher-only snapshots of questions. Published work and grades are read-only."""
import hashlib
import json
import re

KEY = "question_library_v1"
LEVELS = ("A1","A2","B1","B2","C1","C2")
DIFF = ("Easy","Medium","Hard")


def levels(title):
    hits = re.findall(r"(?<![A-Z0-9])([ABC][12])(?![A-Z0-9])", title.upper())
    if len(hits)==2 and re.search(hits[0]+r"\s*[-–—/]\s*"+hits[1],title.upper()):
        a,b=sorted(LEVELS.index(x) for x in hits)
        return list(LEVELS[a:b+1])
    return sorted(set(hits))


def identity(q):
    # Include actual keys and grading rules. Never merge incompatible solutions.
    core={k:v for k,v in q.items() if k not in ("topic","difficulty","page","source","explanation","studentTip","review")}
    if q["type"] in ("choice","multi","match"):
        options=core["options"]
        if "key" in q:
            answers=[options[i] for i in core.pop("key")]
            core["solutions"]=sorted(answers) if q["type"]=="multi" else answers
        core["options"]=sorted(options)
    if q["type"]=="order":
        core["options"]=[q["options"][i] for i in core.pop("key")]
    if not core.get("alternatives"):
        core.pop("alternatives",None)
    return hashlib.sha256(json.dumps(core,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:32]


def collect(db, saved):
    records=saved["items"]
    sources={}
    stats={}
    hints={}
    seen=set()
    worklist={}
    for w in db.execute("SELECT id,updated,spec FROM works WHERE demo=0 ORDER BY updated DESC,rowid DESC"):
        spec=json.loads(w["spec"])
        wid=w["id"]
        worklist[wid]=spec["title"]
        srclevels=levels(spec["title"]+" "+spec.get("group",""))
        ids=[]
        for q in spec["questions"]:
            k=identity(q)
            ids.append(k)
            if k not in seen:
                old=records.get(k,{})
                # Prefer a current original when a draft is reused.
                if not old or (not old.get("own") and old.get("src")==wid):
                    records[k]={**old,"q":q,"src":wid,"origin":spec["title"]}
                seen.add(k)
            if k not in hints: hints[k]=set()
            hints[k].update(srclevels)
            sources.setdefault(k,set()).add(wid)
            s=stats.setdefault(k,dict(errors=0,total=0,last=""))
            if spec.get("status") in ("active","closed"):
                s["last"]=max(s["last"],w["updated"])
        for student in db.execute("SELECT state FROM students WHERE work=? AND demo=0",(wid,)):
            state=json.loads(student[0])
            if not state.get("submittedAt"): continue
            for k,grade,q in zip(ids,state["grades"],spec["questions"]):
                if grade is None: continue
                stats[k]["total"]+=1
                stats[k]["errors"]+=int(grade<q["points"])
    result=[]
    for k,r in records.items():
        q=r["q"]
        if k in hints and hints[k] and not r.get("own"):
            r["hint"]=sorted(hints[k])
        tags=r.get("tags",{})
        lv=tags.get("levels",r.get("hint",[]))
        topic=tags.get("topic",q.get("topic","")).strip()
        difficulty=tags.get("difficulty",q.get("difficulty",""))
        current={**q,"topic":topic,"difficulty":difficulty}
        token=hashlib.sha256(json.dumps([current,lv,r.get('hidden',False)],sort_keys=True).encode()).hexdigest()[:24]
        result.append(dict(id=k,q=current,levels=lv,inferred="levels" not in tags and bool(lv),
                           sources=sorted(sources.get(k,[])),origin=r.get("origin",""),
                           hidden=r.get("hidden",False),version=token,
                           **stats.get(k,dict(errors=0,total=0,last=""))))
    return dict(items=result,works=worklist)


def route(db,data,require,text,question,work_spec,create_work):
    require(isinstance(data,dict))
    action=data.get("action")
    require(action in ("sync","tag","hide","draft","add"),"Неизвестное действие.")
    old=db.execute("SELECT value FROM settings WHERE key=?",(KEY,)).fetchone()
    saved=json.loads(old[0]) if old else {"items":{}}
    view=collect(db,saved)
    records=saved["items"]
    index={x["id"]:x for x in view["items"]}
    if action in ("draft","tag","hide"):
        ids=data.get("ids")
        versions=data.get("versions")
        require(isinstance(ids,list) and 1<=len(ids)<=(100 if action=="draft" else 500)
                and all(isinstance(k,str) for k in ids) and len(set(ids))==len(ids)
                and isinstance(versions,dict),"Проверьте число вопросов и повторы.")
        require(all(k in index and versions.get(k)==index[k]["version"] for k in ids),
                "Вопросы изменились в другой вкладке. Обновите страницу.",409)
    if action=="tag":
        fields=data.get("tags")
        require(isinstance(fields,dict) and fields and fields.keys()<= {"topic","levels","difficulty"})
        if "topic" in fields:
            fields["topic"]=text(fields["topic"],240,"Тема",required=False)
        if "levels" in fields:
            lv=fields["levels"]
            require(isinstance(lv,list) and len(lv)<=6 and all(x in LEVELS for x in lv))
            fields["levels"]=sorted(set(lv))
        if "difficulty" in fields: require(fields["difficulty"] in (*DIFF,""))
        for k in ids: records[k].setdefault("tags",{}).update(fields)
    elif action=="hide":
        require(type(data.get("hidden")) is bool)
        for k in ids: records[k]["hidden"]=data["hidden"]
    elif action=="add":
        raw=data.get("q")
        require(isinstance(raw,dict) and raw.get("type") in ("short","blank","choice","tf","open","correction"))
        raw={k:v for k,v in raw.items() if k in ("type","prompt","options","answer","points","topic","difficulty","explanation","studentTip","alternatives")}
        q=question(raw,1)
        level=data.get("level")
        require(level in (*LEVELS,""))
        k=identity(q)
        require(k not in records,"Такой вопрос есть в банке или архиве. Найдите его по тексту.",409)
        records[k]=dict(own=True,q=q,origin="Добавлено вручную",tags={"levels":[level] if level else []})
    elif action=="draft":
        require(not any(index[k]["hidden"] for k in ids))
        spec=work_spec(dict(title=data.get("title"),group=data.get("group",""),status="draft",
                  color="blue",showResults=False,subject="Английский язык",
                  questions=[index[k]["q"] for k in ids]))
        return {"id":create_work(db,spec)}
    if action!="sync": view=collect(db,saved)
    encoded=json.dumps(saved,ensure_ascii=False,separators=(',',':'))
    if not old or encoded!=old[0]:
        db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)",(KEY,encoded))
    view["groups"]=[row[0] for row in db.execute("SELECT DISTINCT group_label FROM knowledge_profiles WHERE group_label!='' ORDER BY group_label")]
    return view
