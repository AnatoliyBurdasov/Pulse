"""Verbatim imports, read gates, lifecycle and real SQLite backups; no external audio."""
import base64
import copy
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import audio_scripts
import pulse_backup
import pulse_update
import server
import test_cabinet as fixtures
import test_homework as hw

TEXT = '  Alex: Hello…  \r\nМия: “Hi!”\n\tAlex: [неразборчиво]\n'
SCRIPTS = [{"number":1,"text":TEXT},{"number":2,"text":"Narrator: Second recording.\n"}]
Q = dict(type='short',prompt='Who says hello?',answer='Alex',studentTip='Alex is the speaker who says hello.')

def document():
    return dict(format='pulse-test',version=1,title='Listening',showResults=True,questions=[Q],audioScripts=copy.deepcopy(SCRIPTS))

class ScriptValidation(unittest.TestCase):
    def test_verbatim_import_and_old_json(self):
        spec,_=server.import_test(json.dumps(document()))
        self.assertEqual(spec['audioScripts'],SCRIPTS)
        self.assertEqual(spec['audioScripts'][0]['text'].encode(),TEXT.encode())
        old=document();old.pop('audioScripts')
        self.assertNotIn('audioScripts',server.import_test(json.dumps(old))[0])
    def test_invalid_scripts_are_rejected_not_discarded(self):
        for entries in [None,{},[{}],[dict(number=True,text='text')],[dict(number=0,text='text')],
            [dict(number=1,text='')],[dict(number=1,text='  ')],[dict(number=1,text=123)],
            [dict(number=1,text='bad\x00text')],[dict(number=1,text='x'*50001)],SCRIPTS+SCRIPTS,
            [dict(number=1,text='a',open=True)],[dict(number=1,text='\ud800')],
            [dict(number=i,text='a') for i in range(1,22)],[dict(number=i,text='x'*50000) for i in range(1,6)]]:
            with self.subTest(entries=str(entries)[:60]),self.assertRaises(server.Problem):
                server.import_test(json.dumps({**document(),'audioScripts':entries}))
        with self.assertRaises(server.Problem):server.import_test(json.dumps({**document(),'audioScriptsOpen':True}))

