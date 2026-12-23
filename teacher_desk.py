"""Teacher journal operations, inside the existing authenticated SQLite transaction."""
import base64, csv, io, json, re, secrets, zipfile
from datetime import date
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
import knowledge, journal
from knowledge import require

def ledger(db):
    row=db.execute("SELECT value FROM settings WHERE key='teacher_desk_v1'").fetchone()
    return json.loads(row[0]) if row else dict(rev=0,columns=[],rows=[])

def checkday(s):
    try:
        d=date.fromisoformat(s)
        return d.isoformat()==s and 2000<=d.year<=2100
    except (TypeError,ValueError):
        return False

def save(db,v):
    require(isinstance(v,dict) and set(v)=={'rev','columns','rows'},"Проверьте таблицу.")
    require(v['rev']==ledger(db)['rev'],"Оплаты изменены в другой вкладке. Обновите журнал.",409)
    cols=v['columns']
    require(isinstance(cols,list) and len(cols)<=25 and all(isinstance(x,str) and 0<len(x.strip())<=60 for x in cols)
        and len(set(x.casefold() for x in cols))==len(cols),"Проверьте названия столбцов.")
    ids={x[0] for x in db.execute('SELECT id FROM knowledge_profiles')}
    rows=v['rows']
    require(isinstance(rows,list) and len(rows)<=10000,"Слишком много строк.")
    seen=set()
    for r in rows:
        require(isinstance(r,dict) and set(r)==set('id pid date kind currency price paid units note extra'.split()),'Неверный формат оплаты.')
        require(isinstance(r['id'],str) and re.fullmatch('[a-f0-9]{24}',r['id']) and r['id'] not in seen,'Повторный номер строки.')
        seen.add(r['id'])
        require(isinstance(r['pid'],str) and r['pid'] in ids and checkday(r['date']),'Проверьте ученика и дату.')
        require(r['kind'] in ('Группа','Индивидуально') and r['currency'] in ('UZS','KZT','USD'),'Проверьте формат и валюту.')
        require(all(type(r[k]) is int and 0<=r[k]<=limit for k,limit in [('price',10**13),('paid',10**13),('units',1000)]),'Проверьте суммы и число занятий.')
        require(isinstance(r['extra'],list) and len(r['extra'])==len(cols) and all(isinstance(t,str) and len(t)<=500 for t in [r['note'],*r['extra']]),'Проверьте примечания (до 500 знаков).')
    v['rev']+=1
    raw=json.dumps(v,ensure_ascii=False,separators=(',',':'))
    require(len(raw.encode())<3700000,'Таблица слишком большая.')
    db.execute("INSERT OR REPLACE INTO settings(key,value) VALUES('teacher_desk_v1',?)",(raw,))
    return {'rev':v['rev']}

def lessons(db,data,now):
    items=data.get('items')
    require(isinstance(items,list) and 1<=len(items)<=500,'За один раз можно внести до 500 уроков.')
    spans=[]
    for row in db.execute("SELECT id,spec FROM journal_lessons"):
        spec=json.loads(row['spec'])
        if spec['status'] in ('planned','completed'):
            spans.append((*journal.window(spec),row['id']))
    out=[]
    for patch in items:
        require(isinstance(patch,dict) and set(patch)<=set('id revision title group startAt endAt status people marks'.split()),'Проверьте данные занятия.')
        lid=patch.get('id')
        if lid:
            require(isinstance(lid,str),'Проверьте урок.')
            old=journal.row_by_id(db,lid)
            s=json.loads(old['spec']);s.pop('special',None)
            s.update(workId=old['work_id'],revision=patch.get('revision'))
            people={x['profileId']:x for x in journal.roster_for(db,lid)}
        else:
            s=dict(notes='',homework='',nextPlan='',workId=None,group='',status='planned')
            people={}
        marks=patch.get('marks',{})
        ids=patch.get('people',list(people))
        journal.validate_ids(db,ids)
        require(isinstance(marks,dict) and set(marks)<=set(ids),'Проверьте присутствующих.')
        s['participants']=[dict(profileId=i,attendance=marks.get(i,people.get(i,{}).get('attendance','unmarked')),note=people.get(i,{}).get('note','')) for i in ids]
        s.update({k:patch[k] for k in ('title','group','status','startAt','endAt') if k in patch})
        require(set(s)>={'title','startAt','endAt'},'Проверьте тему и время.')
        start,end=journal.window(s)
        if s['status'] in ('planned','completed') and (not lid or {'startAt','endAt','status'}&set(patch)):
            if not data.get('allowOverlap') is True and any(k!=lid and start<b and a<end for a,b,k in spans):
                require(False,'Пересечение в расписании. Сохранить занятия в одно время?',409)
            spans.append((start,end,lid or secrets.token_hex(12)))
        r=journal.write(db,lid or secrets.token_hex(12),s,now,bool(lid))
        out.append(r['id'])
    return {'ids':out}

