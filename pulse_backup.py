"""Consistent local snapshots of the active SQLite file, outside public/."""
import sqlite3, os, tempfile, threading, time
from datetime import datetime
from pathlib import Path
from contextlib import closing

_lock = threading.Lock()
_errors = {}

def directory(path):
    folder = path.parent / 'JournalBackups'
    if folder.is_symlink():
        raise OSError('Unexpected backup location')
    return folder

def recent(path):
    folder=directory(path)
    return sorted([p for p in folder.glob('pulse-*.sqlite3') if p.is_file() and not p.is_symlink()],reverse=True)

def info(path):
    try:
        records=recent(path)
        return dict(files=[x.name for x in records[:28]],error=_errors.get(path,False))
    except OSError:
        return dict(files=[],error=True)

def snapshot(path,manual=False):
    path=Path(path)
    with _lock:
        try:
            if not path.is_file():return False
            folder=directory(path)
            folder.mkdir(mode=0o700,exist_ok=True)
            now=datetime.now()
            kind='manual' if manual else 'auto'
            name='pulse-'+now.strftime('%Y-%m-%d_%H-%M-%S-%f')+'-'+kind+'.sqlite3'
            if not manual and any(x.name.startswith(name[:16]) and x.name.endswith('-auto.sqlite3') for x in recent(path)):
                return True
            fd,tmp=tempfile.mkstemp(dir=folder,suffix='.part')
            os.close(fd)
            try:
                with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True,timeout=5)) as src, closing(sqlite3.connect(tmp)) as dst:
                    deadline=time.monotonic()+30
                    def limit(*_):
                        if time.monotonic()>deadline:raise TimeoutError()
                    src.backup(dst,pages=512,progress=limit)
                    if dst.execute('PRAGMA quick_check').fetchone()[0]!='ok':raise OSError()
                    dst.execute('PRAGMA journal_mode=DELETE')
                os.replace(tmp,folder/name)
            finally:
                for suffix in ('','-wal','-shm','-journal'):
                    Path(tmp+suffix).unlink(missing_ok=True)
            files=[x for x in recent(path) if x.name.endswith('-'+kind+'.sqlite3')]
            for item in files[14:]:item.unlink()
            _errors.pop(path,None)
            return True
        except (OSError,sqlite3.Error,ValueError):
            _errors[path]=True
            return False

def start(path):
    if not snapshot(path):print("Не удалось создать копию базы. Проверьте папку данных и место на диске.")
    def daily():
        while True:
            time.sleep(1800)
            snapshot(path)
    threading.Thread(target=daily,name='PulseBackup',daemon=True).start()
