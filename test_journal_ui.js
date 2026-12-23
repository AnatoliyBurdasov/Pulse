"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm");
class Element{
 constructor(tag="div"){this.tagName=tag;this.children=[];this.events={};this.attributes={};this.value="";this.hidden=false;this.disabled=false;this.open=false;this._text=""}
 append(...ns){this.children.push(...ns);if(this.tagName==="select"&&!this.children.some(o=>o.value===this.value))this.value=this.children[0]?.value||""}
 replaceChildren(...ns){this.children=[];this._text="";this.append(...ns)}
 set textContent(s){this._text=String(s);this.children=[]}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join("")}
 addEventListener(n,f){this.events[n]=f} setAttribute(k,v){this.attributes[k]=v}
 click(){return this.events.click?.()} showModal(){this.open=true} close(){this.open=false}
}
const flush=()=>new Promise(r=>setImmediate(r));
test("journal group attendance, explicit marks, test clues, save, edit conflict and private clearing",async()=>{
 const ids=new Map();for(const m of fs.readFileSync("public/journal.html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
 const get=id=>ids.get(id);for(const id of ["filter-group","filter-profile","filter-period","filter-status","roster-group","roster-profile","linked-work","lesson-status"])get(id).tagName="select";
 const document={getElementById:get,createElement:t=>new Element(t)};
 const profiles=[{id:"a",name:"Alex",group:"Adults"},{id:"b",name:"Maria",group:"Adults"}];
 let lessons=[],payload,denied=false,conflict=false;
 const response=(v,code=200)=>({ok:code<300,status:code,json:async()=>v});
 const fetch=async(path,opts)=>{
   if(denied)return response({error:"Forbidden"},403);
   if(path.endsWith("/activity")){const body=JSON.parse(opts.body);assert.deepEqual(body.profileIds,["a","b"]);assert.equal(body.workId,"w");return response({activity:[{profileId:"a",startedAt:body.startAt},{profileId:"b"}]})}
   if(opts.method==="POST"){payload=JSON.parse(opts.body);lessons=[{...payload,id:"l",revision:1,participants:payload.participants.map(p=>({...p,...profiles.find(x=>x.id===p.profileId)})),stats:{present:1,marked:2},activity:[]}];return response(lessons[0],201)}
   if(opts.method==="PATCH"){assert.equal(JSON.parse(opts.body).revision,1);return response({error:"Запись изменена"},409)}
   if(path.endsWith("/l"))return response(lessons[0]);
   return response({profiles,lessons,works:[{id:"w",title:"Test",group:"Adults"}]});
 };
 vm.runInNewContext(fs.readFileSync("public/journal.js","utf8"),{document,location:{search:""},URLSearchParams,fetch,confirm:()=>true});await flush();
 assert.equal(get("workspace").hidden,false);get("new-lesson").click();assert.equal(get("lesson-dialog").open,true);
 get("roster-group").value="1";get("add-group").click();
 assert.equal(get("roster-count").textContent,"2 участников");
 const select=i=>get("participants").children[i].children[1].children[1];
 assert.equal(select(0).value,"unmarked");get("linked-work").value="w";get("linked-work").events.change();
 await get("check-activity").click();assert.match(get("participants").textContent,/Начало теста/);assert.equal(select(0).value,"unmarked");assert.equal(select(1).value,"unmarked");
 get("all-present").click();assert.equal(select(1).value,"present");
 select(1).value="absent";select(1).events.change();
 const note=get("participants").children[0].children[2].children[1];note.value="Private note";note.events.input();
 get("title").value="Grammar";get("lesson-homework").value="Practice";await get("lesson-form").events.submit({preventDefault(){}});
 assert.equal(payload.participants[0].attendance,"present");assert.equal(payload.participants[1].attendance,"absent");assert.equal(payload.participants[0].note,"Private note");
 assert.match(get("kpis").textContent,/50%/);assert.equal(get("lesson-dialog").open,false);
 await get("lessons").children[0].children[2].click();await flush();assert.equal(get("title").value,"Grammar");assert.equal(select(1).value,"absent");
 await get("lesson-form").events.submit({preventDefault(){}});assert.match(get("editor-message").textContent,/Запись изменена/);assert.equal(get("lesson-dialog").open,true);
 denied=true;await get("lesson-form").events.submit({preventDefault(){}});assert.equal(get("workspace").hidden,true);assert.equal(get("lesson-dialog").open,false);assert.equal(get("participants").textContent,"");assert.equal(get("title").value,"");
});