class ScriptHTTP(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    c=fixtures.CabinetHTTP.c
    remote=fixtures.CabinetHTTP.remote
    def make(self):
        data=self.t('works/import','POST',dict(text=json.dumps(document()),reviewed=True))
        self.assertEqual(data['scriptsAdded'],2)
        self.assertEqual(self.t('works/import-preview','POST',dict(text=json.dumps(document())))['scriptsAdded'],2)
        return self.t('works/'+data['id'],'PATCH',dict(status='active'))
    def test_default_gates_reopen_close_teacher_only_and_exact_edit(self):
        w=self.make();path='join/'+w['code'];settings='works/'+w['id']+'/audio-scripts'
        self.assertFalse(w['audioScriptsOpen'])
        joined,h=self.c(path+'/login','POST',dict(name='Script Student',pin='1234'))
        cookie=h['Set-Cookie'].split(';')[0]
        self.assertNotIn('audioScripts',joined['work']);self.assertNotIn(TEXT,json.dumps(joined))
        self.c(settings,'GET',cookie=cookie,wanted=401)
        self.t(settings,'PATCH',dict(open=True))
        self.assertNotIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
        submitted=self.c(path,'PATCH',dict(answers=['Alex'],submit=True),cookie)[0]
        self.assertEqual(submitted['work']['audioScripts'],SCRIPTS)
        self.assertEqual(submitted['work']['audioScripts'][0]['text'].encode(),TEXT.encode())
        self.t(settings,'PATCH',dict(open=False))
        self.assertNotIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
        self.t(settings,'PATCH',dict(open=True));self.t('works/'+w['id'],'PATCH',dict(showResults=False))
        self.assertNotIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
        self.t('works/'+w['id'],'PATCH',dict(showResults=True))
        self.t('works/'+w['id']+'/students/'+joined['student']['id'],'PATCH',dict(reopen=True))
        self.assertNotIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
        self.c(path,'PATCH',dict(answers=['Alex'],submit=True),cookie)
        self.assertIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
        before=self.t('works/'+w['id'])['students']
        self.t(settings,'PATCH',dict(number=1,text=TEXT+'Edited: exactly.\r\n'))
        after=self.t('works/'+w['id']);self.assertEqual(before,after['students'])
        self.assertEqual(next(x for x in after['audioScripts'] if x['number']==1)['text'],TEXT+'Edited: exactly.\r\n')
        self.t(settings,'DELETE',dict(number=1));self.assertEqual(len(self.t(settings)['audioScripts']),1)
        self.t(settings,'DELETE',dict(number=2));self.assertFalse(self.t(settings)['open'])
        self.assertNotIn('audioScripts',self.c(path,cookie=cookie)[0]['work'])
    def test_upload_later_by_number_and_immutable_existing_audio(self):
        w=self.make();upload=dict(data=base64.b64encode(b'ID3'+b'fixture bytes'*30).decode(),number=2)
        self.assertEqual(self.t('audio/'+w['id'],'POST',upload)['number'],2)
        work=self.t('works/'+w['id']);self.assertEqual(work['audioScripts'],SCRIPTS)
        self.t('audio/'+w['id'],'POST',upload,wanted=409)
        upload['number']=1;self.assertEqual(self.t('audio/'+w['id'],'POST',upload)['number'],1)
        self.t('audio/'+w['id']+'/1','DELETE')
        self.assertEqual(self.t('works/'+w['id'])['audioScripts'],SCRIPTS)
        self.t('works/'+w['id'],'DELETE');self.assertTrue(self.t('works/'+w['id'])['trashedAt'])
        self.t('trash/'+w['id']+'/purge','POST',dict(title=w['title'],questions=len(w['questions']),students=0,confirm=True))
        self.t('works/'+w['id'],wanted=404)
        self.assertEqual(list((self.path/'audio').glob(w['id']+'.*')),[])
        with server.database() as db:self.assertIsNone(db.execute('SELECT spec FROM works WHERE id=?',(w['id'],)).fetchone())
    def test_copy_closed_and_backups_preserve_text(self):
        w=self.make();self.t('works/'+w['id']+'/audio-scripts','PATCH',dict(open=True))
        original=self.t('works/'+w['id'])
        copied=self.t('works','POST',{**original,'title':'Copy','status':'draft','audioScriptsOpen':True})
        self.assertEqual(copied['audioScripts'],SCRIPTS);self.assertFalse(copied['audioScriptsOpen'])
        self.assertEqual(copied['students'],[])
        self.assertTrue(pulse_backup.snapshot(server.DB,manual=True))
        saved=pulse_backup.recent(server.DB)[0]
        with sqlite3.connect(saved) as db:
            spec=json.loads(db.execute('SELECT spec FROM works WHERE id=?',(w['id'],)).fetchone()[0])
            self.assertEqual(spec['audioScripts'],SCRIPTS)
            self.assertTrue(spec['audioScriptsOpen'])
        root=self.path/'updater-fixture';root.mkdir();(root/'data').mkdir()
        subprocess.run(['git','init','-q',str(root)],check=True)
        (root/'.git/info/exclude').write_text('PulseUpdateBackups/\n')
        pulse_update.sqlite_copy(server.DB,root/'data/pulse.sqlite3')
        backup=pulse_update.backup_data(root,'fixture')
        with sqlite3.connect(backup/'data/pulse.sqlite3') as db:
            spec=json.loads(db.execute('SELECT spec FROM works WHERE id=?',(w['id'],)).fetchone()[0])
            self.assertEqual(spec['audioScripts'][0]['text'].encode(),TEXT.encode())

class ScriptHomework(unittest.TestCase):
    setUp=hw.HomeworkHTTP.setUp
    fixture_setup=hw.HomeworkHTTP.fixture_setup
    req=hw.HomeworkHTTP.req
    t=hw.HomeworkHTTP.t
    profile=hw.HomeworkHTTP.profile
    work=hw.HomeworkHTTP.work
    login=hw.HomeworkHTTP.login
    remote=hw.HomeworkHTTP.remote
    c=hw.HomeworkHTTP.c
    assign=hw.HomeworkHTTP.assign
    launch=hw.HomeworkHTTP.launch
    setup_hw=hw.HomeworkHTTP.setup_hw
    configure=hw.HomeworkHTTP.configure
    join=hw.HomeworkHTTP.join
    send=hw.HomeworkHTTP.send
    def test_final_attempt_remote_and_results_permission(self):
        p,ck,w=self.setup_hw()
        self.t('works/'+w['id'],'PATCH',dict(audioScripts=SCRIPTS))
        self.t('works/'+w['id']+'/audio-scripts','PATCH',dict(open=True))
        joined,data=self.join(ck,w);self.assertNotIn('audioScripts',data['work'])
        first=self.send(w,joined,data['student'],'child');self.assertNotIn('audioScripts',first['work'])
        _,headers=self.c('cabinet/retry','POST',dict(workId=w['id'],attemptNumber=1),ck,remote=True)
        signed=ck+'; '+headers['Set-Cookie'].split(';')[0]
        current=self.c('join/'+w['code'],cookie=signed,remote=True)[0]
        self.assertNotIn('audioScripts',current['work'])
        final=self.send(w,signed,current['student'],'child')
        self.assertEqual(final['work']['audioScripts'],SCRIPTS)
        self.t("works/"+w["id"],"PATCH",dict(showResults=False))
        hidden=self.c('join/'+w['code'],cookie=signed,remote=True)[0]
        self.assertNotIn('audioScripts',hidden['work'])
        self.c('works/'+w['id']+'/audio-scripts',cookie=signed,wanted=404,remote=True)
