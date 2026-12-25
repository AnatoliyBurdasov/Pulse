"""Teacher-only audio metadata; listing never rewrites saved works or attempts."""
import base64,unittest
import server
import test_cabinet as fixtures
class MyWorksHTTP(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    c=fixtures.CabinetHTTP.c
    remote=fixtures.CabinetHTTP.remote
    def make(self,title='Audio work',**extra):
        return self.t('works','POST',dict(title=title,status='active',kind='test',questions=[dict(type='choice',prompt='Choose',options=['yes','no'],answer='yes')],**extra))
    def test_audio_presence_is_derived_for_teacher_not_persisted_or_exposed_to_students(self):
        w=self.make();scripts=self.make('Script only',audioScripts=[dict(number=2,text='Ann: Hello.\nBob: Hi.')])
        self.t('audio/'+w['id'],'POST',dict(number=1,data=base64.b64encode(b'ID3'+b'fixture'*100).decode()))
        with server.database() as db:
            before={t:list(map(tuple,db.execute('SELECT * FROM '+t))) for t in ('works','students')}
        listed={item['id']:item for item in self.t('works')['works']}
        self.assertTrue(listed[w['id']]['hasAudio'])
        self.assertNotIn('hasAudio',listed[scripts['id']])
        self.assertEqual(listed[scripts['id']]['audioScripts'],scripts['audioScripts'])
        self.assertEqual(listed[w['id']]['kind'],'test')
        with server.database() as db:
            for t,rows in before.items():self.assertEqual(list(map(tuple,db.execute('SELECT * FROM '+t))),rows,t)
        self.assertNotIn('hasAudio',self.t('works/'+w['id']))
        pupil,headers=self.c('join/'+w['code']+'/login','POST',dict(name='Metadata pupil',pin='1234'))
        cookie=headers['Set-Cookie'].split(';')[0]
        self.assertEqual(pupil['work']['audio'],[1]);self.assertNotIn('hasAudio',pupil['work'])
        self.c('works',cookie=cookie,wanted=401)
        self.t('audio/'+w['id']+'/1','DELETE')
        self.assertNotIn('hasAudio',next(v for v in self.t('works')['works'] if v['id']==w['id']))
