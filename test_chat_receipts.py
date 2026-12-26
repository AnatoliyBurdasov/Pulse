import json,sqlite3,unittest
import server,chat
import test_cabinet as fixtures
class ReceiptTests(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    c=fixtures.CabinetHTTP.c
    remote=fixtures.CabinetHTTP.remote
    def work(self):
        return self.t('works','POST',dict(title='Read receipts fixture',status='active',questions=[dict(type='short',prompt='Word',answer='yes')]))
    def join_pupil(self,w,name):
        d,h=self.c('join/'+w['code']+'/login','POST',dict(name=name,pin='1234'));return d['student']['id'],h['Set-Cookie'].split(';')[0]
    def test_direction_scoping_polling_timestamp_idempotence_and_voice(self):
        w=self.work();sid,ck=self.join_pupil(w,'First pupil');other,oc=self.join_pupil(w,'Other pupil');url='join/'+w['code'];teacher='works/'+w['id']+'/chat/'+sid
        outgoing=self.t(teacher,'POST',dict(text='Hello 🙂'))['messages'][-1]
        incoming=self.c(url+'/chat','POST',dict(text='Answer 👍'),ck)[0]['messages'][-1]
        for _ in range(2):self.c(url+'/chat',cookie=ck);self.t('works/'+w['id'])
        self.assertNotIn('readAt',self.c(url+'/chat',cookie=ck)[0]['messages'][0])
        self.c(url+'/chat','PATCH',dict(ids=[outgoing['id']]),oc)
        self.assertNotIn('readAt',self.c(url+'/chat',cookie=ck)[0]['messages'][0])
        response=self.c(url+'/chat','PATCH',dict(ids=[outgoing['id'],incoming['id']]),ck)[0]
        when=response['messages'][0]['readAt'];self.assertTrue(when);self.assertNotIn('readAt',response['messages'][1])
        self.assertEqual(self.c(url+'/chat','PATCH',dict(ids=[outgoing['id']]),ck)[0]['messages'][0]['readAt'],when)
        response=self.t(teacher,'PATCH',dict(ids=[incoming['id'],outgoing['id']]))
        self.assertTrue(response['messages'][1]['readAt'])
        self.assertEqual(self.t('works/'+w['id'])['chat'][sid]['unread'],0)
        with server.database(True) as db:
            s=next(s for s in server.work_by_id(db,w['id'])['students'] if s['id']==sid)
            voice=chat.add(db,w,s,chat.Voice(b'test sound','audio/wav',2),True)['messages'][-1]
        response=self.c(url+'/chat','PATCH',dict(ids=[voice['id']]),ck)[0]
        self.assertTrue(response['messages'][-1]['readAt']);self.assertEqual(response['messages'][-1]['voice'],2)
        with server.database() as db:self.assertEqual(chat.voice(db,sid,voice['id']).data,b'test sound')
        for bad in ({'ids':[True]},{'ids':[]},{'ids':[1],'readAt':'fake'},{'ids':'all'}):self.c(url+'/chat','PATCH',bad,ck,wanted=400)
        self.c(url+'/chat','PATCH',dict(ids=[outgoing['id']]),wanted=401)
        self.lesson.grants.add(w['code'])
        self.c(url+'/chat','PATCH',dict(ids=[outgoing['id']]),ck,remote=True)
    def test_old_seen_rows_have_no_invented_time_and_upgrade_is_additive(self):
        w=self.work();sid,ck=self.join_pupil(w,'Legacy pupil');url='join/'+w['code']
        m=self.c(url+'/chat','POST',dict(text='Legacy'),ck)[0]['messages'][0]
        with server.database(True) as db:
            db.execute('UPDATE messages SET seen=1 WHERE id=?',(m['id'],));db.execute('DROP TABLE message_receipts')
            before=list(map(tuple,db.execute('SELECT * FROM messages')))
        server.initialize()
        with server.database() as db:self.assertEqual(list(map(tuple,db.execute('SELECT * FROM messages'))),before)
        result=self.t('works/'+w['id']+'/chat/'+sid,'PATCH',dict(ids=[m['id']]))['messages'][0]
        self.assertTrue(result['read']);self.assertIsNone(result['readAt'])
