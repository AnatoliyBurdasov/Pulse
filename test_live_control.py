"""Live settings: real HTTP/SQLite, frozen layouts and additive old-database upgrades."""
import hashlib,json,sqlite3,unittest
from unittest.mock import patch
import server,monitor
import test_cabinet as fixtures

class LiveControlHTTP(unittest.TestCase):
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
    def make(self,mode='free',shuffle=False):
        return self.t('works','POST',dict(title='Live control fixture',status='active',showResults=True,
            control=dict(mode=mode,tabs=True,copy=True,paste=True,full=False,shuffle=shuffle),
            questions=[dict(type='choice',prompt=f'Question {i}',options=['yes','no','maybe'],answer='yes',points=1) for i in range(7)]))
    def guest(self,w,name='Live student'):
        d,h=self.c('join/'+w['code']+'/login','POST',dict(name=name,pin='1234'))
        return d,h['Set-Cookie'].split(';')[0]
    def policy(self,w,mode='exam',**options):
        return self.t('works/'+w['id'],'PATCH',dict(control=dict(mode=mode,tabs=True,copy=True,paste=True,full=False,**options)))
    def event(self,w,d,ck,kind,rev=0,n=0):
        return self.c('join/'+w['code'],'PATCH',dict(studentId=d['student']['id'],controlEvent=dict(id=f'event_{n:08}',kind=kind,revision=rev)),ck)[0]
    def test_live_period_old_events_pause_reset_and_no_grading_changes(self):
        w=self.make('exam');d,ck=self.guest(w);sid=d['student']['id']
        for n in range(3):
            self.event(w,d,ck,'hidden',n=2*n)
            if n<2:self.event(w,d,ck,'back',n=2*n+1)
        self.assertTrue(self.c('join/'+w['code'],cookie=ck)[0]['work']['controlState']['paused'])
        with server.database() as db:before=db.execute('SELECT state FROM students WHERE id=?',(sid,)).fetchone()[0]
        off=self.policy(w,'free');self.assertEqual(off['controlRevision'],1)
        pol=self.c('join/'+w['code'],'PATCH',dict(studentId=sid,controlSync=True),ck)[0]
        self.assertEqual(pol['control']['mode'],'free');self.assertFalse(pol['controlState']['paused'])
        self.assertEqual(pol['controlState']['exits'],0)
        self.assertTrue(self.event(w,d,ck,'hidden',n=50)['controlChanged'])
        self.policy(w,'exam')
        self.assertTrue(self.event(w,d,ck,'hidden',rev=1,n=51)['controlChanged'])
        self.event(w,d,ck,'hidden',rev=2,n=52)
        live=self.c('join/'+w['code'],cookie=ck)[0]
        self.assertEqual(live['work']['controlState']['cycle'],1)
        with server.database() as db:after=db.execute('SELECT state FROM students WHERE id=?',(sid,)).fetchone()[0]
        self.assertEqual(before,after) # Settings/metadata requests cannot overwrite answers or presence.
        events=self.t('trash')['events'];changed=[e for e in events if e['action']=='control_changed']
        self.assertEqual(len(changed),2)
        self.assertEqual(changed[0]['details']['working'],1)
        self.assertEqual(changed[0]['details']['before']['mode'],'free')
    def test_question_and_option_order_frozen_in_both_directions_and_canonical_answers(self):
        for shuffled in (False,True):
            w=self.make('watch',shuffled);d,ck=self.guest(w)
            original=d['work']['questions'];sid=d['student']['id']
            self.policy(w,'watch',shuffle=not shuffled)
            self.assertEqual(self.c('join/'+w['code'],cookie=ck)[0]['work']['questions'],original)
            new,newck=self.guest(w,'Later student')
            with server.database() as db:
                latest=server.work_by_id(db,w['id'])
                self.assertEqual(monitor.shuffled(db,latest,d['student']),shuffled)
                self.assertEqual(monitor.shuffled(db,latest,new['student']),not shuffled)
            self.policy(w,'free')
            self.assertEqual(self.c('join/'+w['code'],cookie=ck)[0]['work']['questions'],original)
            answers=[q['options'][i%3] for i,q in enumerate(original)]
            self.c('join/'+w['code'],'PATCH',dict(studentId=sid,answers=answers),ck)
            stored=self.t('works/'+w['id'])['students'][0]['answers']
            by_prompt={q['prompt']:a for q,a in zip(original,answers)}
            self.assertEqual(stored,[by_prompt[q['prompt']] for q in w['questions']])
    def test_submission_snapshot_legacy_unknown_and_grades_untouched(self):
        w=self.make();d,ck=self.guest(w);sid=d['student']['id']
        self.c('join/'+w['code'],'PATCH',dict(answers=['yes']*7,submit=True),ck)
        with server.database(True) as db:
            db.execute('DELETE FROM pulse_submission_control WHERE student=?',(sid,)) # A real pre-feature submission.
            before=db.execute('SELECT state FROM students WHERE id=?',(sid,)).fetchone()[0]
        self.policy(w)
        self.assertIsNone(self.t('works/'+w['id']).get('submissionControls',{}).get(sid))
        self.assertIsNone(self.c('join/'+w['code'],cookie=ck)[0]['student']['controlAtSubmit'])
        with server.database() as db:self.assertEqual(db.execute('SELECT state FROM students WHERE id=?',(sid,)).fetchone()[0],before)
        fresh,fc=self.guest(w,'New student');fid=fresh['student']['id']
        self.c('join/'+w['code'],'PATCH',dict(answers=['yes']*7,submit=True),fc)
        self.policy(w,'free')
        latest=self.t('works/'+w['id'])
        self.assertEqual(latest['submissionControls'][fid]['mode'],'exam')
        self.assertEqual(latest['students'][1]['grades'],[1]*7)
        self.assertTrue(latest['showResults'])
    def test_confirmation_races_and_question_key_point_lock(self):
        w=self.make();d,ck=self.guest(w)
        self.t('works/'+w['id'],'PATCH',dict(control=dict(mode='exam'),expectedControlRevision=0,controlCounts=dict(working=0,submitted=0)),409)
        w=self.policy(w)
        self.t('works/'+w['id'],'PATCH',dict(control=dict(mode='free'),expectedControlRevision=0),409)
        for field,value in [('answer','no'),('points',5),('prompt','Changed')]:
            questions=json.loads(json.dumps(w['questions']));questions[0][field]=value
            self.t('works/'+w['id'],'PATCH',dict(control=dict(mode='free'),questions=questions),409)
        self.assertEqual(self.t('works/'+w['id'])['control']['mode'],'exam')
        self.c('works/'+w['id'],'PATCH',dict(control=dict(mode='free')),ck,wanted=401)
    def test_profile_and_homework_retry_get_new_layout_and_submission_snapshot(self):
        w=self.make('watch',True);p,code=self.profile();self.assign(p,w)
        self.t('homework/'+p['id']+'/'+w['id'],'PATCH',dict(enabled=True,maxAttempts=2,allowLate=True,dueAt=None))
        _,cab,_=self.login(code);ck=self.launch(cab,w)
        d=self.c('join/'+w['code'],cookie=ck)[0];sid=d['student']['id']
        self.policy(w,'watch',shuffle=False)
        self.assertEqual(self.c('join/'+w['code'],cookie=ck)[0]['work']['questions'],d['work']['questions'])
        self.c('join/'+w['code'],'PATCH',dict(studentId=sid,answers=['yes']*7,submit=True,revisionNumber=0,homeworkAttempt=1),ck)
        r,h=self.c('cabinet/retry','POST',dict(workId=w['id'],attemptNumber=1),cab)
        nextck=cab+'; '+h['Set-Cookie'].split(';')[0]
        retry=self.c('join/'+w['code'],cookie=nextck)[0]
        with server.database() as db:
            self.assertFalse(monitor.shuffled(db,server.work_by_id(db,w['id']),retry['student']))
            self.assertTrue(monitor.submission(db,d['student'])['shuffle'])
        self.assertEqual(retry['student']['homeworkAttempt'],2)
        self.assertEqual([q['prompt'] for q in retry['work']['questions']],[q['prompt'] for q in w['questions']])
    def test_teacher_completion_records_mode_and_closed_work_can_change_without_regrading(self):
        w=self.make('watch');d,ck=self.guest(w);sid=d['student']['id']
        self.c('join/'+w['code'],'PATCH',dict(answers=['yes']+['']*6),ck)
        self.policy(w,'exam')
        preview=self.t('works/'+w['id']+'/finish')
        self.t('works/'+w['id']+'/finish','POST',dict(version=preview['version'],complete=True,publish=True,practice=True))
        completed=self.t('works/'+w['id'])
        self.assertEqual(completed['submissionControls'][sid]['mode'],'exam')
        self.assertEqual(completed['students'][0]['grades'],[1]+[0]*6)
        before=completed['students']
        self.policy(w,'free')
        latest=self.t('works/'+w['id'])
        self.assertEqual(latest['students'],before)
        self.assertEqual(latest['submissionControls'][sid]['mode'],'exam')

    def test_additive_upgrade_on_copy_of_old_database_does_not_rewrite_records(self):
        w=self.make();student,_=self.guest(w)
        with server.database(True) as db:
            state=monitor.read(db,student['student']['id']);state.update(paused=True,cycle=3,exits=3)
            monitor.save(db,student['student']['id'],state)
        old=self.path/'old.sqlite3';copy=self.path/'upgrade.sqlite3'
        with sqlite3.connect(server.DB) as src,sqlite3.connect(old) as dst:src.backup(dst)
        with sqlite3.connect(old) as db:
            for table in ('pulse_control_versions','pulse_attempt_layout','pulse_submission_control'):db.execute('DROP TABLE '+table)
        digest=hashlib.sha256(old.read_bytes()).hexdigest()
        with sqlite3.connect(old) as src,sqlite3.connect(copy) as dst:src.backup(dst)
        def rows(path):
            with sqlite3.connect(path) as db:
                tables=[r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
                return {t:list(db.execute('SELECT * FROM '+t)) for t in tables}
        before=rows(copy)
        with patch.object(server,'DB',copy):server.initialize();server.initialize()
        after=rows(copy)
        for table,records in before.items():self.assertEqual(records,after[table],table)
        for table in ('pulse_control_versions','pulse_attempt_layout','pulse_submission_control'):self.assertEqual(after[table],[])
        self.assertEqual(hashlib.sha256(old.read_bytes()).hexdigest(),digest)
