"""Trash lifecycle, access, historical records, additive upgrades, media and backup retention."""
import base64,hashlib,json,sqlite3
from pathlib import Path
import unittest
from unittest.mock import patch
import audio,server,work_trash,pulse_backup,knowledge,cabinet
import test_cabinet as fixtures

class TrashHTTP(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    c=fixtures.CabinetHTTP.c
    remote=fixtures.CabinetHTTP.remote
    profile=fixtures.CabinetHTTP.profile
    login=fixtures.CabinetHTTP.login
    assign=fixtures.CabinetHTTP.assign
    launch=fixtures.CabinetHTTP.launch
    def make(self):
        return self.t('works','POST',dict(title='Trash fixture',status='active',subject='English',showResults=True,questions=[dict(type='short',prompt='Plural of cat',answer='cats',topic='Plurals')],audioScripts=[dict(number=1,text='  Alex: Hello.\r\nMia: Hi!\n',vocabulary=[dict(term='Hello',translation='Привет')],hideWords=dict(verbs=[],keywords=['Hello']))]))
    def sound(self,w,number=1):
        raw=b'ID3'+b'original fixture'*30
        self.t('audio/'+w['id'],'POST',dict(data=base64.b64encode(raw).decode(),number=number))
        return raw
    def guest(self,w):
        data,h=self.c('join/'+w['code']+'/login','POST',dict(name='Trash student',pin='1234'))
        cookie=h['Set-Cookie'].split(';')[0]
        self.c('join/'+w['code']+'/chat','POST',dict(text='Keep this message.'),cookie)
        self.c('join/'+w['code'],'PATCH',dict(answers=['cats'],submit=True),cookie)
        return data['student']['id'],cookie
    def confirmation(self,w):
        return dict(title=w['title'],questions=len(w['questions']),students=len(w['students']),confirm=True)
    def test_work_roundtrip_preserves_every_row_and_files_access_and_log(self):
        w=self.make();raw=self.sound(w);sid,ck=self.guest(w)
        before=self.t('works/'+w['id'])
        with server.database() as db:
            rows={t:list(map(tuple,db.execute('SELECT * FROM '+t))) for t in ['works','students','homework_attempts','messages','pulse_control']}
        self.t('works/'+w['id'],'DELETE')
        self.assertTrue(self.t('works/'+w['id'])['trashedAt'])
        self.c('join/'+w['code'],cookie=ck,wanted=404)
        self.c('join/'+w['code']+'/audio/1',cookie=ck,wanted=404)
        self.lesson.grants.add(w['code'])
        self.c('join/'+w['code'],cookie=ck,wanted=404,remote=True)
        self.c('join/'+w['code']+'/audio/1',cookie=ck,wanted=404,remote=True)
        self.req('/join/'+w['code'],headers=self.remote(ck),wanted=404,httpd=self.pupil)
        self.c('join/'+w['code'],'PATCH',dict(answers=['bad'],submit=True),ck,wanted=404)
        self.c('trash',cookie=ck,wanted=401)
        self.t('works/'+w['id'],'PATCH',dict(title='bad'),wanted=409)
        with server.database() as db:
            for t,expected in rows.items():self.assertEqual(list(map(tuple,db.execute('SELECT * FROM '+t))),expected,t)
        self.assertEqual(audio.load(self.path,w['id'],1).data,raw)
        self.t('trash/'+w['id']+'/restore','POST',{})
        self.assertEqual(self.t('works/'+w['id']),before)
        self.assertEqual(self.c('join/'+w['code'],cookie=ck)[0]['student']['grades'],[1])
        actions=[e['action'] for e in self.t('trash')['events'] if e['workId']==w['id']]
        self.assertEqual(actions,['work_restored','work_deleted'])
    def test_history_homework_journal_and_student_aggregates_survive_trash(self):
        w=self.make();p,code=self.profile();self.assign(p,w)
        self.t('homework/'+p['id']+'/'+w['id'],'PATCH',dict(enabled=True,maxAttempts=1,allowLate=True,dueAt=None))
        _,ck,_=self.login(code,True);joined=self.launch(ck,w,True)
        initial=self.c('join/'+w['code'],cookie=joined,remote=True)[0]
        self.c('join/'+w['code'],'PATCH',dict(studentId=initial['student']['id'],answers=['cats'],submit=True,revisionNumber=0,homeworkAttempt=1),joined,remote=True)
        profile_before=self.t('knowledge/profiles/'+p['id'])
        homework_before=self.t('homework/'+p['id']+'/'+w['id'])
        dashboard_before=self.c('cabinet/session',cookie=ck,remote=True)[0]
        lesson=dict(title='Past lesson',group='Adults',startAt='2020-01-01T10:00:00Z',endAt='2020-01-01T11:00:00Z',status='completed',notes='Old note',homework='Old homework',nextPlan='',workId=w['id'],participants=[dict(profileId=p['id'],attendance='present',note='Keep')])
        recorded=self.t('journal','POST',lesson)
        profile_before=self.t('knowledge/profiles/'+p['id'])
        self.t('works/'+w['id'],'DELETE')
        self.assertEqual(self.t('knowledge/profiles/'+p['id']),profile_before)
        self.assertEqual(self.t('homework/'+p['id']+'/'+w['id']),homework_before)
        self.assertEqual(self.t('journal/'+recorded['id']),recorded)
        dashboard=self.c('cabinet/session',cookie=ck,remote=True)[0]
        self.assertEqual(dashboard['works'],[]);self.assertEqual(dashboard['topics'],dashboard_before['topics'])
        self.assertEqual(dashboard['trend'][0]['percent'],dashboard_before['trend'][0]['percent'])
        self.assertNotIn(w['title'],json.dumps(dashboard))
        self.c('cabinet/open','POST',dict(workId=w['id']),ck,wanted=404,remote=True)
        self.c('join/'+w['code'],cookie=joined,wanted=404,remote=True)
        self.t('trash/'+w['id']+'/restore','POST',{})
        self.assertEqual(self.c('cabinet/session',cookie=ck,remote=True)[0],dashboard_before)
    def test_permanent_delete_requires_current_explicit_confirmation_and_keeps_log(self):
        w=self.make();self.sound(w);self.guest(w);current=self.t('works/'+w['id'])
        self.t('trash/'+w['id']+'/purge','POST',self.confirmation(current),wanted=409)
        self.t('works/'+w['id'],'DELETE')
        for bad in [{},dict(confirm=True),{**self.confirmation(current),'students':0},{**self.confirmation(current),'confirm':1}]:
            self.t('trash/'+w['id']+'/purge','POST',bad,wanted=409)
        self.assertTrue(audio.numbers(self.path,w['id']))
        self.t('trash/'+w['id']+'/purge','POST',self.confirmation(current))
        self.t('works/'+w['id'],wanted=404)
        self.assertEqual(audio.numbers(self.path,w['id']),[])
        events=self.t('trash')['events'];self.assertEqual(events[0]['action'],'work_purged');self.assertEqual(events[0]['title'],w['title']);self.assertEqual(events[0]['students'],1)
    def test_individual_media_restores_bytes_original_vocabulary_and_blocks_conflicts(self):
        w=self.make();raw=self.sound(w)
        original=self.path/'audio_original'/f"{w['id']}.1.mp3";original.parent.mkdir(exist_ok=True);original.write_bytes(b'original uncompressed bytes')
        self.t('audio/'+w['id']+'/1','DELETE')
        entry=next(e for e in self.t('trash')['media'] if e['kind']=='audio')
        self.assertEqual(audio.numbers(self.path,w['id']),[]);self.assertFalse(original.exists())
        self.sound(w);self.t('trash/media/'+entry['id']+'/restore','POST',{},wanted=409)
        self.assertEqual(audio.load(self.path,w['id'],1).data,raw)
        self.t('audio/'+w['id']+'/1','DELETE');self.t('trash/media/'+entry['id']+'/restore','POST',{})
        self.assertEqual(audio.load(self.path,w['id'],1).data,raw);self.assertEqual(original.read_bytes(),b'original uncompressed bytes')
        self.t('works/'+w['id']+'/audio-scripts','DELETE',dict(number=1))
        script=next(e for e in self.t('trash')['media'] if e['kind']=='script')
        self.t('trash/media/'+script['id']+'/restore','POST',{})
        restored=self.t('works/'+w['id']);self.assertEqual(restored['audioScripts'],w['audioScripts']);self.assertFalse(restored['audioScriptsOpen'])
        self.assertEqual(restored['students'],[])
    def test_audio_copy_survives_filesystem_removal_failure(self):
        w=self.make();raw=self.sound(w)
        with self.assertRaises(OSError):
            with server.database(True) as db,patch.object(audio,'remove',side_effect=OSError('fixture failure')):
                work_trash.save_audio(db,self.t('works/'+w['id']),self.path,1,server.now())
        self.assertTrue(self.t('trash')['media'])
        with server.database() as db:self.assertEqual(db.execute('SELECT content FROM removed_media_files').fetchone()[0],raw)
    def test_bulk_audio_removal_never_deletes_a_concurrent_unarchived_upload(self):
        w=self.make();self.sound(w);original_remove=audio.remove
        def concurrent_upload(folder,wid,number=None):
            (self.path/'audio'/f'{wid}.2.mp3').write_bytes(b'ID3late transport fixture')
            return original_remove(folder,wid,number)
        with server.database(True) as db,patch.object(audio,'remove',side_effect=concurrent_upload):
            work_trash.save_audio(db,server.work_by_id(db,w['id']),self.path,None,server.now())
        self.assertEqual(audio.numbers(self.path,w['id']),[2])
        self.assertEqual(audio.load(self.path,w['id'],2).data,b'ID3late transport fixture')
        self.assertEqual(len(self.t('trash')['media']),1)

    def test_upgrade_copy_of_old_schema_and_existing_backup_files_untouched(self):
        w=self.make();self.guest(w)
        # Build a preceding-format fixture with all old tables and records, then upgrade a COPY.
        with server.database(True) as db:
            for table in ['removed_media_files','removed_media','work_trash','trash_log']:db.execute('DROP TABLE '+table)
        old=self.path/'old-format.sqlite3'
        with sqlite3.connect(server.DB) as src,sqlite3.connect(old) as dst:src.backup(dst)
        old_hash=hashlib.sha256(old.read_bytes()).hexdigest()
        copy=self.path/'upgraded-copy.sqlite3'
        with sqlite3.connect(old) as src,sqlite3.connect(copy) as dst:src.backup(dst)
        def rows(path):
            with sqlite3.connect(path) as db:return {t:list(db.execute('SELECT * FROM '+t)) for t in ['works','students','settings','homework_attempts','knowledge_profiles','knowledge_links']}
        expected=rows(copy)
        with patch.object(server,'DB',copy):
            server.initialize();server.initialize()
            self.assertEqual(rows(copy),expected)
            with server.database(True) as db:work_trash.move(db,server.work_by_id(db,w['id']),'1970-01-01T00:00:00Z')
            server.initialize()
            with server.database() as db:self.assertTrue(work_trash.contains(db,w['id']))
        self.assertEqual(hashlib.sha256(old.read_bytes()).hexdigest(),old_hash)
        # Rebuild missing additive tables on the fixture active DB for normal teardown.
        server.initialize()
        sentinels=[]
        for i in range(18):
            target=self.path/f'pulse_before_{i:02}.sqlite3';target.write_bytes(old.read_bytes());sentinels.append((target,hashlib.sha256(target.read_bytes()).hexdigest()))
        self.assertTrue(pulse_backup.snapshot(server.DB,manual=True))
        for path,checksum in sentinels:self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(),checksum)
        backups=pulse_backup.directory(server.DB)
        for i in range(18):
            (backups/f'pulse-2000-01-01_00-00-{i:02}-manual.sqlite3').write_bytes(old.read_bytes())
        self.assertTrue(pulse_backup.snapshot(server.DB,manual=True))
        self.assertEqual(len([p for p in pulse_backup.recent(server.DB) if p.name.endswith('-manual.sqlite3')]),14)
        for path,checksum in sentinels:self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(),checksum)
