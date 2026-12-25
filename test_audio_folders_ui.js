const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const L=require('./ui_lab');
const browserGlobals={window:{addEventListener(){},removeEventListener(){}},document:{addEventListener(){},removeEventListener(){},querySelectorAll(){return []}},confirm:()=>true};
const work=()=>({id:'w',title:'Listening',audioScripts:[{number:1,text:'Alex: Hello.\nMia: Hi!',vocabulary:[]}],questions:[]});
const button=(tree,text)=>L.all(tree,n=>n.type==='button'&&L.text(n)===text)[0];
const classNode=(tree,cls)=>L.all(tree,n=>n.props.className===cls)[0];

test('folder helpers only inspect data and pause every other player across folders',async()=>{
 const source=fs.readFileSync(__dirname+'/frontend/audio-folders.js','utf8');
 const {hasListeningMedia,recordingPreview,pauseOtherRecordings}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 const empty={title:'Homework',audioScripts:[]},before=JSON.stringify(empty);
 assert.equal(hasListeningMedia(empty),false);assert.equal(hasListeningMedia(empty,[2]),true);assert.equal(hasListeningMedia(work()),true);
 const text='  Alex: Hello.\r\n  Mia: Hi!  ';
 assert.equal(recordingPreview(text),'Alex: Hello. Mia: Hi!');assert.equal(text,'  Alex: Hello.\r\n  Mia: Hi!  ');assert.equal(JSON.stringify(empty),before);
 const players=Array.from({length:4},()=>({pauses:0,pause(){this.pauses++}}));
 pauseOtherRecordings({querySelectorAll:()=>players},players[2]);assert.deepEqual(players.map(a=>a.pauses),[1,1,0,1]);
});

test('recording drafts survive folding and refreshing; save leaves recording expanded',async()=>{
 const w=work(),calls=[];
 const h=L.component('audio','audio-recording-heading',{globals:browserGlobals,api:/await ([\w$]+)\(`works\//,apiStub:async(path,method,body)=>{calls.push({path,method,body:L.json(body)});w.audioScripts[0].text=body.text;return {}}});
 const draw=()=>h.render({work:w,number:1,present:true,refresh:async()=>{},say:()=>{}});
 let tree=draw();assert.equal(classNode(tree,'audio-recording-body').props.hidden,true);
 classNode(tree,'audio-recording-toggle').props.onClick();tree=draw();button(tree,'Исправить').props.onClick();tree=draw();
 const text='Alex: Unsaved.\nMia: Keep this.';
 L.all(tree,n=>n.type==='textarea')[0].props.onChange({target:{value:text}});
 tree=draw();classNode(tree,'audio-recording-toggle').props.onClick();tree=draw();
 assert.equal(classNode(tree,'audio-recording-body').props.hidden,true);assert.equal(L.all(tree,n=>n.type==='textarea')[0].props.value,text);
 // Filtering or refreshing keeps this keyed component mounted, including its draft.
 tree=draw();classNode(tree,'audio-recording-toggle').props.onClick();tree=draw();
 assert.equal(L.all(tree,n=>n.type==='textarea')[0].props.value,text);
 await button(tree,'Сохранить скрипт').props.onClick();tree=draw();
 assert.equal(classNode(tree,'audio-recording-body').props.hidden,false);assert.equal(calls[0].body.text,text);
 assert.equal(L.all(tree,n=>n.type==='textarea').length,0);h.unmount();
});

test('work folder remains expanded after refreshed props and can be revealed from picker',()=>{
 const h=L.component('audio','audio-folder-header',{globals:browserGlobals});
 let w=work();const draw=(reveal=0)=>h.render({work:w,numbers:[1],refresh:async()=>{},say:()=>{},hidden:false,reveal});
 let tree=draw();assert.equal(classNode(tree,'audio-folder-body').props.hidden,true);
 classNode(tree,'audio-folder-toggle').props.onClick();tree=draw();assert.equal(classNode(tree,'audio-folder-body').props.hidden,false);
 w=JSON.parse(JSON.stringify(w));tree=draw();assert.equal(classNode(tree,'audio-folder-body').props.hidden,false);
 classNode(tree,'audio-folder-toggle').props.onClick();tree=draw();assert.equal(classNode(tree,'audio-folder-body').props.hidden,true);
 tree=draw(1);tree=draw(1);assert.equal(classNode(tree,'audio-folder-body').props.hidden,false);h.unmount();
});

test('page filters non-listening work without unmounting drafts, picker reveals any own work, global play pauses others',async()=>{
 const calls=[],listeners={},players=[{tagName:'AUDIO',pause(){this.paused=true}},{tagName:'AUDIO',pause(){this.paused=true}}];
 const data=[work(),{id:'audio',title:'Audio only',audioScripts:[]},{id:'empty',title:'Homework only',audioScripts:[]},{id:'demo',title:'Example',demo:true,audioScripts:[{number:1,text:'Hi'}]},{...work(),id:'trashed',trashedAt:'2020-01-01T00:00:00Z'}];
 const b=L.load('audio'),root=L.find(b,'audio-toolbar'),source=b.code.slice(root.start,root.end),apiName=source.match(/Promise\.all\(\[([\w$]+)\("works"\)/)[1];
 const h=L.component('audio','audio-toolbar',{globals:{requestAnimationFrame:fn=>fn(),document:{addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener(){},querySelectorAll:()=>players,getElementById:()=>null},[apiName]:async(path,method)=>{calls.push({path,method});return path==='works'?{works:data}:{works:{audio:[1]}}}}});
 const draw=()=>h.render();draw();await L.tick();let tree=draw();
 const rows=t=>L.all(t,n=>n.props.work?.id).map(n=>({id:n.props.work.id,hidden:n.props.hidden,reveal:n.props.reveal}));
 assert.deepEqual(rows(tree).filter(r=>!r.hidden).map(r=>r.id),['w','audio']);
 L.all(tree,n=>n.props['aria-label']==='Поиск по названию работы')[0].props.onChange({target:{value:'Listening'}});tree=draw();
 assert.equal(rows(tree).length,3);assert.deepEqual(rows(tree).filter(r=>!r.hidden).map(r=>r.id),['w']);
 button(tree,'Добавить аудио к другой работе').props.onClick();tree=draw();
 L.all(tree,n=>n.props['aria-label']==='Выбрать работу')[0].props.onChange({target:{value:'empty'}});tree=draw();button(tree,'Открыть папку').props.onClick();tree=draw();
 assert.equal(rows(tree).find(r=>r.id==='empty').hidden,false);assert.equal(rows(tree).find(r=>r.id==='empty').reveal,1);
 listeners.play({target:players[1]});assert.equal(players[0].paused,true);assert.notEqual(players[1].paused,true);
 assert.ok(calls.every(c=>!c.method||c.method==='GET'));h.unmount();
});
