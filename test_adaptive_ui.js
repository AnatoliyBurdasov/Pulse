"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm"),K=require("./public/knowledge-core.js");
class Element{
 constructor(tag="div"){this.tagName=tag;this.children=[];this.events={};this.value="";this.hidden=false;this.disabled=false;this.checked=false;this._text="";this.files=[]}
 append(...ns){this.children.push(...ns);if(this.tagName==="select"&&this.children.length&&!this.children.some(o=>o.value===this.value))this.value=this.children[0].value}
 replaceChildren(...ns){this.children=[];this._text="";if(this.tagName==="select")this.value="";this.append(...ns)}
 set textContent(s){this._text=String(s);this.children=[]}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join("")}
 get options(){return this.children}
 addEventListener(n,f){this.events[n]=f}
 click(){return this.events.click?.()}
 remove(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
test("pseudonym preview, privacy confirmation, template import, retry and auth cleanup",async()=>{
 const ids=new Map();
 for(const m of fs.readFileSync("public/adaptive.html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
 const get=id=>ids.get(id);
 for(const id of ["profile","subject","days","level","mode","difficulty","language"])get(id).tagName="select";
 Object.assign(get("days"),{value:"0"});get("count").value="2";get("level").value="A2";get("mode").value="homework";get("difficulty").value="mixed";get("language").value="Русский";
 const calls=[];let blob=null,status=200,created=false;
 const report={format:"pulse-error-report",version:1,reportId:"a".repeat(24),targetTopics:["T001"],summary:{gradedErrors:2,workCount:1,checked:3,assigned:4,includedErrorDetails:2,omittedErrorDetails:0},errorDetails:[{prompt:"Q"}]};
 const work={title:"Personal draft",status:"draft",questions:[{topic:"Some / Any",type:"choice",points:1,prompt:"New question",options:["some","any"],answer:"some",explanation:"Rule",review:{focus:"Goal"}}]};
 const data={profile:"Private Person",work,warnings:[]};
 const document={getElementById:get,createElement:tag=>new Element(tag),body:new Element()};
 const ctx={window:{PulseKnowledge:K},document,location:{search:"?profile=p&subject=english&days=30"},URLSearchParams,
  URL:{createObjectURL:b=>{blob=b;return "blob:test"},revokeObjectURL(){}},Blob,TextDecoder,setTimeout(){},
  fetch:async(path,opts)=>{const response=(v,code=200)=>({ok:code===200,status:code,json:async()=>v});
   if(status!==200)return response({error:"Denied"},status);
   if(path==="/api/knowledge")return response({profiles:[{id:"p",name:"Private Person",group:"Adults"},{id:"q",name:"Another",group:"Kids"}],attempts:[{id:"a",profileId:"p",submittedAt:"2026-12-18",subject:"English"}]});
   if(path.startsWith("/api/adaptive/profiles/"))return response({exports:created?[{id:report.reportId,workId:"new",status:"draft",created:"2026-12-19",settings:{count:2,level:"A2",mode:"homework"}}]:[]});
   const body=JSON.parse(opts.body);calls.push([path,body]);
   if(path.endsWith("/export"))return response({report,localProfile:"Private Person"});
   if(path.endsWith("/import-preview"))return response(data);
   if(path.endsWith("/import")){created=true;return response({...data,id:"new",existing:false})}
   return response({error:"Unknown"},404);
  }};
 vm.runInNewContext(fs.readFileSync("public/adaptive.js","utf8"),ctx);
 await flush();
 assert.equal(get("profile").value,"p");assert.equal(get("subject").value,"english");assert.equal(get("days").value,"30");
 await get("prepare").click();assert.equal(get("export-preview").hidden,false);assert.equal(calls[0][1].includeWritten,false);
 assert.equal(get("download").disabled,true);assert.doesNotMatch(get("export-text").value,/Private Person/);
 get("privacy-confirm").checked=true;get("privacy-confirm").events.change();get("download").click();
 assert.equal(JSON.parse(await blob.text()).reportId,report.reportId);
 get("export-text").value=get("export-text").value.replace('"T001"','"T002"');get("export-text").events.input();
 assert.equal(get("download").disabled,true);
 get("privacy-confirm").checked=true;get("privacy-confirm").events.change();get("download").click();
 assert.match(get("export-message").textContent,/Не изменяйте/);
 get("import-text").value="{}";get("import-text").events.input();
 await get("validate").click();assert.equal(get("import-preview").hidden,false);assert.match(get("import-questions").textContent,/New question/);
 await get("create").click();assert.equal(get("existing").href,"/edit/new");assert.equal(get("create").disabled,true);
 get("profile").value="q";await get("profile").events.change();assert.equal(get("export-preview").hidden,true);assert.equal(get("import-text").value,"");assert.equal(get("prepare").disabled,true);
 status=401;await get("reload").click();assert.equal(get("adaptive-main").hidden,true);assert.match(get("auth-message").textContent,/Войти в English with Antony/);
});
