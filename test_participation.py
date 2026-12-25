"""Card summaries read attempts and history without modifying stored records."""
import json
import sqlite3
import unittest
from unittest.mock import patch
import server
import test_knowledge_http as fixtures

class Participation(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:');self.db.row_factory=sqlite3.Row
        self.addCleanup(self.db.close)
        self.db.executescript('''CREATE TABLE students(id TEXT,work TEXT,state TEXT);
          CREATE TABLE profile_attempts(attempt_id TEXT,profile_id TEXT);
          CREATE TABLE knowledge_links(attempt_id TEXT,profile_id TEXT);
          CREATE TABLE homework_attempts(student_id TEXT,attempt_no INTEGER,state TEXT);''')
    def attempt(self,sid,name,started,submitted=None,profile=None):
        state=dict(id=sid,name=name,startedAt=started,submittedAt=submitted)
        self.db.execute('INSERT INTO students VALUES (?,?,?)',(sid,'w',json.dumps(state)))
        if profile:self.db.execute('INSERT INTO knowledge_links VALUES (?,?)',(sid,profile))
        return state
    def test_homework_history_unique_people_latest_status_and_no_writes(self):
        current=self.attempt('s','Alex','2026-12-24T08:00:00Z',profile='p')
        old={**current,'startedAt':'2026-12-20T08:00:00Z','submittedAt':'2026-12-20T09:00:00Z'}
        self.db.execute('INSERT INTO homework_attempts VALUES (?,?,?)',('s',1,json.dumps(old)))
        before=list(self.db.iterdump());writes=self.db.total_changes
        summary=server.teacher_participation(self.db)['w']
        self.assertEqual(summary['dates'],['2026-12-20T08:00:00Z','2026-12-24T08:00:00Z'])
        self.assertEqual(summary['participants'],[dict(id='s',name='Alex',startedAt=current['startedAt'],submitted=False)])
        self.assertEqual(list(self.db.iterdump()),before);self.assertEqual(self.db.total_changes,writes)
    def test_identity_uses_profile_not_name(self):
        self.attempt('a','Alex','2026-12-20T08:00:00Z',profile='p')
        self.attempt('b','Alex new','2026-12-24T08:00:00Z','2026-12-24T09:00:00Z',profile='p')
        self.attempt('c','Alex','2026-12-24T07:00:00Z',profile='other')
        self.attempt('d','Alex','2026-12-24T07:00:00Z')
        people=server.teacher_participation(self.db)['w']['participants']
        self.assertEqual(len(people),3);self.assertEqual(people[0]['name'],'Alex new')
        self.assertTrue(people[0]['submitted'])
    def test_profiles_map_each_linked_attempt_for_the_students_page(self):
        self.attempt('a','Alex','2026-12-20T08:00:00Z',profile='p')
        self.attempt('b','Alex new','2026-12-24T08:00:00Z',profile='p')
        self.attempt('d','Alex','2026-12-24T07:00:00Z')
        self.assertEqual(server.teacher_participation(self.db)['w']['profiles'],{'a':'p','b':'p'})
    def test_no_attempts_and_missing_dates_never_use_work_creation(self):
        self.assertEqual(server.teacher_participation(self.db),{})
        self.attempt('s','Alex',None)
        summary=server.teacher_participation(self.db)['w']
        self.assertEqual(summary['dates'],[]);self.assertIsNone(summary['participants'][0]['startedAt'])

class ParticipationHTTP(unittest.TestCase):
    def setUp(self):
        limiter=patch.object(server,"ATTEMPTS",{})
        limiter.start();self.addCleanup(limiter.stop)
        fixtures.KnowledgeHTTP.setUp(self)
    req=fixtures.KnowledgeHTTP.req
    t=fixtures.KnowledgeHTTP.t
    def test_metadata_is_teacher_only_and_list_request_is_read_only(self):
        w=self.t('works','POST',dict(title='Card test',status='active',questions=[dict(type='short',prompt='One?',answer='1')]))
        path='/api/join/'+w['code']
        first,h=self.req(path+'/login','POST',dict(name='Private Alex',pin='1234'))
        cookie={'Cookie':h['Set-Cookie'].split(';')[0]}
        self.req(path+'/login','POST',dict(name='Private Beth',pin='5678'))
        with server.database() as db:before=list(db.iterdump())
        listed=self.t('works')['works'];card=next(x for x in listed if x['id']==w['id'])
        self.assertEqual([x['name'] for x in card['participation']['participants']],['Private Alex','Private Beth'])
        self.assertEqual(len(card['participation']['dates']),2)
        with server.database() as db:self.assertEqual(list(db.iterdump()),before)
        public,_=self.req(path,headers=cookie)
        self.assertNotIn('participation',json.dumps(public));self.assertNotIn('Private Beth',json.dumps(public))
        self.req('/api/works',headers=cookie,wanted=401)
