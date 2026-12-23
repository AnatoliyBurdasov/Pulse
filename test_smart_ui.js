"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm");
class E{
 constructor(tag="div"){this.tagName=tag;this.children=[];this.value="";this.checked=false;this.hidden=false;this.disabled=false;this._text="";this.files=[]}
 append(...ns){this.children.push(...ns);for(const x of ns)x.parent=this}
 replaceChildren(...ns){this.children=[];this._text="";this.append(...ns)}
 set textContent(t){this._text=String(t);this.children=[]}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join("")}
 set value(v){this._value=String(v)}
 get value(){return this._value}
 closest(s){let e=this;while(e){if("#"+e.id===s)return e;e=e.parent}return null}
 click(){return this.onclick?.()}
 remove(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
test("smart written review UI: API disabled, JSON preview, approve, refresh",async()=>{
 const ids=new Map();
 for(const m of fs.readFileSync("public/smart.html","utf8").matchAll(/\bid="([^"]+)"/g)){const e=new E();e.id=m[1];ids.set(m[1],e)}
 const get=id=>ids.get(id);const doc={getElementById:get,createElement:t=>new E(t),querySelectorAll:()=>[],body:new E()};
 const work={id:"w",title:"Test",status:"active",questions:[{type:"short",prompt:"Translate",answer:"a book",points:1,grading:{mode:"intelligent"}}],students:[{id:"p"}]};
 let saved=false;const queue=[{studentId:"p",index:0,name:"Pupil",prompt:"Translate",answer:"book",grade:null,maxPoints:1}];
 const item={itemId:"q",type:"short",maxPoints:1,referenceKind:"key"};
 const report={format:"pulse-written-review",version:1,batchId:"b",instructions:"rules",items:[item],returnTemplate:{}};
 const result={itemId:"q",name:"Pupil",index:0,prompt:"Translate",answer:"book",correction:"a book",explanation:"Article",oldGrade:null,points:.5,maxPoints:1};
 const calls=[];
 const ctx={document:doc,location:{search:"?work=w"},URLSearchParams,TextDecoder,Blob,URL:{createObjectURL(){return "blob:test"},revokeObjectURL(){}},setTimeout(){},window:{confirm(){return true}},
 fetch:async(path,opts)=>{calls.push([path,opts.body]);let data;
 if(path==="/api/smart/status")data={enabled:false};
 else if(path==="/api/works")data={works:[work]};else if(path==="/api/works/w")data=work;
 else if(path==="/api/smart/w/queue")data={rows:saved?[]:queue,history:[]};
 else if(path.endsWith("/prepare"))data={report};
 else if(path.endsWith("/preview"))data={results:[result]};
 else if(path.endsWith("/apply")){assert.equal(JSON.parse(opts.body).choices[0].points,.5);saved=true;data={saved:1}}
 else throw Error(path);
 return {ok:true,status:200,json:async()=>data}}};
 vm.runInNewContext(fs.readFileSync("public/smart.js","utf8"),ctx);await flush();await flush();
 assert.equal(get("page").hidden,false);assert.equal(get("send-api").disabled,true);assert.equal(get("save-settings").disabled,true);
 get("queue").children[0].onclick();await get("prepare").onclick();assert.equal(JSON.parse(get("report").value).batchId,"b");
 get("privacy").checked=true;get("privacy").onchange();assert.equal(get("download").disabled,false);assert.equal(get("send-api").disabled,true);
 get("result").value='{"result":true}';get("result").oninput();await get("preview").onclick();assert.equal(get("review-panel").hidden,false);
 assert.equal(get("apply").disabled,true);get("confirm").checked=true;get("confirm").onchange();assert.equal(get("apply").disabled,false);await get("apply").onclick();assert.equal(saved,true);assert.equal(get("review-panel").hidden,true);assert.match(get("message").textContent,/Сохранено 1/);
 assert.equal(calls.filter(x=>x[0].endsWith("/api")).length,0);
 const L=require("./ui_lab");
 const nav=L.component("app","Разделы преподавателя",{globals:{pulseStandalone:null}}).render("/");
 assert.ok(L.all(nav,n=>n.type==="a"&&n.props.href==="/smart.html").length===1,"меню должно вести на письменные ответы");
});
