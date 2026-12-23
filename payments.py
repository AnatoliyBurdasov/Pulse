"""Teacher-only payment table. The legacy journal is retained, read-only."""
from datetime import date
import json
import secrets
import knowledge
from knowledge import require

KEY = 'payments_simple_v1'

def load(db):
    saved = db.execute('SELECT value FROM settings WHERE key=?',(KEY,)).fetchone()
    if saved:
        return json.loads(saved[0])
    out = dict(rev=0, rows=[])
    old = db.execute("SELECT value FROM settings WHERE key='teacher_desk_v1'").fetchone()
    if not old:
        return out
    # Keep every receipt on its own date. Allocate old receipts to oldest charges.
    rows = sorted(json.loads(old[0])['rows'],key=lambda r:r['date'])
    receipts = {}
    for r in rows:
        key = r['pid'],r['currency']
        receipts[key] = receipts.get(key,0)+r['paid']
        if r['paid']:
            out['rows'].append(dict(id='r'+r['id'],pid=r['pid'],amount=r['paid'],currency=r['currency'],
                                    month=r['date'][:7],paid=r['date']))
    for r in rows:
        key = r['pid'],r['currency']
        used = min(r['price'],receipts[key])
        receipts[key] -= used
        if r['price']>used:
            out['rows'].append(dict(id='w'+r['id'],pid=r['pid'],amount=r['price']-used,
                                    currency=r['currency'],month=r['date'][:7],paid=None))
    return out

def valid(s):
    try:
        d=date.fromisoformat(s)
        return 2000<=d.year<=2100 and s==d.isoformat()
    except (TypeError, ValueError):
        return False

def result(db,book):
    profiles=[dict(id=r[0],name=r[1],group=r[2]) for r in db.execute(
        'SELECT id,name,group_label FROM knowledge_profiles ORDER BY name,id')]
    return dict(**book,profiles=profiles)

def change_group(db,pid,data):
    require(isinstance(pid,str) and 'group' in data, 'Проверьте имя и группу.')
    old=knowledge.profile(db,pid)
    require(old["group"]==data.get("previousGroup"),
            'Группа уже изменилась. Обнови страницу и проверь карточку ученика.',409)
    group=knowledge.caption(data['group'],160)
    db.execute("UPDATE knowledge_profiles SET group_label=? WHERE id=?", (group,pid))

def period(row):
    # Pre-3.7.4 receipts remain in the month in which they were displayed.
    return row.get("billingMonth") or (row["paid"] or row["month"])[:7]

def shift(month, step):
    year,n=map(int,month.split('-'))
    y,m=divmod(year*12+n-1+step,12)
    return f"{y:04d}-{m+1:02d}"

def current_month():
    return date.today().isoformat()[:7]

def store(db,book):
    book['rev']+=1
    db.execute('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)',
               (KEY,json.dumps(book,separators=(',',':'))))

def exclude(book, row):
    skipped=book.setdefault("skipped",{}).setdefault(period(row),[])
    if row["pid"] not in skipped:
        skipped.append(row["pid"])

def open_month(db,book,month):
    require(isinstance(month,str) and valid(month+'-01'),'Проверь месяц.')
    now=current_month()
    count=0
    if month in (now,shift(now,1)):
        # One slot per learner. The last added row supplies the next regular
        # payment, without summing earlier arrears or copying receipt dates.
        source=shift(month,-1)
        blocked=set(book.get("skipped",{}).get(month,[]))
        latest={}
        for r in book["rows"]:
            m=period(r)
            if m==month:
                blocked.add(r["pid"])
            elif m==source:
                latest[r["pid"]]=r
        for pid,r in latest.items():
            if pid in blocked:
                continue
            book["rows"].append(dict(id=secrets.token_hex(12),pid=pid,
                currency=r["currency"],amount=r["amount"],paid=None,
                month=month,billingMonth=month,carried=True))
            count+=1
        if count:
            store(db,book)
    return dict(result(db,book),added=count)

def route(db,method,data):
    book=load(db)
    if method=='GET':
        return result(db,book)
    require(method=='POST' and isinstance(data,dict),'Неверная операция.')
    if data.get("op")=="openMonth":
        # POST holds BEGIN IMMEDIATE. Always use the latest committed roster.
        return open_month(db,book,data.get("month"))
    require(type(data.get('rev')) is int and data['rev']==book['rev'],
            'Таблица изменилась в другой вкладке. Обнови страницу и повтори действие.',409)
    op=data.get('op')
    if op=='group':
        # Group changes belong only to the profile. Do not rewrite the ledger.
        change_group(db,data.get('pid'),data)
        return result(db,book)
    require(op in ('add','edit','remove'),'Неизвестное действие.')
    rows=book['rows']
    if op!='add':
        row=next((r for r in rows if r['id']==data.get('id')),None)
        require(row,'Запись не найдена.',404)
    if op=='remove':
        exclude(book,row)
        rows.remove(row)
    else:
        amount=data.get('amount')
        paid=data.get('paid')
        month=data.get('month')
        currency=data.get('currency')
        require(type(amount) is int and 0<amount<=10**13,'Укажи сумму больше нуля.')
        require(currency in ('UZS','KZT','USD'),'Проверь валюту.')
        require(isinstance(month,str) and valid(month+'-01'),'Проверь месяц.')
        require(paid is None or valid(paid),'Проверь дату оплаты.')
        pid=data.get('pid')
        if not pid:
            name=knowledge.caption(data.get('name'),120,True)
            require(not any(knowledge.norm(r[0])==knowledge.norm(name) for r in db.execute('SELECT name FROM knowledge_profiles')),
                    'Такое имя уже есть. Выбери ученика из списка или добавь фамилию.')
            pid=knowledge.create(db,dict(name=name,group=data.get('group','')))['id']
        elif 'group' in data:
            change_group(db,pid,data)
        require(isinstance(pid,str) and db.execute('SELECT 1 FROM knowledge_profiles WHERE id=?',(pid,)).fetchone(),
                'Выбери ученика.')
        if op=='edit' and (row['pid']!=pid or period(row)!=month):
            exclude(book,row)
            row.pop('carried',None)
        if op=='add':
            row=dict(id=secrets.token_hex(12))
            rows.append(row)
        row.update(amount=amount,currency=currency,paid=paid,month=month,billingMonth=month,pid=pid)
    store(db,book)
    return result(db,book)