def col(n):
    return (chr(64+n//26) if n>=26 else '')+chr(65+n%26)

def excel(rows):
    out=io.BytesIO()
    ns='http://schemas.openxmlformats.org/'
    ss=ns+'spreadsheetml/2006/main'
    rel=ns+'officeDocument/2006/relationships'
    def link(kind,target):
        return f'<Relationships xmlns="{ns}package/2006/relationships"><Relationship Id="rId1" Type="{rel}/{kind}" Target="{target}"/></Relationships>'
    xml=[f'<worksheet xmlns="{ss}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="80" width="23" customWidth="1"/></cols><sheetData>']
    for i,row in enumerate(rows,1):
        xml.append(f'<row r="{i}">')
        for j,v in enumerate(row):
            if type(v) in (float,int):
                cell=f'<c r="{col(j)}{i}"><v>{v}</v></c>'
            else:
                text=escape(re.sub(r'[\x00-\x08\x0b-\x0c\x0e-\x1f]','',str(v)))
                cell=f'<c r="{col(j)}{i}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>'
            xml.append(cell)
        xml.append('</row>')
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml',f'<Types xmlns="{ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>')
        z.writestr('_rels/.rels',link('officeDocument','xl/workbook.xml'))
        z.writestr('xl/workbook.xml',f'<workbook xmlns="{ss}" xmlns:r="{rel}"><sheets><sheet name="Журнал" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr('xl/_rels/workbook.xml.rels',link('worksheet','worksheets/sheet1.xml'))
        z.writestr('xl/worksheets/sheet1.xml',''.join(xml)+'</sheetData></worksheet>')
    return out.getvalue()

def read_sheet(raw):
    if not raw.startswith(b'PK'):
        text=raw.decode('utf-8-sig')
        sep=max([';',',','\t'],key=text.splitlines()[0].count)
        return list(csv.reader(io.StringIO(text),delimiter=sep))
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        require(sum(f.file_size for f in z.infolist())<=16000000,'Книга Excel слишком большая.')
        def xml(file):
            b=z.read(file)
            require(b'<!' not in b and b'\0' not in b,'Сохраните упрощённую копию XLSX.')
            return ET.fromstring(b)
        def words(e):
            return ''.join(t.text or '' for t in e.findall('.//{*}t'))
        shared=[words(x) for x in xml('xl/sharedStrings.xml')] if 'xl/sharedStrings.xml' in z.namelist() else []
        rows=[]
        for line in xml('xl/worksheets/sheet1.xml').findall('.//{*}row'):
            row=[]
            for cell in line.findall('{*}c'):
                n=0
                for letter in re.match('[A-Z]+',cell.get('r')).group():n=n*26+ord(letter)-64
                require(n<=80,'Не более 80 столбцов.')
                row.extend(['']*(n-len(row)))
                val=cell.findtext('{*}v','')
                typ=cell.get('t')
                row[n-1]=shared[int(val)] if typ=='s' else words(cell) if typ=='inlineStr' else val
            if any(row):rows.append(row)
            require(len(rows)<=10001,'Слишком много строк.')
        return rows

def route(db,method,data,now):
    import subscriptions, pulse_backup
    if method=='GET':
        catalog=journal.catalog(db)
        return dict(profiles=catalog['profiles'],lessons=catalog['lessons'],ledger=ledger(db),plan=subscriptions.get(db),backups=pulse_backup.info(subscriptions.path(db)))
    require(method=='POST','Метод недоступен.',405)
    op=data.get('op')
    if op in ('rule','pause','unpause'):return subscriptions.update(db,data)
    if op=='backup':
        p=subscriptions.path(db)
        require(pulse_backup.snapshot(p,manual=True),'Копия не создана. Проверьте свободное место и доступ к папке данных.')
        return pulse_backup.info(p)
    if op=='save':return save(db,data.get('ledger'))
    if op=='lessons':return lessons(db,data,now)
    if op=='xlsx':
        rows=data.get('rows')
        require(isinstance(rows,list) and all(isinstance(r,list) and len(r)<=80 and all(type(v) in (str,int,float) for v in r) for r in rows),'Проверьте таблицу.')
        return dict(file=base64.b64encode(excel(rows)).decode())
    if op=='read':
        try:
            rows=read_sheet(base64.b64decode(data['file'],validate=True))
            require(1<len(rows)<=10001 and all(len(r)<=80 for r in rows),'Нужна таблица с заголовками и данными.')
            return dict(rows=rows)
        except knowledge.KnowledgeError:raise
        except Exception:require(False,'Не удалось прочитать таблицу. Выберите XLSX или CSV в UTF-8.')
    require(False,'Неизвестное действие.')
