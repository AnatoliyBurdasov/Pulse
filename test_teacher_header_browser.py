"""Real Chromium regression checks for the shared teacher header.

Run: python -m unittest test_teacher_header_browser
PULSE_HEADER_SWEEP=1 additionally checks every integer width from 320 to 1920.
PULSE_HEADER_SCREENSHOTS=/absolute/folder saves captures from the isolated demo DB.
Requires development tools Playwright and Chromium; production has no new dependency.
"""
import os,shutil,unittest
from pathlib import Path
import test_cabinet as fixtures
import server
try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sync_playwright=None

WIDTHS=[320,375,385,386,575,576,740,741,980,981,1024,1280,1320,1321,1440,1499,1500,1520,1521,1699,1700,1920]
GEOMETRY="""() => {
 const header=document.querySelector('.teacher-top-inner'), problems=[];
 const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
 const controls=[...header.querySelectorAll(':scope > .brand, :scope > nav > a, :scope > .account > a, :scope > .account > button, :scope > .account .profile')]
  .filter(e=>e.getBoundingClientRect().width&&e.getBoundingClientRect().height);
 const nodes=controls.map(e=>({label:e.textContent.trim()||e.getAttribute('aria-label'),r:rect(e)}));
 const h=rect(header);
 for(const link of header.querySelectorAll('nav>a')){
  if(!link.getClientRects().length||getComputedStyle(link).visibility!=='visible')problems.push('hidden section: '+link.textContent.trim());
 }
 for(const {label,r} of nodes){
  if(r.x < -.5 || r.right>document.documentElement.clientWidth+.5 || r.y<h.y-.5 || r.bottom>h.bottom+.5)problems.push('outside header: '+label);
 }
 for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
  const a=nodes[i],b=nodes[j];
  if(Math.min(a.r.right,b.r.right)-Math.max(a.r.x,b.r.x)>.5&&Math.min(a.r.bottom,b.r.bottom)-Math.max(a.r.y,b.r.y)>.5)
   problems.push('overlap: '+a.label+' / '+b.label);
 }
 if(header.scrollWidth>header.clientWidth+1)problems.push('horizontal header overflow');
 return {problems,links:[...header.querySelectorAll('nav a')].map(e=>e.getAttribute('href')),height:h.height};
}"""

@unittest.skipUnless(sync_playwright and shutil.which('chromium'),'Requires Playwright and Chromium development tools')
class TeacherHeaderBrowser(unittest.TestCase):
    setUp=fixtures.CabinetHTTP.setUp
    fixture_setup=fixtures.CabinetHTTP.fixture_setup
    req=fixtures.CabinetHTTP.req
    t=fixtures.CabinetHTTP.t
    def test_shared_header_has_no_overlaps_and_all_sections_remain_accessible(self):
        output=Path(os.environ['PULSE_HEADER_SCREENSHOTS']) if os.environ.get('PULSE_HEADER_SCREENSHOTS') else None
        if output:output.mkdir(parents=True,exist_ok=True)
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=shutil.which('chromium'),headless=True,args=['--no-sandbox'])
            context=browser.new_context(base_url=f'http://127.0.0.1:{self.teacher.server_port}',viewport=dict(width=1280,height=900),reduced_motion='reduce')
            self.assertTrue(context.request.post('/api/teacher/login',data={'password':(self.path/'teacher.txt').read_text().strip()}).ok)
            page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            expected=['/','/audio.html','/students','/reports','/ai','/bank.html','/knowledge.html','/adaptive.html','/desk.html','/smart.html','/trash']
            widths=list(range(320,1921)) if os.environ.get('PULSE_HEADER_SWEEP')=='1' else WIDTHS
            for route in ('/','/smart.html','/audio.html'):
                page.goto(route);page.locator('.teacher-top-inner nav>a').last.wait_for();page.evaluate('document.fonts.ready')
                for width in widths:
                    with self.subTest(route=route,width=width):
                        page.set_viewport_size(dict(width=width,height=900))
                        result=page.evaluate(GEOMETRY)
                        self.assertEqual(result['problems'],[])
                        self.assertEqual(result['links'],expected)
                        if output and route=='/' and width in (320,1024,1280,1440,1920):
                            page.screenshot(path=str(output/f'teacher-{width}.png'),animations='disabled')
                # Both help and profile stay usable after resizing.
                page.get_by_role('button',name='Помощь',exact=True).click()
                self.assertTrue(page.get_by_role('dialog').is_visible())
                page.get_by_role('dialog').get_by_role('button',name='Закрыть',exact=True).click()
                page.locator('.account .profile').click()
                self.assertTrue(page.get_by_role('button',name='Настройки',exact=True).is_visible())
                page.locator('.account .profile').click()
            # A long teacher name must stay bounded and must not push the menu out.
            with server.database(True) as db:server.set_setting(db,'name','Преподаватель с очень длинным именем и фамилией')
            page.reload();page.locator('.teacher-top-inner nav>a').last.wait_for();page.evaluate('document.fonts.ready')
            for width in WIDTHS:
                page.set_viewport_size(dict(width=width,height=900))
                self.assertEqual(page.evaluate(GEOMETRY)['problems'],[],f'long name at {width}')
            page.locator('.nav-more>summary').click();page.locator('nav a[href="/trash"]').click()
            page.wait_for_url('**/trash')
            self.assertEqual(page.locator('nav a[aria-current="page"]').get_attribute('href'),'/trash')
            self.assertEqual(errors,[])
            browser.close()
