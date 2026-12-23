// Inspect the shipped bundle's actual LessonBar component with lightweight React stubs.
const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const {test}=require("node:test");
const bundle=fs.readFileSync(__dirname+"/public/app.js","utf8");
const pupil=fs.readFileSync(__dirname+"/public/pupil.js","utf8");
const source=bundle.slice(bundle.indexOf("function Km({lesson,compact=false})"),bundle.indexOf("function MI("));
assert.ok(source.startsWith("function Km("));
function render(status,busy=false,compact=false,confirmation=true){
 let actions=[];
 const context={X:{default:{createElement:(type,props,...children)=>({type,props:props||{},children})}},
   Ka:"loader",gr:"globe",Dt:"refresh",$t:"stop",URL,confirm:()=>confirmation};
 vm.createContext(context);
 vm.runInContext(source+";globalThis.lessonBar=Km;",context);
 return {tree:context.lessonBar({lesson:{status,busy,update:x=>actions.push(x)},compact}),actions};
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
test("both bundles carry ngrok API header only for same-origin join requests",()=>{
 for(const output of [pupil,bundle]){
  assert.ok(output.includes("pulse251IdleDelay("));
  assert.ok(output.includes('e.startsWith("join/")&&/\\.ngrok-free\\.(?:dev|app)$/.test(location.hostname)?{"ngrok-skip-browser-warning":"1"}'));
 }
 assert.ok(bundle.includes("При первом входе возможна страница ngrok с кнопкой Visit Site"));
});
