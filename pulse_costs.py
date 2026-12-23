"""Local estimates for written review only. No student, batch or credential fields."""
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

# Nano USD per token for standard text requests. Source: developers.openai.com/api/docs/models/
RATES = {"gpt-5.4-mini": (750,75,4500), "gpt-5.4": (2500,250,15000)}
_failed = False

def prices(model):
    return list(RATES) if model in RATES else [model]

def directory():
    parent = Path.home() / ("Library/Application Support" if sys.platform == "darwin" else ".local/share")
    return parent / "English with Antony"

def connect():
    path = directory()
    path.mkdir(mode=0o700,parents=True,exist_ok=True)
    file = path/"written-usage.sqlite3"
    if file.is_symlink():
        raise OSError()
    file.touch(mode=0o600,exist_ok=True)
    db = sqlite3.connect(file,timeout=1)
    try:
        db.execute("""CREATE TABLE IF NOT EXISTS usage (
            ts INTEGER, model TEXT, answers INTEGER, input INTEGER, cached INTEGER, output INTEGER, nano INTEGER)""")
        return db
    except Exception:
        db.close()
        raise

def estimate(model, response):
    usage = response.get("usage")
    if not isinstance(usage,dict):
        return None,None,None,None
    a,b = usage.get("input_tokens"),usage.get("output_tokens")
    details = usage.get("input_tokens_details")
    cached = details.get("cached_tokens",0) if isinstance(details,dict) else 0
    if not all(type(v) is int and 0<=v<10**8 for v in (a,b,cached)) or cached>a:
        return None,None,None,None
    if model not in RATES or response.get("service_tier") not in (None,"default","auto","standard"):
        return a,cached,b,None
    normal,discount,out = RATES[model]
    return a,cached,b,(a-cached)*normal + cached*discount + b*out

def record(model, count, response):
    global _failed
    if not isinstance(response,dict) or not count:
        return
    try:
        values = (int(time.time()), model, count, *estimate(model,response))
        with closing(connect()) as db, db:
            db.execute("INSERT INTO usage VALUES(?,?,?,?,?,?,?)",values)
    except Exception:
        # Never repeat a paid call if local accounting fails.
        _failed = True

def summary():
    try:
        today = time.localtime()
        start = int(time.mktime((today.tm_year,today.tm_mon,1,0,0,0,0,0,-1)))
        end = int(time.mktime((today.tm_year+(today.tm_mon==12),today.tm_mon%12+1,1,0,0,0,0,0,-1)))
        with closing(connect()) as db:
            last = db.execute("SELECT model,answers,input,output,nano,ts FROM usage ORDER BY rowid DESC LIMIT 1").fetchone()
            n,unknown,total = db.execute("SELECT COUNT(*),COUNT(*)-COUNT(nano),COALESCE(SUM(nano),0) FROM usage WHERE ts>=? AND ts<?",(start,end)).fetchone()
        return {"monthNano":total,"calls":n,"unknown":unknown,"warning":_failed,
            "last":dict(zip(("model","answers","input","output","nano","time"),last)) if last else None}
    except Exception:
        return {"warning":True}
