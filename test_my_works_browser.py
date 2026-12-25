"""Dashboard checks against an isolated demo DB and the built React interface.

python -m unittest test_my_works_browser
PULSE_WORKS_SWEEP=1 checks every integer width 320..1920 in both layouts.
PULSE_WORKS_SCREENSHOTS=/absolute/folder saves grid/list screenshots.
Playwright and Chromium are optional development tools, never runtime dependencies.
"""
import base64,datetime as dt,os,shutil,unittest
from pathlib import Path
import server,work_trash
import test_cabinet as fixtures
try:
    from playwright.sync_api import sync_playwright,expect
except ImportError:
    sync_playwright=None
WIDTHS=[320,375,575,576,700,701,740,741,980,981,1024,1100,1101,1280,1440,1920]
GEOMETRY="""() => {
 const issues=[],root=document.querySelector('main');
 if(document.documentElement.scrollWidth>document.documentElement.clientWidth+1)issues.push('page overflow');
 const containers=[document.querySelector('.home-kind-tabs'),document.querySelector('.work-status-filters'),...document.querySelectorAll('.cards')];
 for(const container of containers){
  if(!container)continue;
  const nodes=[...container.children].filter(n=>n.getBoundingClientRect().width);
  for(let i=0;i<nodes.length;i++){
   const a=nodes[i].getBoundingClientRect();
   if(a.x<-.5||a.right>document.documentElement.clientWidth+.5)issues.push('outside viewport: '+nodes[i].textContent.trim().slice(0,35));
   for(let j=i+1;j<nodes.length;j++){
    const b=nodes[j].getBoundingClientRect();
    if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>.5&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>.5)issues.push('overlapping items');
   }
  }
 }
 return issues;
}"""
@unittest.skipUnless(sync_playwright and shutil.which('chromium'),'Requires Playwright and Chromium development tools')
class MyWorksBrowser(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    def make(self,title,kind,status,date,audio=False,script=False,group='A2',subject='Английский язык'):
        spec=dict(title=title,status=status,subject=subject,group=group,questions=[dict(type='choice',prompt='Choose',options=['yes','no'],answer='yes')])
        if kind:spec['kind']=kind
        if script:spec['audioScripts']=[dict(number=2,text='Ann: Hello.\nBob: Hi.')]
        w=self.t('works','POST',spec)
        if audio:self.t('audio/'+w['id'],'POST',dict(number=1,data=base64.b64encode(b'ID3'+b'fixture'*50).decode()))
        with server.database(True) as db:db.execute('UPDATE works SET updated=? WHERE id=?',(date,w['id']))
        return w
    def test_filters_groups_storage_and_responsive_grid_and_list(self):
        # The fixture's seed works stay in the trash; they must not affect any counter.
        with server.database(True) as db:
            for wid, in db.execute('SELECT id FROM works').fetchall():work_trash.move(db,server.work_by_id(db,wid),server.now())
        names=['Идёт: времена','Идёт: домашнее повторение','Новые диалоги для урока','Черновик: окончания','Неделя: аудирование','Повторяем сложные слова','Слова и выражения']
        works=[self.make(names[0],'test','active','2026-12-19T09:00:00Z',audio=True),self.make(names[1],'homework','active','2026-12-24T10:00:00Z'),self.make(names[2],'class','closed','2026-12-24T09:00:00Z',script=True,group='B1'),self.make(names[3],'test','draft','2026-12-23T22:00:00Z'),self.make(names[4],'homework','closed','2026-12-21T09:00:00Z',audio=True),self.make(names[5],'training','closed','2026-12-19T12:00:00Z',script=True,subject='Другой предмет'),self.make(names[6],None,'closed','2026-12-18T09:00:00Z')]
        expected=[[names[1],names[0]],[names[2],names[3]],[names[4]],[names[5],names[6]]]
        with server.database() as db:before={t:list(map(tuple,db.execute('SELECT * FROM '+t))) for t in ('works','students')}
        output=Path(os.environ['PULSE_WORKS_SCREENSHOTS']) if os.environ.get('PULSE_WORKS_SCREENSHOTS') else None
        if output:output.mkdir(parents=True,exist_ok=True)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=shutil.which('chromium'),headless=True,args=['--no-sandbox'])
            context=browser.new_context(base_url=f'http://127.0.0.1:{self.teacher.server_port}',viewport=dict(width=1280,height=1000),timezone_id='Europe/Moscow',reduced_motion='reduce')
            self.assertTrue(context.request.post('/api/teacher/login',data=dict(password=(self.path/'teacher.txt').read_text().strip())).ok)
            page=context.new_page();page.clock.set_fixed_time(dt.datetime(2026,12,24,12,tzinfo=dt.timezone.utc));errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto('/');page.locator('.work-group').last.wait_for();page.evaluate('document.fonts.ready')
            types=page.get_by_role('group',name='Тип работы',exact=True);status=page.get_by_role('group',name='Статус работы',exact=True)
            def button(container,name):return container.get_by_role('button',name=name+' ',exact=False)
            def type_(name):button(types,name).click()
            def status_(name):button(status,name).click()
            def titles():return page.locator('.work-card .work-link').all_text_contents()
            def all_():type_('Все');status_('Все')
            def check_groups():
                self.assertEqual(page.locator('.work-group').evaluate_all('(gs)=>gs.map(g=>[...g.querySelectorAll(".work-link")].map(a=>a.textContent))'),expected)
            check_groups();expect(button(types,'Все')).to_have_text('Все 7');expect(button(types,'Аудирование')).to_have_text('Аудирование 4')
            self.assertEqual(page.locator('.work-audio').count(),2)
            widths=list(range(320,1921)) if os.environ.get('PULSE_WORKS_SWEEP')=='1' else WIDTHS
            for label,layout in [('Плитка','grid'),('Список','list')]:
                page.get_by_role('button',name=label,exact=True).click();check_groups()
                for width in widths:
                    with self.subTest(layout=layout,width=width):
                        page.set_viewport_size(dict(width=width,height=1000));self.assertEqual(page.evaluate(GEOMETRY),[])
                        if output and width in (320,1280,1920):page.screenshot(path=str(output/f'works-{layout}-{width}.png'),full_page=True,animations='disabled')
            type_('Аудирование');self.assertEqual(set(titles()),{names[i] for i in (0,2,4,5)})
            expect(button(types,'Аудирование')).to_have_attribute('aria-pressed','true')
            status_('Завершённые');self.assertEqual(set(titles()),{names[i] for i in (2,4,5)})
            page.reload();page.locator('.work-group').last.wait_for();expect(button(types,'Аудирование')).to_have_attribute('aria-pressed','true');expect(button(status,'Завершённые')).to_have_attribute('aria-pressed','true')
            self.assertEqual(set(titles()),{names[i] for i in (2,4,5)})
            status_('Все');page.get_by_role('searchbox',name='Поиск работ',exact=True).fill('Неделя')
            self.assertEqual(titles(),[names[4]]);expect(button(types,'Аудирование')).to_have_text('Аудирование 1')
            page.get_by_role('searchbox',name='Поиск работ',exact=True).fill('нет совпадений')
            expect(button(types,'Аудирование')).to_have_text('Аудирование 0');self.assertEqual(types.get_by_role('button').count(),2)
            page.get_by_role('button',name='Сбросить фильтры',exact=True).click();check_groups()
            # The same group and subject popup still combines with type/status filters.
            page.get_by_role('button',name='Фильтры',exact=True).click()
            page.locator('.filters .dropdown').get_by_role('button',name='B1',exact=True).click();self.assertEqual(titles(),[names[2]])
            page.get_by_role('button',name='Фильтры',exact=True).click();page.locator('.filters .dropdown').get_by_role('button',name='Все классы',exact=True).click()
            page.get_by_role('button',name='Фильтры',exact=True).click();page.locator('.filters .dropdown').get_by_role('button',name='Другой предмет',exact=True).click();self.assertEqual(titles(),[names[5]])
            page.get_by_role('button',name='Фильтры',exact=True).click();page.locator('.filters .dropdown').get_by_role('button',name='Все предметы',exact=True).click();check_groups()
            with server.database() as db:
                for t,rows in before.items():self.assertEqual(list(map(tuple,db.execute('SELECT * FROM '+t))),rows,t)
            # The sole training work disappears into the trash while its category was saved.
            type_('Тренировки');self.assertEqual(titles(),[names[5]])
            self.t('works/'+works[5]['id'],'DELETE');page.reload();page.locator('.work-group').last.wait_for()
            expect(button(types,'Все')).to_have_attribute('aria-pressed','true');expect(button(types,'Все')).to_have_text('Все 6')
            self.assertEqual(button(types,'Тренировки').count(),0);expect(button(types,'Аудирование')).to_have_text('Аудирование 3')
            self.assertEqual(errors,[]);browser.close()
