const {test}=require('node:test'),assert=require('node:assert/strict'),L=require('./ui_lab');
function harness(){
 const b=L.load('app'),root=L.find(b,'trash-page'),source=b.code.slice(root.start,root.end);
 const names=source.match(/=([\w$]+)\(\(\)=>([\w$]+)\("trash"\)/);
 const data={works:[{id:'w',title:'Important test',questions:3,students:2,audioCount:1,scriptCount:1,deletedAt:'2020-01-01T00:00:00Z'}],media:[{id:'m',workId:'w',title:'Important test',kind:'script',number:1,created:'2020-01-01T00:00:00Z',workTrashed:true}],events:[]};
 const calls=[];let refreshed=0;
 const h=L.component('app','trash-page',{globals:{[names[1]]:()=>({data,refresh(){refreshed++}}),[names[2]]:async(...args)=>{calls.push(L.json(args));return {ok:true}},window:{dispatchEvent(){}},CustomEvent:class{}}});
 return {h,data,calls,draw:()=>h.render(),refreshed:()=>refreshed};
}
const buttons=(tree,text)=>L.all(tree,n=>n.type==='button'&&L.text(n)===text);
test('permanent deletion displays exact work counts and requires a separate checkbox confirmation',async()=>{
 const {h,calls,draw}=harness();let tree=draw();
 buttons(tree,'Удалить навсегда')[0].props.onClick();tree=draw();
 assert.match(L.text(tree),/Important test/);assert.match(L.text(tree),/3 вопроса/);assert.match(L.text(tree),/2 ученика/);
 assert.equal(buttons(tree,'Удалить навсегда').at(-1).props.disabled,true);assert.deepEqual(calls,[]);
 L.all(tree,n=>n.type==='input'&&n.props.type==='checkbox')[0].props.onChange({target:{checked:true}});tree=draw();
 assert.equal(buttons(tree,'Удалить навсегда').at(-1).props.disabled,false);
 await buttons(tree,'Удалить навсегда').at(-1).props.onClick();
 assert.deepEqual(calls[0],['trash/w/purge','POST',{title:'Important test',questions:3,students:2,confirm:true}]);h.unmount();
});
test('restore is separate from purge and a material in a trashed work cannot be restored first',async()=>{
 const {h,data,calls,draw,refreshed}=harness();let tree=draw();
 assert.equal(buttons(tree,'Восстановить материал')[0].props.disabled,true);
 await buttons(tree,'Восстановить')[0].props.onClick();assert.deepEqual(calls[0],['trash/w/restore','POST',{}]);assert.equal(refreshed(),1);
 data.media[0].workTrashed=false;tree=draw();assert.equal(buttons(tree,'Восстановить материал')[0].props.disabled,false);
 await buttons(tree,'Восстановить материал')[0].props.onClick();assert.deepEqual(calls[1],['trash/media/m/restore','POST',{}]);h.unmount();
});
