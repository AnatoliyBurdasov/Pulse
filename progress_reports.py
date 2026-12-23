"""Local, deterministic PDF/ZIP reports. No native libraries or online calls.
The embedded Noto fonts are distributed under the SIL OFL; metrics are generated
once from their original TrueType glyphs. PDF drawing uses vector primitives and
Unicode CID fonts, so reports remain searchable and printable on macOS/iOS.
"""
import datetime as dt
import functools
import io
import json
import math
from pathlib import Path
import re
import struct
import unicodedata
import zipfile
import zlib
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from collections import defaultdict
import knowledge

UTC=dt.timezone.utc
ROOT=Path(__file__).resolve().parent
DAYS=(0,7,30,90,180)
MAX_PROFILES=50
PERIODS={0:"За всё время",7:"Последние 7 дней",30:"Последние 30 дней",90:"Последние 90 дней",180:"Последние 180 дней"}
BANDS={"high":"Хорошо","mid":"Закрепить","low":"Повторить","limited":"Мало данных","none":"Нет оценок"}
BLUE="#315de8"; INK="#172742"; MUTED="#586980"; LINE="#dce5f2"; PALE="#f2f6fc"
GREEN="#07865e"; AMBER="#936412"; RED="#c34350"
COLORS={"high":GREEN,"mid":AMBER,"low":RED,"limited":MUTED,"none":MUTED}
def stamp(s):
    return dt.datetime.fromisoformat(s.replace("Z","+00:00"))
def date(s):
    return stamp(s).strftime("%d.%m.%Y")
def num(n):
    return format(Decimal(str(n)).quantize(Decimal("0.01"),rounding=ROUND_HALF_UP),"f").rstrip("0").rstrip(".").replace(".",",")
def pct(n):
    return "—" if n is None else num(n)+"%"
def delta(n):
    return "—" if n is None else ("+" if n>0 else "")+num(n)+" п.п."
def score(items):
    checked=[i for i in items if knowledge.valid_grade(i.get("grade"),i["maximum"])]
    earned=sum(i["grade"] for i in checked); maximum=sum(i["maximum"] for i in checked)
    ids={i["fingerprint"] for i in checked}
    return dict(earned=earned,possible=maximum,checked=len(checked),total=len(items),
                distinct=len(ids),ids=ids,full=bool(items) and len(items)==len(checked),
                percent=earned/maximum*100 if maximum else None)
def compare(points):
    if len(points)<2:return None
    a,b=points[0]["score"],points[-1]["score"]
    if not(a["full"] and b["full"] and a["distinct"]>=3 and b["distinct"]>=3 and a["percent"] is not None and b["percent"] is not None):return None
    return dict(delta=b["percent"]-a["percent"],overlap=len(a["ids"]&b["ids"]),latestDistinct=b["distinct"])
def analyze(history,subject,days,now):
    """Same grading, inclusion and comparison rules as knowledge-core.js."""
    eligible=[a for a in history if a.get("submittedAt") and knowledge.norm(a.get("subject"))==subject and
              (not days or stamp(a["submittedAt"])>=now-dt.timedelta(days=days))]
    eligible.sort(key=lambda a:(stamp(a["submittedAt"]),a["id"]))
    points=[dict(a,score=score(a["items"])) for a in eligible]
    topics={}
    for a in points:
        current=defaultdict(list)
        for i in a["items"]:
            k=i["topicKey"];current[k].append(i)
            t=topics.setdefault(k,dict(key=k,name=i["topic"] or "Без темы",items=[],points=[],errors=defaultdict(set)))
            t["items"].append(i)
            if knowledge.valid_grade(i.get("grade"),i["maximum"]) and i["grade"]<i["maximum"]:
                t["errors"][i["fingerprint"]].add(a["id"])
        for k,items in current.items():topics[k]["points"].append(dict(id=a["id"],score=score(items)))
    for t in topics.values():
        all_score=score(t["items"]); last=t["points"][-1]["score"]
        graded=sum(p["score"]["checked"]>0 for p in t["points"])
        band="none"
        if t["key"] and all_score["percent"] is not None:
            band="limited" if all_score["distinct"]<3 or last["distinct"]<3 or graded<2 or not last["full"] else ("low" if last["percent"]<60 else "mid" if last["percent"]<80 else "high")
        t.update(score=all_score,last=last,band=band,comparison=compare(t["points"]),repeatErrors=sum(len(v)>=2 for v in t["errors"].values()))
    return dict(history=points,topics=sorted(topics.values(),key=lambda t:(not t["key"],t["last"]["percent"] if t["last"]["percent"] is not None else math.inf,t["name"].casefold())),
                overall=score([i for a in points for i in a["items"]]),comparison=compare(points))

