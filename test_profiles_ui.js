"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm"),K=require("./public/knowledge-core.js");
class Element{
 constructor(tag="div"){this.tagName=tag;this.children=[];this.events={};this.attributes={};this.value="";this.hidden=false;this.disabled=false;this._text="";this.open=false;this.style={}}
 append(...ns){this.children.push(...ns);if(this.tagName==="select"&&!this.children.some(o=>o.value===this.value))this.value=this.children[0]?.value||""}
 replaceChildren(...ns){this.children=[];this._text="";this.append(...ns)}
 set textContent(s){this._text=String(s);this.children=[]}
 get textContent(){return this._text+this.children.map(x=>x.textContent).join("")}
 addEventListener(n,f){this.events[n]=f} setAttribute(k,v){this.attributes[k]=v} click(){return this.events.click?.()}
 showModal(){this.open=true} close(){this.open=false} scrollIntoView(){} remove(){} focus(){} select(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
test("teacher issues, hides, rotates, revokes code; code is not shown on profile switch",async()=>{
 const ids=new Map();for(const m of fs.readFileSync("public/knowledge.html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
 const get=id=>ids.get(id);for(const id of ["subject","period","trend-topic","report-mode","report-group","report-subject","report-period"])get(id).tagName="select";get("period").value="0";
 const profiles=[{id:"p",name:"Alex",group:"Adults",count:0,accessEnabled:false},{id:"q",name:"Alex",group:"Kids",count:0,accessEnabled:false}];
 let lastCopy="",issued=0,denied=false;const calls=[];
 const response=(v,code=200)=>({ok:code===200,status:code,json:async()=>v});
 const context={window:{PulseKnowledge:K,addEventListener(){}},document:{getElementById:get,createElement:t=>new Element(t),body:new Element()},location:{search:""},URLSearchParams,
   URL:{createObjectURL:()=>"",revokeObjectURL(){}},Blob,setTimeout(){},requestAnimationFrame(){},confirm:()=>true,navigator:{clipboard:{writeText:async v=>{lastCopy=v}}},
   fetch:async(path,opts)=>{calls.push([path,opts.method]);if(denied)return response({error:"Denied"},401);
     if(path==="/api/knowledge")return response({profiles:profiles.map(p=>({...p})),attempts:[]});
     const m=path.match(/profiles\/(p|q)(?:\/(access))?$/);assert.ok(m,path);const p=profiles.find(p=>p.id===m[1]);
     if(m[2]){assert.equal(JSON.parse(opts.body).confirm,true);if(opts.method==="POST"){p.accessEnabled=true;p.accessIssuedAt="2026-12-20";return response({code:"P-TEST-"+(++issued),issuedAt:p.accessIssuedAt})}
       p.accessEnabled=false;return response({ok:true})}
     return response({profile:{...p},history:[]})
   }};
 vm.runInNewContext(fs.readFileSync("public/knowledge.js","utf8"),context);await flush();await flush();
 assert.equal(get("profile-name").textContent,"Alex");assert.equal(get("revoke-access").hidden,true);
 await get("issue-access").click();assert.equal(get("access-code").value,"P-TEST-1");assert.equal(get("access-code-box").hidden,false);assert.equal(get("revoke-access").hidden,false);
 await get("copy-access").click();assert.equal(lastCopy,"P-TEST-1");
 get("hide-access").click();assert.equal(get("access-code").value,"");assert.equal(get("access-code-box").hidden,true);
 await get("issue-access").click();assert.equal(get("access-code").value,"P-TEST-2");
 await get("profile-list").children[1].click();await flush();
 assert.equal(get("profile-group").textContent,"Kids");assert.equal(get("access-code").value,"");assert.equal(get("revoke-access").hidden,true);
 await get("profile-list").children[0].click();await flush();
 assert.equal(get("access-code").value,"");assert.equal(get("revoke-access").hidden,false);
 await get("revoke-access").click();assert.equal(get("revoke-access").hidden,true);
 await get("issue-access").click();denied=true;await get("refresh").click();assert.equal(get("access-code").value,"");assert.equal(get("workspace").hidden,true);
});
for(const [f,FN,REACT,API,LABEL,QUESTIONS,FIELD,OFF,EYE,ARROW,ERROR,SUBMIT] of [
 ["public/pupil.js","cI","h","ru","Dn","nh","Ch","So","Io","Lo","Mn","Bn"],
 ["public/app.js","SA","S","te","qr","ga","Ce","hr","Tt","Ql","be","za"]
]){
 test(f+" login component defaults to permanent code and retains guest PIN",async()=>{
   const src=fs.readFileSync(f,"utf8"),start=src.indexOf("function "+FN+"({endpoint,work,onJoin})"),end=src.indexOf("function ",src.indexOf('className:"stu-tip"',start));
   assert.ok(start>=0&&end>start);
   // Execute the shipped component using lightweight React/form mocks.
   let states=[],idx=0,requests=[];
   const react={default:{createElement:(tag,props,...children)=>({tag,props:props||{},children}),Fragment:"fragment"},useState(initial){const i=idx++;if(!(i in states))states[i]=initial;return [states[i],v=>states[i]=v]}};
   const ctx={[REACT]:react,[API]:async(path,method,body)=>{requests.push({path,body});return {ok:true}},[LABEL]:()=>"",[QUESTIONS]:()=>"",
     [FIELD]:"field",[OFF]:"off",[EYE]:"eye",[ARROW]:"arrow",[ERROR]:"error",[SUBMIT]:"submit",FormData:class{constructor(t){this.t=t}get(k){return this.t[k]}}};
   vm.createContext(ctx);vm.runInContext(src.slice(start,end)+";globalThis.Join="+FN,ctx);
   const render=(demo=false)=>{idx=0;return ctx.Join({endpoint:"join/test",work:{status:"active",title:"Test",demo,questionCount:1},onJoin(){}})};
   function find(n,pred){if(Array.isArray(n)){for(const x of n){const y=find(x,pred);if(y)return y}return null}if(!n||typeof n!=="object")return null;if(pred(n))return n;return find(n.children,pred)}
   let tree=render(),form=find(tree,n=>n.tag==="form");
   assert.ok(find(form,n=>n.props.name==="profileCode"));assert.equal(find(form,n=>n.props.name==="pin"),null);
   await form.props.onSubmit({preventDefault(){},currentTarget:{profileCode:"P-TEST-CODE"}});assert.equal(requests[0].body.profileCode,"P-TEST-CODE");assert.equal(Object.keys(requests[0].body).length,1);
   states[1]=false;tree=render();find(tree,n=>n.tag==="button"&&n.children.includes("Имя и ПИН")).props.onClick();tree=render();form=find(tree,n=>n.tag==="form");
   assert.ok(find(form,n=>n.props.name==="pin"));assert.equal(find(form,n=>n.props.name==="profileCode"),null);
   await form.props.onSubmit({preventDefault(){},currentTarget:{name:"Alex",pin:"1234"}});assert.equal(requests[1].body.name,"Alex");assert.equal(requests[1].body.pin,"1234");
   states=[];tree=render(true);assert.ok(find(tree,n=>n.props.name==="pin"));assert.equal(find(tree,n=>n.props.name==="profileCode"),null)
 });
}
