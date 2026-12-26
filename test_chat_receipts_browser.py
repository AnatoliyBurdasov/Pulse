import datetime as dt,os,shutil,unittest,time
from pathlib import Path
import test_chat_receipts as fixtures
try:
 from playwright.sync_api import sync_playwright,expect
except ImportError:sync_playwright=None
@unittest.skipUnless(sync_playwright and shutil.which('chromium'),'Requires Playwright and Chromium')
class ChatReceiptBrowser(unittest.TestCase):
 setUp=fixtures.ReceiptTests.setUp
 fixture_setup=fixtures.ReceiptTests.fixture_setup
 req=fixtures.ReceiptTests.req
 t=fixtures.ReceiptTests.t
 c=fixtures.ReceiptTests.c
 remote=fixtures.ReceiptTests.remote
 work=fixtures.ReceiptTests.work
 join_pupil=fixtures.ReceiptTests.join_pupil
 def test_visibility_emoji_receipts_and_mobile(self):
  w=self.work();self.t('works/'+w['id'],'PATCH',dict(control=dict(mode='exam',tabs=True,copy=True,paste=True,full=False)))
  sid,ck=self.join_pupil(w,'Browser pupil');url='join/'+w['code'];talk='works/'+w['id']+'/chat/'+sid
  first=self.t(talk,'POST',dict(text='Hello'))['messages'][0]
  with sync_playwright() as p:
   b=p.chromium.launch(executable_path=shutil.which('chromium'),headless=True,args=['--no-sandbox'])
   base=f'http://127.0.0.1:{self.teacher.server_port}'
   teacher=b.new_context(base_url=base,viewport=dict(width=1280,height=900));pupil=b.new_context(base_url=base,viewport=dict(width=390,height=844))
   for context in (teacher,pupil):context.add_init_script('window.chatFocused=false;document.hasFocus=()=>window.chatFocused;')
   self.assertTrue(teacher.request.post('/api/teacher/login',data=dict(password=(self.path/'teacher.txt').read_text().strip())).ok)
   self.assertTrue(pupil.request.post('/api/'+url+'/login',data=dict(name='Browser pupil',pin='1234')).ok)
   tp=teacher.new_page();sp=pupil.new_page();errors=[]
   for page in (tp,sp):page.on('pageerror',lambda e:errors.append(str(e)))
   tp.goto('/work/'+w['id']+'?talk='+sid);tp.locator('.chat').wait_for()
   sp.goto('/join/'+w['code']);sp.locator('.pc-dialog button').click()
   sp.locator('.chat-button').click();sp.wait_for_timeout(1000)
   def messages():return self.c(url+'/chat',cookie=ck)[0]['messages']
   self.assertNotIn('readAt',messages()[0])
   sp.evaluate('window.chatFocused=true;window.dispatchEvent(new Event("focus"))')
   expect(tp.locator('.chat-receipt')).to_contain_text('Прочитано,',timeout=12000)
   when=messages()[0]['readAt'];self.assertTrue(when)
   field=sp.get_by_role('textbox',name='Сообщение',exact=True);field.fill('abcd');field.evaluate('(el)=>el.setSelectionRange(2,2)')
   sp.get_by_role('button',name='Выбрать эмодзи').click();sp.get_by_role('button',name='🙂',exact=True).click()
   expect(field).to_have_value('ab🙂cd');sp.wait_for_function('document.querySelector("textarea[aria-label=Сообщение]").selectionStart===4')
   sp.get_by_role('button',name='Отправить',exact=True).click();expect(field).to_have_value('')
   expect(tp.locator('.chat-theirs')).to_contain_text('ab🙂cd',timeout=12000)
   self.assertNotIn('readAt',messages()[-1])
   tp.evaluate('window.chatFocused=true;window.dispatchEvent(new Event("focus"))')
   expect(sp.locator('.chat-receipt')).to_contain_text('Прочитано,',timeout=14000)
   self.assertEqual(messages()[0]['readAt'],when)
   for i in range(12):self.t(talk,'POST',dict(text=f'Long message {i}: '+('some words '*32)))
   expect(sp.locator('.chat-list li')).to_have_count(14,timeout=15000)
   sp.wait_for_timeout(1000)
   # Auto-scroll shows the bottom; earlier clipped messages have not been acknowledged.
   self.assertNotIn('readAt',messages()[2])
   sp.locator('.chat-list').evaluate('(el)=>{el.scrollTop=0;el.dispatchEvent(new Event("scroll"))}')
   sp.wait_for_timeout(1100)
   deadline=time.monotonic()+10
   while time.monotonic()<deadline and not messages()[2].get('readAt'):time.sleep(.15)
   self.assertTrue(messages()[2].get('readAt'))
   sp.get_by_role('button',name='Выбрать эмодзи').click()
   for width in (320,390,768,1024,1280,1440,1920):
    sp.set_viewport_size(dict(width=width,height=844))
    self.assertTrue(sp.evaluate('document.documentElement.scrollWidth<=innerWidth'))
    box=sp.locator('dialog[open]').bounding_box();self.assertGreaterEqual(box['x'],0);self.assertLessEqual(box['x']+box['width'],width+1)
   out=Path(os.environ.get('PULSE_CHAT_SHOTS','/workspace/.pulse-setup/chat-receipts'));out.mkdir(parents=True,exist_ok=True)
   sp.set_viewport_size(dict(width=390,height=844));sp.screenshot(path=str(out/'pupil-phone.png'))
   tp.screenshot(path=str(out/'teacher-desktop.png'))
   self.assertEqual(sp.get_by_role('button',name='Голосовое',exact=True).count(),1)
   state=self.t('works/'+w['id']).get('monitor',{}).get(sid,{})
   self.assertEqual(state.get('exits',0),0);self.assertFalse(state.get('paused',False))
   self.assertEqual(errors,[]);b.close()
