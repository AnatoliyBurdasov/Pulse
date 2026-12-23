"""Local ngrok estimates. No tokens, names, answers, headers or IPs in this store."""
import contextlib
import datetime as dt
import sqlite3
import threading

REQUEST_LIMIT = 20_000
BYTE_LIMIT = 1_000_000_000


def month_key():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m")


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def forecast(usage, samples):
    req, size = usage["requests"], usage["bodyBytes"]
    if req is None or size is None:
        return {"available":False}
    left = max(0, REQUEST_LIMIT-req), max(0, BYTE_LIMIT-size)
    pct = max(req*100/REQUEST_LIMIT, size*100/BYTE_LIMIT)
    n = len(samples)
    out = dict(available=True, left=left[0], leftBytes=left[1],
               warning=max(v for v in (0,70,85,95,100) if v <= pct),
               resource="requests" if req*BYTE_LIMIT >= size*REQUEST_LIMIT else "bytes",
               samples=n, lessons=None)
    if n and not usage["incomplete"]:
        requests=sum(r[0] for r in samples)
        body=sum(r[1] for r in samples)
        out.update(avg=round(requests/n),avgBytes=round(body/n))
        if n>=2 and requests:
            by_req=left[0]*n//requests
            by_size=left[1]*n//body if body else by_req
            out.update(lessons=min(by_req,by_size),limitedBy="bytes" if by_size<by_req else "requests")
    return out


class UsageMeter:
    def __init__(self,path,clock=month_key):
        self.path=path
        self.clock=clock
        self.lock=threading.RLock()
        self.incomplete=False
        self.eco=False
        try:
            with self.connection() as db:
                db.executescript("""
                CREATE TABLE IF NOT EXISTS totals(
                    month TEXT PRIMARY KEY,requests INTEGER NOT NULL,body_bytes INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY,value INTEGER);
                CREATE TABLE IF NOT EXISTS runs(
                    id TEXT PRIMARY KEY,started TEXT NOT NULL,ended TEXT,reason TEXT NOT NULL DEFAULT '',
                    requests INTEGER DEFAULT 0,bytes INTEGER DEFAULT 0,saves INTEGER DEFAULT 0);
                CREATE TABLE IF NOT EXISTS actors(
                    run TEXT NOT NULL,actor TEXT NOT NULL,requests INTEGER NOT NULL,bytes INTEGER NOT NULL,
                    PRIMARY KEY(run,actor));
                """)
                r=db.execute("SELECT value FROM preferences WHERE key='economy'").fetchone()
                self.eco=bool(r and r[0])
        except (sqlite3.Error,OSError):
            self.incomplete=True

    @contextlib.contextmanager
    def connection(self):
        with contextlib.closing(sqlite3.connect(self.path, timeout=1)) as db:
            with db:
                yield db

    def economy(self,enabled):
        try:
            with self.lock:
                with self.connection() as db:
                    db.execute("INSERT OR REPLACE INTO preferences VALUES('economy',?)",(int(enabled),))
                self.eco=enabled
            return True
        except (sqlite3.Error,OSError):
            return False

    def finish(self,run,reason):
        if not run:return
        try:
            with self.lock,self.connection() as db:
                db.execute("UPDATE runs SET ended=?,reason=? WHERE id=? AND ended IS NULL",
                           (timestamp(),reason,run))
        except (sqlite3.Error,OSError):
            self.incomplete=True

    def record(self,response_body_bytes,run=None,actor="",saved=False):
        # A meter failure never prevents saving quiz answers.
        try:
            with self.lock,self.connection() as db:
                size=max(0,int(response_body_bytes))
                db.execute("""INSERT INTO totals VALUES(?,1,?)
                    ON CONFLICT(month) DO UPDATE SET
                    requests=requests+1,body_bytes=body_bytes+excluded.body_bytes""",(self.clock(),size))
                if run:
                    db.execute("""INSERT INTO runs(id,started,requests,bytes,saves) VALUES(?,?,1,?,?)
                        ON CONFLICT(id) DO UPDATE SET requests=requests+1,bytes=bytes+excluded.bytes,
                        saves=saves+excluded.saves""",(run,timestamp(),size,int(saved)))
                    db.execute("""INSERT INTO actors VALUES(?,?,1,?) ON CONFLICT(run,actor)
                        DO UPDATE SET requests=requests+1,bytes=bytes+excluded.bytes""",(run,actor,size))
        except (sqlite3.Error,OSError):
            self.incomplete=True

    def snapshot(self):
        with self.lock:
            month=self.clock()
            try:
                with self.connection() as db:
                    r=db.execute("SELECT requests,body_bytes FROM totals WHERE month=?",(month,)).fetchone()
                requests,body_bytes=r or (0,0)
            except (sqlite3.Error,OSError):
                self.incomplete=True
                requests=body_bytes=None
            return dict(month=month,requests=requests,bodyBytes=body_bytes,
                        requestLimit=REQUEST_LIMIT,byteLimit=BYTE_LIMIT,incomplete=self.incomplete)

    def status(self,usage,run):
        samples=[]
        current=None
        try:
            with self.lock,self.connection() as db:
                samples=db.execute("""SELECT requests,bytes FROM runs WHERE reason='done' AND saves>0
                    ORDER BY rowid DESC LIMIT 10""").fetchall()
                if run:
                    current=db.execute("""SELECT requests,bytes,
                       (SELECT COUNT(*) FROM actors WHERE run=? AND actor!='') FROM runs WHERE id=?""",
                       (run,run)).fetchone()
        except (sqlite3.Error,OSError):
            self.incomplete=True
            usage["incomplete"]=True
        return dict(eco=self.eco,run=run,current=current,**forecast(usage,samples))

    def history(self,active,before):
        with self.lock,self.connection() as db:
            rows=db.execute("""SELECT rowid,id,started,ended,reason,requests,bytes,saves FROM runs
                WHERE (?=0 OR rowid<?) ORDER BY rowid DESC LIMIT 21""",(before,before)).fetchall()
            items=[]
            for number,key,start,end,reason,req,size,saves in rows[:20]:
                actors=[dict(ref=a,requests=b,bytes=c) for a,b,c in db.execute(
                    "SELECT actor,requests,bytes FROM actors WHERE run=? ORDER BY requests DESC",(key,))]
                items.append(dict(number=number,start=start,end=end,requests=req,bytes=size,saves=saves,
                     state=reason or ('live' if key==active else 'interrupted'),actors=actors))
            return dict(items=items,more=rows[19][0] if len(rows)>20 else 0)
