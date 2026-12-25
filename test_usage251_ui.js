const assert=require("node:assert/strict");
const {test}=require("node:test");
const L=require("./ui_lab");
const config=[{name:"teacher/local bundle",bundle:"app"},{name:"remote pupil bundle",bundle:"pupil"}];
function runHook(conf, hostname) {
 let timers=[], id=0, requests=[], fail=false;
 let remote={work:{status:"active",questions:[{type:"choice"}]},student:{id:"one",answers:[""],revisionNumber:0,submittedAt:null}};
 const initial=L.json(remote);
 const compiled=L.load(conf.bundle),claim=L.find(compiled,"pulse-celebrated-");
 const kinds=compiled.code.slice(claim.start,claim.end).match(/([\w$]+)\.kindOf\b/)[1];
 const h=L.component(conf.bundle,"Участник сменился. Снова войдите в работу.",{
   api:/await ([\w$]+)\([\w$]+,"PATCH"/,
   apiStub:async(endpoint,method,body)=>{
     requests.push(L.json(body));
     if(fail) throw Error("offline");
     if(body.answers){remote.student.answers=L.json(body.answers);remote.student.revisionNumber++;
       if(body.submit)remote.student.submittedAt="submitted";}
     return L.json(remote);
   },
   globals:{[kinds]:require("./frontend/kinds"),location:{hostname},sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},
     window:{addEventListener(){},removeEventListener(){},scrollTo(){}},
     document:{hidden:false,addEventListener(){},removeEventListener(){}},
     setInterval(){return 1},clearInterval(){},
     setTimeout(fn,delay){const item={fn,delay,id:++id};timers.push(item);return item.id;},
     clearTimeout(value){timers=timers.filter(x=>x.id!==value)}}
 });
 const controls=h.render("join/test",initial,()=>{});
 const nextDelay=()=>{assert.equal(timers.length,1);return timers[0].delay};
 const tick=async()=>{assert.equal(timers.length,1); await timers.shift().fn()};
 return {controls,nextDelay,tick,requests,remote,fail:()=>{fail=true},done:()=>h.unmount()};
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
  const {code}=L.load(conf.bundle);
  assert.ok(code.includes("stu-review-sync"));
  assert.ok(code.includes("Обновить результаты"));
 });
}
test("teacher usage counter renders totals, clamps progress, warns and keeps dashboard link",()=>{
 const h=L.component("app",'"aria-label":"Расход ngrok"');
 const meter=(u)=>h.render(u);
 const tree=meter({month:"2026-12",requests:24000,requestLimit:20000,bodyBytes:500000000,byteLimit:1000000000,incomplete:true});
 function collect(node,arr=[]){if(node&&typeof node==="object"){arr.push(node);for(const c of node.children||[])collect(c,arr)}return arr}
 const nodes=collect(tree);
 assert.ok(nodes.some(n=>n.props.style?.width==="100%"&&n.props.className==="usage-warn"));
 assert.ok(nodes.some(n=>n.props.style?.width==="50%"));
 assert.ok(nodes.some(n=>n.props.href==="https://dashboard.ngrok.com/"));
 assert.match(JSON.stringify(tree),/Некоторые данные счётчика могли не сохраниться/);
 assert.match(JSON.stringify(meter({requests:null,bodyBytes:null})),/временно недоступен/);
});