# Minimal PDF 1.4, vector text and charts. All dynamic text is encoded as hex,
# never interpolated into PDF operators, names, or literal strings.
@functools.lru_cache(maxsize=2)
def font(bold):
    f=ROOT/"report_fonts"/("NotoSans-Bold" if bold else "NotoSans-Regular")
    m=json.loads(f.with_suffix(".json").read_text("utf-8"))
    m["chars"]={int(c):g for c,g in m["chars"].items()}
    m["bytes"]=f.with_suffix(".ttf").read_bytes()
    return m
def clean(s,bold=False):
    m=font(bold)["chars"]
    return "".join(c if ord(c) in m and not unicodedata.category(c).startswith("C") else (" " if c.isspace() else "?") for c in unicodedata.normalize("NFC",str(s)))
def width(s,size,bold=False):
    f=font(bold); c=f["chars"]; w=f["widths"]
    return sum(w[c[ord(x)]] for x in clean(s,bold))*size/1000
def wrap(s,size,maxw,bold=False):
    lines=[]
    for para in str(s).splitlines() or [""]:
        words=clean(para,bold).split()
        line=""
        for word in words:
            if line and width(line+" "+word,size,bold)>maxw:
                lines.append(line);line=""
            while width(word,size,bold)>maxw:
                # Split overlong unbroken tokens rather than clip them.
                j=1
                while j<len(word) and width(word[:j+1],size,bold)<=maxw:j+=1
                lines.append(word[:j]);word=word[j:]
            line=(line+" "+word).strip()
        lines.append(line)
    return lines or [""]
def rgb(c):
    return " ".join(f"{int(c[i:i+2],16)/255:.4f}" for i in (1,3,5))
