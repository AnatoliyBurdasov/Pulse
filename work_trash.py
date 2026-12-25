"""Additive, non-expiring trash and an independent action log. No backup-file scanning."""
import json
import os
import secrets
from pathlib import Path
import audio
import audio_scripts

SCHEMA = '''
CREATE TABLE IF NOT EXISTS work_trash(work_id TEXT PRIMARY KEY REFERENCES works(id) ON DELETE CASCADE, deleted_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS removed_media(id TEXT PRIMARY KEY,work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,kind TEXT NOT NULL,number INTEGER NOT NULL,created TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS removed_media_files(item_id TEXT NOT NULL REFERENCES removed_media(id) ON DELETE CASCADE,folder TEXT NOT NULL,name TEXT NOT NULL,content BLOB NOT NULL,PRIMARY KEY(item_id,folder,name));
CREATE TABLE IF NOT EXISTS trash_log(id INTEGER PRIMARY KEY AUTOINCREMENT,work_id TEXT NOT NULL,action TEXT NOT NULL,created TEXT NOT NULL,actor TEXT NOT NULL,summary TEXT NOT NULL);
'''

def contains(db,wid):
    return bool(db.execute('SELECT 1 FROM work_trash WHERE work_id=?',(wid,)).fetchone())

def summary(work):
    return dict(title=work['title'],questions=len(work['questions']),students=len(work['students']))

def log(db,work,action,now,number=None,details=None):
    actor=db.execute("SELECT value FROM settings WHERE key='name'").fetchone()
    snapshot=summary(work)
    if details is not None:snapshot["details"]=details
    if number is not None:snapshot['number']=number
    db.execute('INSERT INTO trash_log(work_id,action,created,actor,summary) VALUES (?,?,?,?,?)',
        (work['id'],action,now,actor[0] if actor else 'Учитель',json.dumps(snapshot,ensure_ascii=False)))

def move(db,work,now):
    if not contains(db,work['id']):
        db.execute('INSERT INTO work_trash VALUES (?,?)',(work['id'],now))
        log(db,work,'work_deleted',now)

def restore(db,work,now):
    db.execute('DELETE FROM work_trash WHERE work_id=?',(work['id'],))
    log(db,work,'work_restored',now)

def save_script(db,work,entry,now):
    key=secrets.token_hex(12)
    db.execute('INSERT INTO removed_media VALUES (?,?,?,?,?,?)',(key,work['id'],'script',entry['number'],now,json.dumps(entry,ensure_ascii=False)))
    log(db,work,'script_deleted',now,entry['number'])
    return key

def save_audio(db,work,data_dir,number,now,*,remove=True):
    found=audio.files(data_dir,work['id'])
    if number is not None:
        if not str(number).isdigit() or int(number) not in found:raise audio.AudioError('Запись не найдена.',404)
        found={int(number):found[int(number)]}
    for num,path in found.items():
        key=secrets.token_hex(12)
        db.execute('INSERT INTO removed_media VALUES (?,?,?,?,?,?)',(key,work['id'],'audio',num,now,'{}'))
        paths=[('audio',path)]
        stem=work['id'] if num==0 else f"{work['id']}.{num}"
        paths += [('audio_original',Path(data_dir)/'audio_original'/f'{stem}.{ext}') for ext in audio.TYPES]
        for folder,file in paths:
            if file.is_file():
                db.execute('INSERT INTO removed_media_files VALUES (?,?,?,?)',(key,folder,file.name,file.read_bytes()))
        if remove:log(db,work,'audio_deleted',now,num)
    # The recovery copy must survive even a later filesystem error or process exit.
    db.commit()
    if remove:
        # A concurrent upload may finish after the snapshot. Never delete a new
        # number that was not included in these recovery copies.
        for saved_number in found:audio.remove(data_dir,work['id'],saved_number)

def restore_media(db,work,item,data_dir,now):
    if item['kind']=='script':
        stored=json.loads(db.execute('SELECT spec FROM works WHERE id=?',(work['id'],)).fetchone()[0])
        if any(s['number']==item['number'] for s in stored.get('audioScripts',[])):
            raise audio.AudioError('Этот номер скрипта уже занят. Сначала переместите текущий скрипт в корзину.',409)
        try:stored['audioScripts']=audio_scripts.validate([*stored.get('audioScripts',[]),json.loads(item['payload'])])
        except audio_scripts.ScriptError as exc:raise audio.AudioError(str(exc),409) from None
        stored['audioScriptsOpen']=False
        db.execute('UPDATE works SET spec=? WHERE id=?',(json.dumps(stored,ensure_ascii=False),work['id']))
    else:
        written=[]
        with audio.SAVE_LOCK:
            if len(audio.files(data_dir,work['id']))>=audio.COUNT:
                raise audio.AudioError('В работе уже максимальное число записей.',409)
            if item['number'] in audio.files(data_dir,work['id']):
                raise audio.AudioError('Этот номер аудио уже занят. Сначала переместите текущую запись в корзину.',409)
            try:
                for file in db.execute('SELECT folder,name,content FROM removed_media_files WHERE item_id=?',(item['id'],)):
                    folder=Path(data_dir)/file['folder'];folder.mkdir(mode=0o700,exist_ok=True)
                    target=folder/file['name']
                    if target.exists():raise audio.AudioError('Файл с таким именем уже существует.',409)
                    with open(os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as out:
                        written.append(target);out.write(file['content'])
            except BaseException:
                for target in written:target.unlink(missing_ok=True)
                raise
    db.execute('DELETE FROM removed_media WHERE id=?',(item['id'],))
    log(db,work,item['kind']+'_restored',now,item['number'])

def listing(db,data_dir,load):
    works=[]
    for row in db.execute('SELECT work_id,deleted_at FROM work_trash ORDER BY deleted_at DESC,work_id'):
        work=load(db,row['work_id']);works.append(dict(id=work['id'],deletedAt=row['deleted_at'],status=work['status'],audioCount=len(audio.numbers(data_dir,work['id'])),scriptCount=len(work.get('audioScripts',[])),**summary(work)))
    media=[]
    for r in db.execute('SELECT m.*,w.spec FROM removed_media m JOIN works w ON w.id=m.work_id ORDER BY created DESC,id'):
        media.append(dict(id=r['id'],workId=r['work_id'],title=json.loads(r['spec'])['title'],kind=r['kind'],number=r['number'],created=r['created'],workTrashed=contains(db,r['work_id'])))
    events=[dict(id=r['id'],workId=r['work_id'],action=r['action'],created=r['created'],actor=r['actor'],**json.loads(r['summary'])) for r in db.execute('SELECT * FROM trash_log ORDER BY id DESC')]
    return dict(works=works,media=media,events=events)
