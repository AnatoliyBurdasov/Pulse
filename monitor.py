"""Per-attempt controls. No clipboard data, URLs, device IDs or grade changes."""
import json, time, re, random, datetime as dt

def require(ok, message="Проверьте параметры контроля.", status=400):
    if not ok:
        raise MonitorError(message,status)

class MonitorError(Exception):
    def __init__(self,msg,status):
        super().__init__(msg)
        self.status=status

def settings(raw):
    fields={'tabs','copy','paste','full','shuffle'}
    require(isinstance(raw,dict) and set(raw)<=fields|{'mode'})
    mode=raw.get('mode','free')
    require(mode in ('free','watch','exam'))
    require(all(isinstance(raw[k],bool) for k in fields if k in raw))
    return dict(mode=mode,**{k:mode!='free' and raw.get(k,k in ('tabs','copy','paste') or (k=='full' and mode=='exam')) for k in fields})

def on(work):
    return work.get('control',{}).get('mode','free')!='free'

def stamp():
    return int(time.time()*1000)

def when(v):
    return int(dt.datetime.fromisoformat(v.replace("Z","+00:00")).timestamp()*1000)

def read(db,sid):
    row=db.execute("SELECT state FROM pulse_control WHERE student=?",(sid,)).fetchone()
    return json.loads(row[0]) if row else dict(away=0,out=0,exits=0,cycle=0,copy=0,paste=0,blur=0,full=0,paused=False,events=[],ids=[],seq=0)

def public(state):
    return {k:state[k] for k in ('paused','cycle','exits','seq','out')}

def save(db,sid,x):
    db.execute('INSERT OR REPLACE INTO pulse_control VALUES (?,?)',(sid,json.dumps(x,separators=(',',':'))))

def log(x,kind,t):
    x['seq']+=1
    x['events']=(x['events']+[[t,kind,x['seq']]])[-180:]

def back(x,t):
    if x['out']:
        x['away']+=max(0,t-x['out'])
        x['out']=0
        log(x,'back',t)

def update(db,w,s,data):
    cfg=w['control']
    key=data.get('id')
    kind=data.get('kind')
    require(set(data)=={'id','kind'} and isinstance(key,str) and re.fullmatch('[a-zA-Z0-9_-]{8,64}',key))
    require(kind in ('hidden','back','blur','copy','paste','full','sync'))
    x=read(db,s['id'])
    if kind=='sync' or key in x['ids'] or s.get('submittedAt') or w['status']!='active':
        return dict(controlState=public(x),done=bool(s.get('submittedAt') or w['status']!='active'))
    require(cfg['tabs' if kind in ('hidden','back','blur') else kind])
    t=stamp()
    x['ids']=(x['ids']+[key])[-80:]
    if kind=='back':
        back(x,t)
    elif kind=='hidden':
        if not x['out'] and not x['paused']:
            x['out']=t
            x['exits']+=1
            x['cycle']+=1
            log(x,kind,t)
            if cfg['mode']=='exam' and x['cycle']>=3:
                x['paused']=True
                log(x,'pause',t)
    elif not x['paused'] and not x['out']:
        x[kind]+=1
        log(x,kind,t)
    save(db,s['id'],x)
    return dict(controlState=public(x))

def resume(db,w,data):
    sid=data.get('id')
    require(w['status']=='active' and on(w) and any(s['id']==sid and not s.get('submittedAt') for s in w['students']),"Работа уже завершена.",409)
    x=read(db,sid)
    require(x['paused'] and data.get('cycle')==x['exits'],"Пауза уже изменилась. Обновите страницу.",409)
    x.update(paused=False,cycle=0)
    log(x,'resume',stamp())
    save(db,sid,x)
    return dict(ok=True)

def close(db,w):
    if not on(w):return
    for s in w['students']:
        x=read(db,s['id'])
        if x['paused'] or x['out']:
            t=stamp()
            if x['out']:x['away']+=max(0,t-x['out'])
            x.update(out=0,paused=False,cycle=0)
            log(x,'end',t)
            save(db,s['id'],x)

def teacher(db,w):
    if on(w):
        w['monitor']={}
        for row in db.execute('SELECT c.student,c.state FROM pulse_control c JOIN students s ON s.id=c.student WHERE s.work=?',(w['id'],)):
            x=json.loads(row[1])
            del x['ids']
            w['monitor'][row[0]]=x
        if w['control'].get('shuffle'):
            # For each pupil: the original question numbers in the order that pupil sees them.
            w['order']={s['id']:order(w,s) for s in w['students'] if not s.get('demo')}
    return w

def order(w,s):
    ids=list(range(len(w['questions'])))
    random.Random(w['id']+s['id']).shuffle(ids)
    return ids

def display(w,s,d):
    idx=order(w,s)
    qs=[d['questions'][i] for i in idx]
    for i,q in zip(idx,qs):
        if q['type']=='choice':
            q['options']=q['options'][:]
            random.Random(s['id']+'option'+str(i)).shuffle(q['options'])
    d['questions']=qs
    return {**s,**{k:[s[k][i] for i in idx] for k in ('answers','grades')}}

def canonical(w,s,a):
    if not isinstance(a,list) or len(a)!=len(w['questions']):return a
    out=a[:]
    for i,v in zip(order(w,s),a):out[i]=v
    return out
