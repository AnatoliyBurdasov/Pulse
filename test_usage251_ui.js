const fs=require("node:fs"), vm=require("node:vm"),assert=require("node:assert/strict");
const {test}=require("node:test");
const app=fs.readFileSync(__dirname+"/public/app.js","utf8");
const pupil=fs.readFileSync(__dirname+"/public/pupil.js","utf8");
const config=[
 {name:"teacher/local bundle",code:app,hook:"vA",next:"bA",react:"S",active:"Ou",changed:"Jo",init:"yA",cache:"yI",merge:"vI",api:"te"},
 {name:"remote pupil bundle",code:pupil,hook:"LI",next:"xI",react:"h",active:"ll",changed:"su",init:"UI",cache:"vh",merge:"Ah",api:"ru"}
];
function runHook(conf, hostname) {
 const {code,hook,next,react,active,changed,init,cache,merge,api}=conf;
 const start=code.indexOf("function "+hook+"("),end=code.indexOf("function "+next+"(",start);
 assert.ok(start>=0&&end>start);
 const src=code.slice(start,end);
 // Read actual init helper name for the independently minified bundle.
 const initializer=src.match(/useState\)\(\(\)=>([\w$]+)\(a\)\)/)[1];
 let timers=[], id=0, requests=[], cleanup, fail=false;
 let remote={work:{status:"active",questions:[{type:"choice"}]},student:{id:"one",answers:[""],revisionNumber:0,submittedAt:null}};
 const initial=JSON.parse(JSON.stringify(remote));
 const window={addEventListener(){},removeEventListener(){},scrollTo(){}};
 const document={hidden:false,addEventListener(){},removeEventListener(){}};
 const context={location:{hostname}, window,document,Date,
   setTimeout(fn,delay){const item={fn,delay,id:++id};timers.push(item);return item.id;},
   clearTimeout(value){timers=timers.filter(x=>x.id!==value)},
   [react]:{useState:fn=>[fn(),()=>{}],useRef:value=>({current:value}),useEffect:fn=>{cleanup=fn()}},
   [active]:s=>s.work.status==="active"&&!s.student.submittedAt,
   [changed]:s=>s.answers.some((a,i)=>a!==s.student.answers[i]),
   [initializer]:a=>({...a,answers:a.student.answers.slice(),conflicts:[],action:"",notice:"",error:""}),
   [cache]:()=>{},[merge]:(base,local,server,conflicts)=>({answers:local.slice(),conflicts:[]}),
   [api]:async(endpoint,method,body)=>{
     requests.push(JSON.parse(JSON.stringify(body)));
     if(fail) throw Error("offline");
     if(body.answers){remote.student.answers=body.answers.slice();remote.student.revisionNumber++;
       if(body.submit)remote.student.submittedAt="submitted";}
     return JSON.parse(JSON.stringify(remote));
   }
 };
 vm.createContext(context);vm.runInContext(src+";globalThis.hook="+hook,context);
 const controls=context.hook("join/test",initial,()=>{});
 const nextDelay=()=>{assert.equal(timers.length,1);return timers[0].delay};
 const tick=async()=>{assert.equal(timers.length,1); await timers.shift().fn()};
 return {controls,nextDelay,tick,requests,remote,fail:()=>{fail=true},done:()=>cleanup()};
}
for(const conf of config){
 test(conf.name+" active idle 60s, immediate save/submit, review 120s, manual refresh and reopening",async()=>{
  const h=runHook(conf,"test.ngrok-free.dev");
  assert.equal(h.nextDelay(),0); await h.tick();assert.equal(h.nextDelay(),60000);
  h.controls.change(0,"A");assert.equal(h.nextDelay(),0);await h.tick();
  assert.deepEqual(h.requests.at(-1).answers,["A"]);assert.equal(h.nextDelay(),60000);
  h.controls.request("submit");assert.equal(h.nextDelay(),0);await h.tick();
  assert.equal(h.requests.at(-1).submit,true);assert.equal(h.nextDelay(),120000);
  h.controls.retry();assert.equal(h.nextDelay(),0);await h.tick();assert.equal(h.nextDelay(),120000);
  h.remote.student.submittedAt=null;
  h.controls.retry();await h.tick();assert.equal(h.nextDelay(),60000);
  h.fail();await h.tick();assert.equal(h.nextDelay(),30000);
  h.done();
 });
 test(conf.name+" Cloudflare keeps original 5s cadence",async()=>{
  const h=runHook(conf,"test.trycloudflare.com");
  await h.tick();assert.equal(h.nextDelay(),5000);h.done();
 });
 test(conf.name+" contains review refresh control in shipped bundle",()=>{
  assert.ok(conf.code.includes("stu-review-sync"));
  assert.ok(conf.code.includes("Обновить результаты"));
 });
}
test("teacher usage counter renders totals, clamps progress, warns and keeps dashboard link",()=>{
 const start=app.indexOf("function pulse251Usage"), end=app.indexOf("function MI(",start);
 const context={X:{default:{createElement:(type,props,...children)=>({type,props:props||{},children})}}};
 vm.createContext(context);vm.runInContext(app.slice(start,end)+";globalThis.meter=pulse251Usage;",context);
 const tree=context.meter({month:"2026-12",requests:24000,requestLimit:20000,bodyBytes:500000000,byteLimit:1000000000,incomplete:true});
 function collect(node,arr=[]){if(node&&typeof node==="object"){arr.push(node);for(const c of node.children||[])collect(c,arr)}return arr}
 const nodes=collect(tree);
 assert.ok(nodes.some(n=>n.props.style?.width==="100%"&&n.props.className==="usage-warn"));
 assert.ok(nodes.some(n=>n.props.style?.width==="50%"));
 assert.ok(nodes.some(n=>n.props.href==="https://dashboard.ngrok.com/"));
 assert.match(JSON.stringify(tree),/Некоторые данные счётчика могли не сохраниться/);
 assert.match(JSON.stringify(context.meter({requests:null,bodyBytes:null})),/временно недоступен/);
});
