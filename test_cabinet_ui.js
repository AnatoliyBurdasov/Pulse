"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm");
class Element{
 constructor(tag="div"){this.tagName=tag;this.children=[];this.events={};this.attributes={};this.style={};this.value="";this.hidden=false;this.disabled=false;this._text=""}
 append(...ns){this.children.push(...ns);if(this.tagName==="select"&&!this.children.some(o=>o.value===this.value))this.value=this.children[0]?.value||""}
 replaceChildren(...ns){this.children=[];this._text="";this.append(...ns)}
 set textContent(s){this._text=String(s);this.children=[]}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join("")}
 addEventListener(n,f){this.events[n]=f} setAttribute(k,v){this.attributes[k]=v} click(){return this.events.click?.()} focus(){} select(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
function fixture(file){
 const ids=new Map();for(const m of fs.readFileSync("public/"+file+".html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
 const get=id=>ids.get(id);for(const id of ["subject","profile"])if(get(id))get(id).tagName="select";
 return {get,document:{getElementById:get,createElement:t=>new Element(t)}};
}
const response=(v,code=200)=>({ok:code===200,status:code,json:async()=>v});
test("pupil cabinet signs in, renders tasks/history/progress, opens a work and clears on exit",async()=>{
 const {get,document}=fixture("cabinet");let logged=false,opened="",windows={},calls=[];
 const data={profile:{name:"Alex",group:"Adults"},works:[
   {id:"a",title:"New lesson",subject:"English",questionCount:3,status:"new",canOpen:true,score:null},
   {id:"b",title:"Past lesson",subject:"English",questionCount:1,status:"submitted",submittedAt:"2026-12-20",canOpen:true,resultsVisible:true,feedback:"Well done",score:{percent:100,earned:1,possible:1,checked:1,total:1}}
 ],trend:[{title:"Past lesson",subject:"English",date:"2026-12-20",percent:100}],topics:[{topic:"A/An",subject:"English",checked:1,percent:100}]};
 const ctx={document,window:{addEventListener:(k,f)=>windows[k]=f},location:{assign:u=>opened=u},fetch:async(path,opts)=>{
   calls.push([path,opts]);if(path.endsWith("/login")){assert.equal(JSON.parse(opts.body).profileCode,"P-123");logged=true;return response(data)}
   if(path.endsWith("/logout")){logged=false;return response({ok:true})}
   if(!logged)return response({error:"Unauthorized"},401);
   if(path.endsWith("/open")){assert.equal(JSON.parse(opts.body).workId,"a");return response({url:"/join/abcdefghijklmn?cabinet=1"})}
   return response(data)
 }};
 vm.runInNewContext(fs.readFileSync("public/cabinet.js","utf8"),ctx);await flush();
 assert.equal(get("login").hidden,false);get("code").value="P-123";await get("login-form").events.submit({preventDefault(){}});
 assert.equal(get("name").textContent,"Alex");assert.equal(get("code").value,"");assert.equal(get("dashboard").hidden,false);
 assert.match(get("task-list").textContent,/New lesson/);assert.doesNotMatch(get("task-list").textContent,/Past lesson/);
 get("tab-history").click();assert.equal(get("history").hidden,false);assert.match(get("history-list").textContent,/Well done/);
 get("tab-progress").click();assert.match(get("topics").textContent,/A\/An/);assert.match(get("trend").textContent,/100%/);
 get("tab-tasks").click();await get("task-list").children[0].children[1].click();assert.equal(opened,"/join/abcdefghijklmn?cabinet=1");
 await get("logout").click();assert.equal(get("dashboard").hidden,true);assert.equal(get("name").textContent,"");assert.equal(get("history-list").children.length,0);
 get("code").value="P-123";await get("login-form").events.submit({preventDefault(){}});windows.pagehide();assert.equal(get("dashboard").hidden,true);
 windows.pageshow({persisted:true});await flush();assert.equal(get("dashboard").hidden,false);
});
test("teacher assignment controls select student, assign, remove, and copy verified cabinet URL",async()=>{
 const {get,document}=fixture("assignments");let assigned=false,copied="",denied=false;
 const p={id:"p",name:"Alex",group:"Adults",accessEnabled:true},work={id:"w",title:"Test draft",subject:"English",group:"Adults",status:"draft",questions:5,started:false};
 const ctx={document,location:{search:"?profile=p"},URLSearchParams,confirm:()=>true,navigator:{clipboard:{writeText:async s=>copied=s}},fetch:async(path,opts)=>{
   if(denied)return response({error:"Denied"},401);
   if(path==="/api/knowledge")return response({profiles:[p]});
   assert.equal(path,"/api/assignments/p");
   if(opts.method==="POST"||opts.method==="DELETE"){assert.equal(JSON.parse(opts.body).workId,"w");assigned=opts.method==="POST";return response({ok:true})}
   return response({profile:p,cabinetUrl:"https://example.ngrok-free.dev/cabinet",works:[{...work,assigned,private:assigned}]})
 }};
 vm.runInNewContext(fs.readFileSync("public/assignments.js","utf8"),ctx);await flush();await flush();
 assert.equal(get("profile").value,"p");assert.match(get("available").textContent,/Test draft/);
 await get("available").children[0].children[1].children[0].click();assert.match(get("assigned").textContent,/Test draft/);
 await get("copy").click();assert.equal(copied,"https://example.ngrok-free.dev/cabinet");
 await get("assigned").children[0].children[1].children[0].click();assert.match(get("available").textContent,/Test draft/);
 denied=true;await get("refresh").click();assert.equal(get("workspace").hidden,true);assert.equal(get("cabinet-url").value,"");
});
test("homework settings save per pupil and retain deadline / late policy",async()=>{
 const {get,document}=fixture("assignments");
 const p={id:"p",name:"Alex",group:"Adults",accessEnabled:true};
 let hw=null,sent;
 const ctx={document,location:{search:"?profile=p"},URLSearchParams,confirm:()=>true,navigator:{clipboard:{}},fetch:async(path,opts)=>{
  if(path==="/api/knowledge")return response({profiles:[p]});
  if(path==="/api/homework/p/w"){sent=JSON.parse(opts.body);assert.equal(opts.method,"PATCH");hw={...sent,completedAttempts:0};return response({homework:hw})}
  assert.equal(path,"/api/assignments/p");
  return response({profile:p,works:[{id:"w",title:"Test",assigned:true,private:true,status:"active",questions:3,started:false,homework:hw}]});
 }};
 vm.runInNewContext(fs.readFileSync("public/assignments.js","utf8"),ctx);await flush();await flush();
 const btn=get("assigned").children[0].children[1].children[1];assert.match(btn.textContent,/Настроить ДЗ/);btn.click();
 assert.equal(get("homework-form").hidden,false);get("hw-due").value="2026-12-31T18:30";get("hw-attempts").value="3";get("hw-late").checked=false;
 await get("homework-form").events.submit({preventDefault(){}});await flush();
 assert.equal(sent.maxAttempts,3);assert.equal(sent.allowLate,false);assert.equal(sent.dueAt,new Date("2026-12-31T18:30").toISOString());
 assert.match(get("assigned").textContent,/Домашнее задание/);
});
test("pupil sees overdue and history, retry uses exact attempt number",async()=>{
 const {get,document}=fixture("cabinet");let sent,opened;
 const ctx={document,window:{addEventListener(){}},confirm:()=>true,location:{assign:u=>opened=u},fetch:async(path,opts)=>{
  if(path.endsWith("/retry")){sent=JSON.parse(opts.body);return response({url:"/join/abcdefghijklmn?cabinet=1"})}
  return response({profile:{name:"Alex",group:"Adults"},trend:[],topics:[],works:[
   {id:"a",title:"Late test",subject:"English",questionCount:3,status:"new",canOpen:false,score:null,homework:{status:"overdue",dueAt:"2020-01-01",blocked:true,overdue:true,maxAttempts:1,completedAttempts:0,history:[]}},
   {id:"b",title:"Practice",subject:"English",questionCount:1,status:"submitted",canOpen:true,resultsVisible:true,homework:{status:"submitted",dueAt:null,maxAttempts:2,completedAttempts:1,attemptNumber:1,canRetry:true,history:[{number:1,score:{percent:0}}]}}
  ]});
 }};
 vm.runInNewContext(fs.readFileSync("public/cabinet.js","utf8"),ctx);await flush();
 assert.match(get("task-list").textContent,/Просрочено/);
 assert.match(get("task-list").textContent,/Приём ответов закрыт/);
 const card=get("task-list").children[1];assert.match(card.textContent,/Повторить/);
 await card.children[1].children[1].click();await flush();
 assert.equal(sent.workId,"b");assert.equal(sent.attemptNumber,1);assert.equal(opened,"/join/abcdefghijklmn?cabinet=1");
});
test("teacher homework journal filters overdue and loads archived answers on demand",async()=>{
 const {get,document}=fixture("homework");let details=0;
 const ctx={document,fetch:async(path)=>{
  if(path==="/api/homework/p/w"){details++;return response({questions:[{prompt:"Choose",type:"choice",points:1}],archives:[{number:1,state:{submittedAt:"2026-12-20",answers:["wrong"],grades:[0],feedback:""}}]})}
  const tuple=(name,id,status,history=[])=>({name,profileId:"p",workId:id,title:"Test "+id,group:"Adults",subject:"English",questionCount:1,answered:1,homework:{status,completedAttempts:history.length,maxAttempts:2,history}});
  return response({rows:[tuple("Alex","w","submitted",[{score:{percent:0,earned:0,possible:1,checked:1,total:1}},{score:{percent:100,earned:1,possible:1,checked:1,total:1}}]),tuple("Other","z","overdue")]})
 }};
 vm.runInNewContext(fs.readFileSync("public/homework.js","utf8"),ctx);await flush();
 assert.match(get("rows").textContent,/Просрочено/);get("status").value="submitted";get("status").events.change();
 assert.doesNotMatch(get("rows").textContent,/Other/);
 const row=get("rows").children[0];await row.children[3].children[1].click();
 assert.equal(details,1);assert.match(row.children[4].textContent,/wrong/);
});
test("avatar in private pupil cabinet clears on logout and failed auth",async()=>{
 const {get,document}=fixture("cabinet"),data={profile:{name:"Alex",group:"Adults",avatar:"data:image/png;base64,AAAA"},works:[],trend:[],topics:[]};
 let logged=true;
 const ctx={document,window:{addEventListener(){}},fetch:async(path)=>{
   if(path.endsWith("/logout")){logged=false;return response({ok:true})}
   return logged?response(data):response({error:"Denied"},401)
 }};
 vm.runInNewContext(fs.readFileSync("public/cabinet.js","utf8"),ctx);await flush();
 assert.equal(get("cabinet-avatar").children[0].src,data.profile.avatar);
 await get("logout").click();assert.equal(get("cabinet-avatar").children.length,0);
 await get("refresh").click();assert.equal(get("cabinet-avatar").children.length,0);
});
