"use strict";
// DOM interaction contract test without a browser binary; not a visual rendering test.
const assert=require("node:assert/strict"), {test}=require("node:test");
const fs=require("node:fs"), vm=require("node:vm"), A=require("./public/analytics-core.js");
class Element {
  constructor(tag="div") {this.tagName=tag;this.children=[];this.events={};this.dataset={};this.style={};this.attributes={};this.value="";this.checked=false;this.hidden=false;this.disabled=false;this._text="";}
  append(...nodes){ for(const n of nodes) if(n.tagName==="fragment") this.append(...n.children); else this.children.push(n); }
  replaceChildren(...nodes){this.children=[];this._text="";this.append(...nodes);}
  set textContent(s){this._text=String(s);this.children=[];}
  get textContent(){return this._text+this.children.map(x=>x.textContent).join("");}
  addEventListener(n,f){this.events[n]=f;}
  setAttribute(k,v){this.attributes[k]=v;}
  click(){return this.events.click?.();}
  focus(){} scrollIntoView(){} remove(){}
}
const setup=()=>{
  const html=fs.readFileSync("public/analytics.html","utf8"),ids=new Map();
  for(const m of html.matchAll(/\bid="([^"]+)"/g)) ids.set(m[1],new Element());
  ids.get("scope").value="submitted";ids.get("sort").value="weak";ids.get("errors-only").checked=true;
  let work={id:"abc",title:"My test",questions:[{topic:"A",type:"choice",points:1,answer:"a",prompt:"Q1"},{topic:"A",type:"choice",points:1,answer:"a",prompt:"Q2"},{topic:"A",type:"choice",points:1,answer:"a",prompt:"Q3"}],students:[{id:"s1",name:"Student One",submittedAt:"yes",answers:["a","b","b"],grades:[1,0,0.02]},{id:"s2",name:"Student Two",submittedAt:null,answers:["a","",""],grades:[1,null,null]}],status:"active"};
  let status=200, captured=null;
  const document={getElementById:id=>ids.get(id),createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element("fragment"),addEventListener(){},body:new Element("body")};
  const window={PulseAnalytics:A,addEventListener(){}};
  const ctx={window,document,location:{search:"?work=abc"},URLSearchParams,AbortSignal,Blob,
    URL:{createObjectURL:blob=>{captured=blob;return "blob:test"},revokeObjectURL(){}},
    fetch:async()=>({ok:status===200,status,json:async()=>status===200?work:{error:"Denied"}}),
    setTimeout(){return 1;},clearTimeout(){}};
  vm.runInNewContext(fs.readFileSync("public/analytics.js","utf8"),ctx);
  return {get:id=>ids.get(id),work,setStatus:v=>status=v,csv:()=>captured};
};
const flush=()=>new Promise(r=>setImmediate(r));
test("render, choose unfinished, drill down, filter, export and clear on authorization error",async()=>{
  const {get,work,setStatus,csv}=setup(); await flush();
  assert.equal(get("dashboard").hidden,false);
  assert.match(get("kpis").textContent,/34%/);
  assert.equal(get("topic-rows").children.length,1);
  assert.match(get("heat").textContent,/Student One/);assert.doesNotMatch(get("heat").textContent,/Student Two/);
  get("scope").value="all";get("scope").events.change();
  assert.match(get("heat").textContent,/Student Two/);
  assert.match(get("kpis").textContent,/50,5%/);
  // Select student using the second heat-map cell.
  get("heat").children[1].children[0].children[2].children[0].click();
  assert.equal(get("student").value,"s2");assert.equal(get("details").hidden,false);
  assert.match(get("detail-context").textContent,/Student Two/);
  assert.equal(get("detail-list").children.length,2);
  get("errors-only").checked=false;get("errors-only").events.change();
  assert.equal(get("detail-list").children.length,3);
  get("export").click();assert.match(await csv().text(),/Student Two/);assert.doesNotMatch(await csv().text(),/Student One/);
  work.students[1].grades[0]=0.02;
  await get("refresh").click();await flush();
  assert.match(get("kpis").textContent,/2%/);
  setStatus(401);await get("refresh").click();await flush();
  assert.equal(get("dashboard").hidden,true);assert.equal(get("topic-rows").children.length,0);assert.equal(get("export").disabled,true);
});
test("remediation preview, settings invalidation and editor navigation",async()=>{
  // The DOM mock exercises actual analytics.js event handlers, including fetch bodies.
  const html=fs.readFileSync("public/analytics.html","utf8"),ids=new Map();
  for(const m of html.matchAll(/\bid="([^"]+)"/g)) ids.set(m[1],new Element());
  const get=id=>ids.get(id);
  get("scope").value="submitted";get("sort").value="weak";get("rem-count").value="10";
  get("rem-topics").value="3";get("rem-mode").value="mixed";get("errors-only").checked=true;
  const q={topic:"A",type:"choice",points:1,answer:"a",options:["a","b"],prompt:"Q1"};
  const work={id:"abc",title:"Source",subject:"English",group:"A2",status:"active",questions:[q],
    students:[{id:"s1",name:"Student One",submittedAt:"yes",answers:["b"],grades:[0]}]};
  const plan={count:1,requested:10,new:0,repeat:1,topics:[{name:"A",checked:1,total:1,percent:0,errors:1,new:0,repeat:1}],
    items:[{question:q,origin:"repeat",workTitle:"Source",number:1}],ignoredUngraded:0,ignoredUntagged:0,otherErrorTopics:0,bankEligible:true,nonce:"nonce",token:"token"};
  let posts=[],destination="",status=200,failCreate=false;
  const document={getElementById:get,createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element("fragment"),addEventListener(){},body:new Element("body")};
  const window={PulseAnalytics:A,addEventListener(){}};
  const ctx={window,document,location:{search:"?work=abc",assign:s=>destination=s},URLSearchParams,AbortSignal,Blob,URL,
    fetch:async(path,opts)=>{
      if(opts.method==="POST"){
        posts.push([path,JSON.parse(opts.body)]);
        const preview=path.endsWith("-preview"), e=!preview&&failCreate;
        return {ok:!e,status:e?409:200,json:async()=>preview?plan:e?{error:"Оценки изменились"}:{id:"a".repeat(24)}};
      }
      return {ok:status===200,status,json:async()=>status===200?work:{error:"Denied"}};
    },setTimeout(){return 1;},clearTimeout(){}};
  vm.runInNewContext(fs.readFileSync("public/analytics.js","utf8"),ctx);await flush();
  assert.equal(get("rem-controls").hidden,true);
  get("student").value="s1";get("student").events.change();
  assert.equal(get("rem-controls").hidden,false);
  await get("rem-prepare").click();
  assert.equal(get("rem-preview").hidden,false);
  assert.match(get("rem-note").textContent,/меньше заданий/);
  assert.match(get("rem-questions").textContent,/Повтор ошибки/);
  assert.equal(posts[0][1].studentId,"s1");
  get("rem-count").value="5";get("rem-count").events.change();
  assert.equal(get("rem-preview").hidden,true);assert.equal(get("rem-create").disabled,true);
  await get("rem-prepare").click();assert.equal(posts[1][1].count,5);
  failCreate=true;await get("rem-create").click();
  assert.equal(get("rem-preview").hidden,true);assert.match(get("rem-message").textContent,/Оценки изменились/);
  failCreate=false;await get("rem-prepare").click();await get("rem-create").click();
  assert.equal(destination,"/edit/"+"a".repeat(24));
  assert.equal(posts.at(-1)[1].token,"token");
  status=401;await get("refresh").click();
  assert.equal(get("rem-preview").hidden,true);assert.equal(get("rem-create").disabled,true);
  assert.equal(get("rem-questions").children.length,0);
});
