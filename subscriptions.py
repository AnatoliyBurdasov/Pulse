"""Teacher-private, dated rules and pauses. Ledger amounts stay in integer cents."""
from pathlib import Path
import json
import pulse_backup
from knowledge import require

KEY='teacher_plans_v1'
TYPES={'present','late','absent','excused','sick','notice','trial','noshow','cancelled','rescheduled'}

def get(db):
    row=db.execute("SELECT value FROM settings WHERE key=?",(KEY,)).fetchone()
    return json.loads(row[0]) if row else dict(rev=0,rules=[],pauses=[])

def update(db,data):
    from teacher_desk import checkday
    plan=get(db)
    require(type(data.get('rev')) is int and data['rev']==plan['rev'],'Правила уже изменились. Обновите журнал.',409)
    pid=data.get('pid')
    start=data.get('start')
    require(checkday(start),'Укажите дату.')
    if data['op']=='rule':
        target=data.get('target')
        require(isinstance(target,str) and (target=='all' or (target.startswith('p:') and db.execute('SELECT 1 FROM knowledge_profiles WHERE id=?',(target[2:],)).fetchone()) or (target.startswith('g:') and 0<len(target[2:].strip())<=160)),'Выберите ученика или группу.')
        charge=data.get('charge')
        require(charge is None or (isinstance(charge,list) and all(isinstance(m,str) and m in TYPES for m in charge) and len(charge)==len(set(charge))),'Проверьте правила.')
        plan['rules']=[r for r in plan['rules'] if (r['target'],r['start'])!=(target,start)]
        plan['rules'].append(dict(target=target,start=start,charge=charge))
    else:
        require(isinstance(pid,str) and db.execute('SELECT 1 FROM knowledge_profiles WHERE id=?',(pid,)).fetchone(),'Выберите ученика.')
        end=data.get('end')
        require(checkday(end) and start<=end,'Проверьте период заморозки.')
        value=dict(pid=pid,start=start,end=end)
        if data['op']=='unpause':
            require(value in plan['pauses'],'Период не найден.')
            plan['pauses'].remove(value)
        else:
            require(not any(x['pid']==pid and x['start']<=end and x['end']>=start for x in plan['pauses']),'Периоды заморозки пересекаются.')
            plan['pauses'].append(value)
    plan['rev']+=1
    raw=json.dumps(plan,ensure_ascii=False)
    require(len(raw.encode())<2000000,'Слишком много правил.')
    db.execute('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',(KEY,raw))
    return plan

def path(db):
    return Path(db.execute('PRAGMA database_list').fetchone()[2]).resolve()
