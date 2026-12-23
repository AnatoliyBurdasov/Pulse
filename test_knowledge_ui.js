"use strict";
// Tests the actual navigation and dialog handlers against a minimal DOM contract.
// It does not validate browser layout or pixels.
const assert=require("node:assert/strict"),{test}=require("node:test"),fs=require("node:fs"),vm=require("node:vm"),K=require("./public/knowledge-core.js");
class Element{
  constructor(tag="div"){this.tagName=tag;this.children=[];this.events={};this.style={};this.attributes={};this.value="";this.hidden=false;this.disabled=false;this.checked=false;this.open=false;this._text="";}
  append(...nodes){this.children.push(...nodes);if(this.tagName==="select"&&this.children.length&&!this.children.some(o=>o.value===this.value))this.value=this.children[0].value}
  replaceChildren(...nodes){this.children=[];this._text="";this.append(...nodes)}
  set textContent(s){this._text=String(s);this.children=[]}
  get textContent(){return this._text+this.children.map(x=>x.textContent).join("")}
  addEventListener(n,f){this.events[n]=f}
  setAttribute(k,v){this.attributes[k]=v}
  click(){return this.events.click?.()}
  showModal(){this.open=true}
  close(){this.open=false}
  scrollIntoView(){}
  remove(){}
}
const flush=()=>new Promise(r=>setImmediate(r));
test("create profile and confirm suggestions, filter, drill down, export, detach and clear on expiry",async()=>{
  const ids=new Map();
  for(const m of fs.readFileSync("public/knowledge.html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
  for(const id of ["subject","period","trend-topic","report-mode","report-group","report-subject","report-period"])ids.get(id).tagName="select";
  ids.get("period").value="0";
  const get=id=>ids.get(id),posts=[],profiles=[];
  const attempts=["a","b","c","d"].map((id,i)=>({id,workId:"work"+id,name:"Alex",group:i===3?"Kids":"Adults",title:"Test "+id,subject:"English",submittedAt:"2026-12-"+(10+i)+"T12:00:00Z",profileId:null,items:[0,1,2,3].map(n=>({maximum:1,grade:i===0?(n===0?1:n===1?.02:0):i===1?(n===3?0:1):1,fingerprint:"q"+n,topic:"Quantity",topicKey:"quantity",difficulty:"Easy"}))}));
  let status=200,csv;
  const document={getElementById:get,createElement:tag=>new Element(tag),body:new Element("body")};
  const context={window:{PulseKnowledge:K,addEventListener(){}},document,location:{search:""},URLSearchParams,
    URL:{createObjectURL:b=>{csv=b;return "blob:test"},revokeObjectURL(){}},Blob,setTimeout(){},requestAnimationFrame(){},confirm:()=>true,
    fetch:async(path,opts)=>{
      const response=(body,code=200)=>({ok:code===200,status:code,json:async()=>body});
      if(status!==200)return response({error:"Denied"},status);
      if(opts.method==="POST"){
        const data=JSON.parse(opts.body);posts.push([path,data]);
        if(path.endsWith("/exports")){
          const archive=data.mode==="batch";
          return {ok:true,status:200,headers:{get:k=>k==="Content-Type"?(archive?"application/zip":"application/pdf"):"attachment; filename*=UTF-8''Pulse."+ (archive?"zip":"pdf")},blob:async()=>new Blob([archive?"ZIP":"PDF"])};
        }
        if(path.endsWith("/profiles")){profiles.push({id:"p",name:data.name,group:data.group,count:data.attemptIds.length});for(const a of attempts)if(data.attemptIds.includes(a.id))a.profileId="p";return response({id:"p"})}
        if(path.endsWith("/unlink")){for(const a of attempts)if(data.attemptIds.includes(a.id))a.profileId=null;profiles[0].count--;return response({ok:true})}
      }
      if(path.endsWith("/profiles/p"))return response({profile:profiles[0],history:attempts.filter(a=>a.profileId==="p")});
      return response({profiles,attempts});
    }};
  vm.runInNewContext(fs.readFileSync("public/knowledge.js","utf8"),context);await flush();
  assert.equal(get("workspace").hidden,false);assert.match(get("unlinked-count").textContent,/4/);
  get("empty-new").click();assert.equal(get("profile-dialog").open,true);
  get("profile-input-name").value="Alex";get("profile-input-group").value="Adults";get("suggest").click();
  assert.match(get("selection-count").textContent,/3/);
  await get("profile-form").events.submit({preventDefault(){}});
  assert.deepEqual(posts[0][1].attemptIds,["a","b","c"]);assert.equal(get("profile-name").textContent,"Alex");
  assert.match(get("kpis").textContent,/66,83%/);assert.match(get("topic-rows").textContent,/Хорошо/);assert.match(get("unlinked-count").textContent,/1/);
  get("topic-rows").children[0].children[0].children[0].click();
  assert.equal(get("topic-detail").hidden,false);assert.match(get("topic-detail").textContent,/Повторных ошибок/);
  assert.match(get("topic-detail").children.at(-1).children[0].children[1].href,/student=c/);
  get("export").click();assert.match(await csv.text(),/Quantity/);
  // Real report dialog handlers: personal comment, then group mode reset and ZIP.
  get("individual-report").click();assert.equal(get("report-dialog").open,true);
  assert.equal(get("report-mode").value,"individual");assert.equal(get("report-subject").value,"English");
  get("report-comment").value="Private comment";
  await get("report-form").events.submit({preventDefault(){}});
  assert.equal(posts.at(-1)[1].mode,"individual");assert.equal(posts.at(-1)[1].profileId,"p");
  assert.equal(posts.at(-1)[1].comment,"Private comment");assert.equal(await csv.text(),"PDF");
  get("report-mode").value="group";get("report-mode").events.change();
  assert.equal(get("report-comment").value,"");assert.equal(get("report-group").value,"Adults");
  get("report-mode").value="batch";get("report-mode").events.change();assert.equal(get("report-comment-field").hidden,true);
  await get("report-form").events.submit({preventDefault(){}});
  assert.equal(posts.at(-1)[1].mode,"batch");assert.equal(posts.at(-1)[1].group,"Adults");
  assert.equal(posts.at(-1)[1].comment,"");assert.equal(await csv.text(),"ZIP");
  get("report-close").click();assert.equal(get("report-dialog").open,false);
  get("period").value="30";get("period").events.change();
  // The real clock may be outside this fixture's month; reset the period before unlink.
  get("period").value="0";get("period").events.change();
  await get("history-rows").children[0].children[3].children[2].click();
  assert.deepEqual(posts.at(-1)[1].attemptIds,["c"]);assert.match(get("unlinked-count").textContent,/2/);
  status=401;await get("refresh").click();await flush();
  assert.equal(get("workspace").hidden,true);assert.equal(get("topic-rows").children.length,0);assert.match(get("message").textContent,/Войти в English with Antony/);
});
test("photo chooser crops, saves only RGB pixels, replaces photo and removes it from profile/list",async()=>{
  const ids=new Map();
  for(const m of fs.readFileSync("public/knowledge.html","utf8").matchAll(/\bid="([^"]+)"/g))ids.set(m[1],new Element());
  for(const name of ["subject","period","trend-topic","report-mode","report-group","report-subject","report-period"])ids.get(name).tagName="select";
  ids.get("period").value="0";
  const get=id=>ids.get(id),doc={getElementById:get,createElement:t=>new Element(t),body:new Element("body")};
  const profile={id:"p",name:"Alex",group:"Adults",count:0,avatarVersion:null};
  let saved=null,calls=[],revoked=[],lastCrop;
  const pixels=new Uint8ClampedArray(192*192*4);for(let i=0;i<pixels.length;i+=4){pixels[i]=11;pixels[i+1]=22;pixels[i+2]=33;pixels[i+3]=255}
  get("avatar-preview").getContext=()=>({fillRect(){},drawImage(...args){lastCrop=args.slice(1)},getImageData:()=>({data:pixels})});
  class LoadedImage{constructor(){this.naturalWidth=640;this.naturalHeight=480}set src(v){queueMicrotask(()=>this.onload())}}
  const ctx={window:{PulseKnowledge:K,addEventListener(){}},document:doc,location:{search:""},URLSearchParams,Image:LoadedImage,
    URL:{createObjectURL:()=>"blob:photo",revokeObjectURL:u=>revoked.push(u)},btoa:s=>Buffer.from(s,"binary").toString("base64"),confirm:()=>true,requestAnimationFrame(){},
    fetch:async(path,opts)=>{
      const res=v=>({ok:true,status:200,json:async()=>v});
      if(path.endsWith("/avatar")){
        calls.push(opts.method);
        if(opts.method==="PATCH"){saved=JSON.parse(opts.body);profile.avatarVersion="new-version"}
        if(opts.method==="DELETE")profile.avatarVersion=null;
        return res({avatarVersion:profile.avatarVersion});
      }
      if(path.endsWith("/profiles/p"))return res({profile:{...profile},history:[]});
      return res({profiles:[{...profile}],attempts:[]});
    }};
  vm.runInNewContext(fs.readFileSync("public/knowledge.js","utf8"),ctx);await flush();await flush();
  assert.equal(get("avatar").textContent,"A");assert.match(get("change-avatar").textContent,/Добавить/);
  get("change-avatar").click();assert.equal(get("avatar-dialog").open,true);
  get("avatar-file").files=[{type:"image/png",size:200,name:"private.png"}];
  await get("avatar-file").events.change();assert.equal(get("avatar-preview").hidden,false);assert.equal(get("avatar-save").disabled,false);
  get("avatar-zoom").value="2";get("avatar-x").value="100";get("avatar-y").value="50";get("avatar-zoom").events.input();
  assert.deepEqual(lastCrop,[400,120,240,240,0,0,192,192]);
  await get("avatar-form").events.submit({preventDefault(){}});await flush();
  assert.deepEqual(Object.keys(saved),["rgb"]);assert.equal(Buffer.from(saved.rgb,"base64").length,192*192*3);
  assert.deepEqual([...Buffer.from(saved.rgb,"base64").slice(0,3)],[11,22,33]);
  assert.equal(get("avatar").children[0].src,"/api/knowledge/profiles/p/avatar?v=new-version");
  assert.match(get("change-avatar").textContent,/Изменить/);assert.equal(get("avatar-dialog").open,false);
  assert.deepEqual(revoked,["blob:photo"]);
  get("change-avatar").click();assert.equal(get("avatar-delete").hidden,false);
  await get("avatar-delete").click();await flush();
  assert.equal(get("avatar").textContent,"A");assert.deepEqual(calls,["PATCH","DELETE"]);
});
