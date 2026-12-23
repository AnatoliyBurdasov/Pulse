// Inspect the shipped bundle's actual LessonBar component with lightweight React stubs.
const assert=require("node:assert/strict");
const {test}=require("node:test");
const L=require("./ui_lab");
function render(status,busy=false,compact=false,confirmation=true){
 let actions=[];
 const lesson=L.component("app","Удалённый доступ выключен",{globals:{URL,confirm:()=>confirmation}});
 return {tree:lesson.render({lesson:{status,busy,update:x=>actions.push(x)},compact}),actions};
}
function descend(node, type, out=[]){
 if(node&&typeof node==="object"){
  if(node.type===type)out.push(node);
  for(const child of node.children||[])descend(child,type,out);
 }
 return out;
}
function text(node){return node&&typeof node==="object"?(node.children||[]).map(text).join(" "):typeof node==="string"?node:"";}
test("off / error show both explicit start controls",()=>{
 for(const state of ["off","error"]){
  let {tree,actions}=render({state,provider:"cloudflare"});
  let buttons=descend(tree,"button");
  assert.equal(buttons.length,2);
  assert.match(text(buttons[0]),/ngrok/);
  buttons[0].props.onClick();
  buttons[1].props.onClick();
  assert.deepEqual(actions,["start-ngrok","start-cloudflare"]);
 }
});
test("running ngrok has one stop button; refuses destructive click on cancel",()=>{
 let {tree,actions}=render({state:"ready",provider:"ngrok",origin:"https://foo.ngrok-free.dev"},false,false,false);
 assert.match(text(tree),/Удалённый урок · ngrok/);
 const stop=descend(tree,"button");
 assert.equal(stop.length,1);
 stop[0].props.onClick();
 assert.equal(actions.length,0);
 const next=render({state:"ready",provider:"cloudflare",origin:"https://foo.trycloudflare.com"});
 descend(next.tree,"button")[0].props.onClick();
 assert.deepEqual(next.actions,["stop"]);
});
test("waiting or busy disables relevant controls; compact invitation can choose service",()=>{
 const idle=render({state:"off"},true,true);
 assert.ok(descend(idle.tree,"button").every(x=>x.props.disabled));
 const waiting=render({state:"starting",provider:"ngrok"},true);
 assert.match(text(waiting.tree),/Подключаем ngrok/);
 assert.equal(descend(waiting.tree,"button").length,1);
 assert.equal(descend(waiting.tree,"button")[0].props.disabled,true);
});
test("both bundles send the ngrok header only for same-origin join requests",async()=>{
 for(const bundle of ["pupil","app"]){
  for(const [host,path,expected] of [["x.ngrok-free.dev","join/abc","1"],["x.ngrok-free.dev","works",undefined],["x.trycloudflare.com","join/abc",undefined]]){
   const seen=[];
   const api=L.component(bundle,"AbortSignal.timeout",{globals:{location:{hostname:host},AbortSignal,
     window:{dispatchEvent(){}},Event:class{},
     fetch:async(url,o)=>{seen.push([url,o]);return {ok:true,status:200,json:async()=>({})}}}});
   await api.render(path);
   assert.equal(seen[0][0],"/api/"+path);
   assert.equal(seen[0][1].headers["ngrok-skip-browser-warning"],expected,bundle+" "+host+" "+path);
  }
 }
 assert.ok(L.load("app").code.includes("При первом входе возможна страница ngrok с кнопкой Visit Site"));
});