class PDF:
    W=595.28; H=841.89; M=42
    def __init__(self):
        self.objects=[None];self.pages=[];self.ops=[]
        self.catalog=self.obj(b"");self.page_tree=self.obj(b"")
        self.fonts=[self.embed_font(b) for b in (False,True)]
    def obj(self,b):
        self.objects.append(b.encode("ascii") if isinstance(b,str) else b);return len(self.objects)-1
    def stream(self,data,extra=""):
        if isinstance(data,str):data=data.encode("ascii")
        data=zlib.compress(data,6)
        return self.obj(f"<< /Length {len(data)} /Filter /FlateDecode {extra} >>\nstream\n".encode()+data+b"\nendstream")
    def embed_font(self,bold):
        f=font(bold); name=f["name"]; chars=f["chars"]; widths=f["widths"]
        file=self.stream(f["bytes"],f"/Length1 {len(f['bytes'])}")
        gmap=bytearray(131072)
        for cp,gid in chars.items():struct.pack_into(">H",gmap,cp*2,gid)
        gmapid=self.stream(gmap)
        desc=self.obj(f"<< /Type /FontDescriptor /FontName /{name} /Flags 32 /FontBBox [{' '.join(map(str,f['bbox']))}] /ItalicAngle 0 /Ascent {f['ascent']} /Descent {f['descent']} /CapHeight {f['cap']} /StemV {120 if bold else 80} /FontFile2 {file} 0 R >>")
        runs=[]; start=None;prev=-2; ws=[]
        for cp in sorted(chars):
            if cp!=prev+1 and ws:runs.append(f"{start} [{' '.join(map(str,ws))}]");ws=[]
            if not ws:start=cp
            ws.append(widths[chars[cp]]);prev=cp
        if ws:runs.append(f"{start} [{' '.join(map(str,ws))}]")
        cid=self.obj(f"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor {desc} 0 R /DW 1000 /W [{' '.join(runs)}] /CIDToGIDMap {gmapid} 0 R >>")
        cmap=self.stream("/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend")
        return self.obj(f"<< /Type /Font /Subtype /Type0 /BaseFont /{name} /Encoding /Identity-H /DescendantFonts [{cid} 0 R] /ToUnicode {cmap} 0 R >>")
    def rect(self,x,y,w,h,fill,stroke=None):
        if w<0 or h<0:return
        color=rgb(fill)+" rg"
        op="f"
        if stroke:color+=" "+rgb(stroke)+" RG .7 w";op="B"
        self.ops.append(f"q {color} {x:.2f} {self.H-y-h:.2f} {w:.2f} {h:.2f} re {op} Q")
    def line(self,x1,y1,x2,y2,color=LINE,weight=0.7):
        self.ops.append(f"q {rgb(color)} RG {weight:.2f} w {x1:.2f} {self.H-y1:.2f} m {x2:.2f} {self.H-y2:.2f} l S Q")
    def text(self,x,y,s,size=10,bold=False,color=INK,align="left"):
        s=clean(s,bold)
        if align=="right":x-=width(s,size,bold)
        elif align=="center":x-=width(s,size,bold)/2
        self.ops.append(f"BT /F{2 if bold else 1} {size:.2f} Tf {rgb(color)} rg 1 0 0 1 {x:.2f} {self.H-y:.2f} Tm <{s.encode('utf-16-be').hex()}> Tj ET")
    def finish_page(self):
        if not self.ops:return
        contents=self.stream("\n".join(self.ops))
        p=self.obj(f"<< /Type /Page /Parent {self.page_tree} 0 R /MediaBox [0 0 {self.W} {self.H}] /Resources << /Font << /F1 {self.fonts[0]} 0 R /F2 {self.fonts[1]} 0 R >> >> /Contents {contents} 0 R >>")
        self.pages.append(p);self.ops=[]
    def finish(self):
        self.finish_page()
        self.objects[self.catalog]=f"<< /Type /Catalog /Pages {self.page_tree} 0 R >>".encode()
        self.objects[self.page_tree]=f"<< /Type /Pages /Count {len(self.pages)} /Kids [{' '.join(f'{p} 0 R' for p in self.pages)}] >>".encode()
        output=bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"); offsets=[0]
        for j,o in enumerate(self.objects[1:],1):
            offsets.append(len(output));output.extend(f"{j} 0 obj\n".encode()+o+b"\nendobj\n")
        xref=len(output);output.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
        for off in offsets[1:]:output.extend(f"{off:010d} 00000 n \n".encode())
        output.extend(f"trailer\n<< /Size {len(offsets)} /Root {self.catalog} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode());return bytes(output)

class Report:
    def __init__(self,kind,label,subject,days,now):
        self.p=PDF();self.kind=kind;self.label=label;self.subject=subject or "Без предмета";self.days=days;self.now=now
        self.n=0;self.y=0;self.first=True
        self.page()
    def page(self):
        p=self.p
        if self.n:p.finish_page()
        self.n+=1
        p.rect(42,35,31,31,BLUE)
        # Original Pulse heartbeat glyph drawn in white, not an external image.
        for x1,y1,x2,y2 in [(47,51,53,51),(53,51,56,44),(56,44,60,58),(60,58,64,48),(64,48,69,48)]:
            p.line(x1,y1,x2,y2,"#ffffff",1.9)
        p.text(84,48,"English with Antony",14,True)
        p.text(84,62,"ОТЧЁТ ОБ УСПЕВАЕМОСТИ",8,False,MUTED)
        p.text(553,49,self.now.strftime("%d.%m.%Y"),9,False,MUTED,"right")
        p.line(42,77,553,77)
        p.line(42,797,553,797);p.text(42,813,"English with Antony",8,False,MUTED)
        p.text(553,813,f"Страница {self.n}",8,False,MUTED,"right")
        self.y=98
        if self.n>1:
            # Include a compact page identity; avoid excessively long headers.
            caption=self.kind+" · "+self.label if self.label else self.kind+" · продолжение"
            if width(caption,10,True)>511:
                while width(caption+"...",10,True)>511:caption=caption[:-1]
                caption+="..."
            p.text(42,self.y,caption,10,True,MUTED);self.y+=20
    def ensure(self,h):
        if self.y+h>780:self.page()
    def para(self,s,size=10,color=INK,bold=False,gap=7):
        lines=wrap(s,size,511,bold)
        if len(lines)<=5:self.ensure(len(lines)*(size+5)+gap)
        for line in lines:
            self.ensure(size+7);self.p.text(42,self.y+size,line,size,bold,color);self.y+=size+5
        self.y+=gap
    def section(self,s,need=0):
        self.ensure(32+need);self.p.text(42,self.y+15,s,15,True);self.y+=27
    def metrics(self,items):
        p=self.p; cw=(511-16)/3
        self.ensure(84)
        for i,(label,value,detail) in enumerate(items):
            x=42+i*(cw+8);p.rect(x,self.y,cw,78,PALE)
            p.text(x+10,self.y+16,label,9,False,MUTED)
            # Scale long counts or percentages to the actual card width.
            sz=24
            while width(value,sz,True)>cw-20 and sz>10:sz-=1
            p.text(x+10,self.y+44,value,sz,True,BLUE if i==1 else INK)
            for j,line in enumerate(wrap(detail,8,cw-20)[:2]):p.text(x+10,self.y+59+j*10,line,8,False,MUTED)
        self.y+=92
    def chart(self,points,label,compact=False):
        if not any(v is not None for _,v,_ in points):
            self.para("Нет оценённых результатов для графика.",10,MUTED);return
        self.ensure(144 if compact else 166);p=self.p
        p.text(42,self.y+10,label,9,False,MUTED)
        shown=points[-12:]; y=self.y+23; x=78; w=461; h=85 if compact else 105
        for val in [0,25,50,75,100]:
            yy=y+h*(1-val/100);p.line(x,yy,x+w,yy);p.text(x-7,yy+3,str(val)+"%",8,False,MUTED,"right")
        prev=None
        for j,(lab,value,partial) in enumerate(shown):
            xx=x+8+(w-16)*(j/(len(shown)-1) if len(shown)>1 else .5)
            if value is None:prev=None
            else:
                yy=y+h*(1-value/100)
                if prev:p.line(*prev,xx,yy,BLUE,1.7)
                p.rect(xx-2.4,yy-2.4,4.8,4.8,AMBER if partial else BLUE);prev=(xx,yy)
            p.text(xx,y+h+13,lab,7.5,False,MUTED,"center")
        self.y+=134 if compact else 154
        if len(points)>12:self.para("На графике последние 12 точек; полный период учтён в таблицах.",8.5,MUTED)
    def table(self,headers,widths,rows):
        # Each row wraps its own cells. Repeated headers and row splitting on
        # page breaks support very long labels without clipping.
        p=self.p
        def head():
            p.rect(42,self.y,511,24,PALE);x=42
            for label,w in zip(headers,widths):
                p.text(x+7,self.y+15,label,8.3,True,MUTED);x+=w
            self.y+=24
        self.ensure(52);head()
        for row in rows:
            # tuple of (text, color, bold) or string
            cells=[]
            for v,w in zip(row,widths):
                s,c,b=v if isinstance(v,tuple) else (str(v),INK,False)
                cells.append((wrap(s,9,w-14,b),c,b))
            n=max(len(v[0]) for v in cells); cursor=0
            while cursor<n:
                room=int((780-self.y-10)//13)
                if room<1:self.page();head();room=int((780-self.y-10)//13)
                chunk=min(n-cursor,room)
                h=chunk*13+10;x=42
                for (lines,c,b),w in zip(cells,widths):
                    for j,ln in enumerate(lines[cursor:cursor+chunk]):p.text(x+7,self.y+14+13*j,ln,9,b,c)
                    x+=w
                self.y+=h;p.line(42,self.y,553,self.y);cursor+=chunk
        self.y+=12
    def finish(self):
        return self.p.finish()

def individual(record,subject,subject_label,days,now,comment=""):
    a=analyze(record["history"],subject,days,now); h=a["history"]; o=a["overall"]
    r=Report("Персональный отчёт",record["profile"]["name"],subject_label,days,now)
    r.para("ПЕРСОНАЛЬНЫЙ ОТЧЁТ",9,BLUE,True,2)
    r.para(record["profile"]["name"],23,INK,True,2)
    r.para((record["profile"]["group"] or "Без группы")+"  ·  "+r.subject+"  ·  "+PERIODS[days],10,MUTED)
    if not h:
        r.para("За выбранный период нет привязанных сданных работ. Оценка не формируется.",12,MUTED)
        if comment:r.section("Комментарий преподавателя",20);r.para(comment,11)
        return r.finish()
    latest=h[-1]["score"];c=a["comparison"]
    r.metrics([("Сдано работ",str(len(h)),f"{o['checked']} из {o['total']} заданий проверено"),
        ("Последний результат",pct(latest["percent"]),f"{num(latest['earned'])} / {num(latest['possible'])} оценённых баллов"+(" · не всё проверено" if not latest["full"] else "")),
        ("Изменение",delta(c["delta"] if c else None),f"Первый и последний тест" if c else "Недостаточно данных")])
    r.section("Динамика результатов",160)
    r.chart([(str(j+1),p["score"]["percent"],not p["score"]["full"]) for j,p in enumerate(h)],"По порядку сдачи работ · оранжевая точка: не всё проверено")
    r.para(f"За период: {pct(o['percent'])} ({num(o['earned'])} из {num(o['possible'])} оценённых баллов). Разных проверенных вопросов: {o['distinct']}.",10)
    if c:
        r.para(f"Первый и последний тест: с {pct(h[0]['score']['percent'])} до {pct(latest['percent'])}. Совпавших вопросов: {c['overlap']} из {c['latestDistinct']} в последнем.",9,MUTED)
    r.section("Карта знаний по темам",50)
    rows=[]
    for t in a["topics"]:
        d=t["comparison"];s=t["score"];l=t["last"];b=t["band"]
        rows.append((t["name"],pct(s["percent"]),pct(l["percent"]),delta(d["delta"] if d else None),f"{s['checked']}/{s['total']}", (BANDS[b] if t["key"] else "Без темы",COLORS[b],True)))
    if rows:r.table(["Тема","За период","Последний","Изменение","Проверено","Рекомендация"],[176,62,59,72,62,80],rows)
    else:r.para("Нет размеченных заданий.",10,MUTED)
    r.section("Что закрепить дальше",35)
    for band,title in [("high","Хорошие результаты"),("mid","Закрепить"),("low","Повторить"),("limited","Нужно больше данных")]:
        ts=[t["name"] for t in a["topics"] if t["key"] and t["band"]==band]
        if ts:r.para(title+": "+", ".join(ts)+".",10,COLORS[band],False,5)
    errors=[f"{t['name']} ({t['repeatErrors']})" for t in a["topics"] if t["repeatErrors"]]
    if errors:r.para("Повторные ошибки (один вопрос с баллом ниже максимума в нескольких работах): "+", ".join(errors)+".",9,MUTED)
    if not any(t["band"] in ("high","mid","low","limited") for t in a["topics"]):
        r.para("Пока нет достаточных оценок по размеченным темам.",10,MUTED)
    if comment:
        r.section("Комментарий преподавателя",20);r.para(comment,11)
    r.section("История тестирований",50)
    r.table(["№ / Дата","Работа","Результат","Проверено"],[99,274,72,66],
            [(f"{i+1} / {date(p['submittedAt'])}",p["title"],pct(p["score"]["percent"]),
              f"{p['score']['checked']}/{p['score']['total']}") for i,p in enumerate(h)])
    r.section("Как читать отчёт",90)
    r.para("Процент = набранные баллы / максимум оценённых заданий. Неоценённые задания не превращаются в нули. Рекомендации по последней работе: 80–100% — хорошо, 60–<80% — закрепить, <60% — повторить; нужны две работы с оценками и минимум три разных вопроса в полностью проверенной последней работе.",9,MUTED)
    r.para("Разница первого и последнего результата показывается только при полной проверке и минимум трёх разных вопросах в каждом из этих тестов. Разные тесты могут отличаться по сложности; процент не является оценкой уровня CEFR. Результаты актуальны на момент выгрузки.",9,MUTED)
    return r.finish()

def group_data(records,subject,days,now):
    all_rows=[]; counts=defaultdict(set); by_topic=defaultdict(list); by_week=defaultdict(list)
    for rec in records:
        pid=rec["profile"]["id"];a=analyze(rec["history"],subject,days,now)
        for p in a["history"]:
            week=(stamp(p["submittedAt"]).date()-dt.timedelta(days=stamp(p["submittedAt"]).weekday())).isoformat()
            by_week[week].extend((pid,i) for i in p["items"])
            all_rows.extend((pid,i) for i in p["items"])
            for i in p["items"]:
                by_topic[i["topicKey"]].append((pid,i))
            if p["score"]["checked"]:counts["graded"].add(pid)
            counts["submitted"].add(pid)
            counts["works"].add(p["id"])
    def aggregate(rows):
        s=score([i for _,i in rows])
        n=len({pid for pid,i in rows if knowledge.valid_grade(i.get("grade"),i["maximum"])})
        return s,n
    s,n=aggregate(all_rows)
    # Never show a score based on an individual pupil in a group report.
    weeks=[]
    for k,rows in sorted(by_week.items()):
        sc,n=aggregate(rows)
        weeks.append(dict(week=k,score=sc if n>=2 else None,n=n))
    topics=[]
    for k,rows in by_topic.items():
        sc,n=aggregate(rows)
        topics.append(dict(name=rows[0][1]["topic"] or "Без темы",score=sc if n>=2 else None,n=n))
    topics.sort(key=lambda t:(t["score"]["percent"] if t["score"] and t["score"]["percent"] is not None else math.inf,t["name"].casefold()))
    return dict(overall=s,groupsize=len(records),submitted=len(counts["submitted"]),graded=len(counts["graded"]),works=len(counts["works"]),topics=topics,weeks=weeks)
def group_pdf(records,group,subject,subject_label,days,now,comment=""):
    g=group_data(records,subject,days,now)
    knowledge.require(g["graded"]>=2,"Для общего отчёта нужны оценённые работы минимум двух учеников в выбранном периоде.",409)
    r=Report("Групповой отчёт","",subject_label,days,now)
    r.para("СВОДНЫЙ ОТЧЁТ ГРУППЫ",9,BLUE,True,2);r.para(group or "Без группы",23,INK,True,2)
    r.para(r.subject+"  ·  "+PERIODS[days],10,MUTED)
    s=g["overall"]
    r.metrics([("Участники",str(g["graded"])+"/"+str(g["groupsize"]),"Ученики с оценками / карточки"),("Результат группы",pct(s["percent"]),f"{num(s['earned'])} / {num(s['possible'])} оценённых баллов"),("Сдано попыток",str(g["works"]),f"{s['checked']} из {s['total']} заданий проверено")])
    r.section("Динамика по неделям",140)
    r.chart([(dt.date.fromisoformat(w["week"]).strftime("%d.%m"),w["score"]["percent"] if w["score"] else None,not w["score"]["full"] if w["score"] else False) for w in g["weeks"]],"Дата начала недели · оранжевая точка: не всё проверено",compact=True)
    r.para("В каждой точке учитываются работы недели по UTC. Точки с оценками только одного ученика скрыты. Состав участников может меняться.",9,MUTED)
    r.section("Результаты группы по темам",50)
    r.table(["Тема","Результат","Ученики с оценками","Проверено"],[229,83,119,80],
            [(t["name"],pct(t["score"]["percent"]) if t["score"] else "Скрыто",str(t["n"]) if t["n"]>=2 else "<2",str(t["score"]["checked"])+"/"+str(t["score"]["total"]) if t["score"] else "—") for t in g["topics"]])
    if comment:r.section("Комментарий преподавателя",20);r.para(comment,11)
    r.section("Как читать отчёт",62)
    r.para("Результат взвешен по оценённым баллам всех работ. График: до 12 последних недель с работами. Имена, индивидуальные баллы и рейтинг не выводятся. В малых группах результаты всё же можно угадывать; учитывайте согласие участников.",9,MUTED)
    r.para("Тесты и состав участников могут различаться. Процент не является оценкой CEFR. Неоценённые задания не входят в процент.",9,MUTED)
    return r.finish()

@dataclass(frozen=True)
class Download:
    data: bytes
    mime: str
    filename: str

def safe_name(s):
    s=re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]','_',unicodedata.normalize("NFC",s)).strip(" .")
    return s[:75] or "Ученик"
def prepare(db,data):
    """Read an authenticated snapshot and validate export settings."""
    knowledge.require(isinstance(data,dict) and set(data)<= {"mode","profileId","group","subject","days","comment"},"Неверные настройки отчёта.")
    mode=data.get("mode");days=data.get("days",0);sub=data.get("subject","");comment=data.get("comment","")
    knowledge.require(mode in ("individual","group","batch") and type(days)==int and days in DAYS,"Выберите формат и период.")
    knowledge.require(isinstance(sub,str) and len(sub)<=200,"Выберите предмет.")
    knowledge.require(isinstance(comment,str) and len(comment)<=2000 and "\x00" not in comment,"Комментарий до 2000 символов.")
    knowledge.require(mode!="batch" or not comment.strip(),"В массовом архиве комментарии не добавляются.")
    if mode=="individual":
        pid=data.get("profileId")
        knowledge.require(isinstance(pid,str) and re.fullmatch("[a-f0-9]{24}",pid),"Выберите карточку ученика.")
        records=[knowledge.report(db,pid)];group=""
    else:
        group=data.get("group")
        knowledge.require(isinstance(group,str) and len(group)<=160,"Выберите группу.")
        ids=[r[0] for r in db.execute("SELECT id FROM knowledge_profiles WHERE group_label=? ORDER BY name,id",(group,))]
        knowledge.require(ids,"В выбранной группе нет карточек.",409)
        knowledge.require(len(ids)<=MAX_PROFILES,f"Не более {MAX_PROFILES} карточек за один экспорт.",409)
        records=[knowledge.report(db,pid) for pid in ids]
    now=dt.datetime.now(UTC)
    wanted=knowledge.norm(sub)
    subjects={knowledge.norm(a.get("subject")):a.get("subject") for rec in records for a in rec["history"] if a.get("submittedAt")}
    knowledge.require(wanted in subjects,"В выбранных карточках нет сданных работ по этому предмету.",409)
    return mode,records,group,wanted,subjects[wanted],days,now,comment.strip()
def generate(snapshot):
    mode,records,group,sub,label,days,now,comment=snapshot
    suffix=now.strftime("%Y-%m-%d")
    if mode=="individual":
        rec=records[0]
        return Download(individual(rec,sub,label,days,now,comment),"application/pdf",f"English_with_Antony_{safe_name(rec['profile']['name'])}_{suffix}.pdf")
    if mode=="group":
        return Download(group_pdf(records,group,sub,label,days,now,comment),"application/pdf",f"English_with_Antony_группа_{safe_name(group)}_{suffix}.pdf")
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",zipfile.ZIP_DEFLATED,compresslevel=4) as z:
        # Include an explicit no-results report for a pupil with no works in the
        # period, rather than silently omitting a selected card.
        for i,rec in enumerate(records,1):
            name=safe_name(rec["profile"]["name"])
            z.writestr(f"{i:02d}_{name}_{suffix}.pdf",individual(rec,sub,label,days,now))
    return Download(buf.getvalue(),"application/zip",f"English_with_Antony_отчёты_{safe_name(group)}_{suffix}.zip")
