"use strict";
(()=>{
const $=id=>document.getElementById(id), K=window.PulseKnowledge;
const params=new URLSearchParams(location.search);
let catalog=null,pid="",busy=false,report=null,validated=null;
const make=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text);if(cls)x.className=cls;return x};
const option=(label,value)=>{const x=make("option",label);x.value=value;return x};
const pathFor=(id,status)=> (status==="draft"?"/edit/":"/work/")+encodeURIComponent(id);
const notice=(id,text)=>{$(id).textContent=text||"";$(id).hidden=!text};
const forms=["profile","subject","days","count","level","mode","difficulty","language","written","prepare","export-text","privacy-confirm","download","import-file","import-text","validate","create","reload"];
function sync(){
  for(const id of forms)$(id).disabled=busy;
  $("prepare").disabled=busy||!pid||$("subject").options.length===0;
  $("download").disabled=busy||!report||!$("privacy-confirm").checked;
  $("validate").disabled=busy||!pid||!$("import-text").value.trim();
  $("create").disabled=busy||!validated||validated.existing;
  $("subject").disabled=busy||!$("subject").options.length;
}
function clearExport(){report=null;$("export-preview").hidden=true;$("export-text").value="";$("privacy-confirm").checked=false;$("export-metrics").replaceChildren()}
function clearImport(reset=false){validated=null;$("import-preview").hidden=true;$("import-questions").replaceChildren();$("import-metrics").replaceChildren();$("import-warnings").replaceChildren();$("existing").hidden=true;if(reset){$("import-text").value="";$("import-file").value="";$("file-label").textContent="Или вставьте JSON ниже"}}
function lockout(e){
  if(e.status!==401&&e.status!==403)return false;
  clearExport();clearImport(true);catalog=null;pid="";$("profile").replaceChildren();$("subject").replaceChildren();$("exchange-list").replaceChildren();$("profile-info").textContent="";
  $("adaptive-main").hidden=true;$("auth-message").replaceChildren(make("span","Кабинет недоступен. "),Object.assign(make("a","Войти в English with Antony"),{href:"/"}));$("auth-message").hidden=false;return true;
}
async function api(path,data){
 const r=await fetch("/api/"+path,{method:data===undefined?"GET":"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:data===undefined?undefined:JSON.stringify(data)});
 const o=await r.json().catch(()=>null);
 if(!r.ok||!o){const e=Error(o?.error||"Не удалось связаться с платформой English with Antony.");e.status=r.status;throw e}
 return o;
}
async function task(fn,id){
 if(busy)return;busy=true;sync();
 try{await fn()}catch(e){if(!lockout(e))notice(id,e.message)}finally{busy=false;sync()}
}
function subjects(preferred){
 const map=new Map();
 for(const a of catalog.attempts){if(a.profileId!==pid||!a.submittedAt)continue;const key=K.norm(a.subject);if(!map.has(key))map.set(key,a.subject||"Без предмета")}
 $("subject").replaceChildren(...[...map].map(([key,label])=>option(label,key)));
 if(map.has(preferred))$("subject").value=preferred;
 const p=catalog.profiles.find(x=>x.id===pid);
 $("profile-info").textContent=p?(p.group||"Без группы")+" · "+catalog.attempts.filter(a=>a.profileId===pid&&a.submittedAt).length+" сданных привязанных работ":"Создайте карточку в разделе «Динамика знаний».";
}
async function history(){
 const box=$("exchange-list");box.replaceChildren();
 if(!pid){box.append(make("p","Выберите ученика.","muted"));return}
 const data=await api("adaptive/profiles/"+encodeURIComponent(pid));
 if(!data.exports.length){box.append(make("p","Отчётов пока нет.","muted"));return}
 for(const x of data.exports){
   const line=make("div",undefined,"exchange-entry"),label=make("div");
   label.append(make("strong",(x.settings.mode==="homework"?"Домашнее задание":"Тест")+" · "+x.settings.count+" заданий"),make("small",new Date(x.created).toLocaleString("ru-RU")+" · "+x.settings.level+" · "+x.id));
   line.append(label);
   if(x.workId){const a=make("a",x.status==="draft"?"Редактор":"Открыть работу","btn secondary");a.href=pathFor(x.workId,x.status);line.append(a)}
   else line.append(make("span","Ожидает импорта","muted"));
   box.append(line)
 }
}
function clearNotice(){notice("export-message","");notice("import-message","")}
async function load(){
 catalog=await api("knowledge");$("adaptive-main").hidden=false;notice("auth-message","");
 $("profile").replaceChildren(option("Выберите карточку",""),...catalog.profiles.map(p=>option(p.name+(p.group?" · "+p.group:""),p.id)));
 pid=catalog.profiles.some(p=>p.id===params.get("profile"))?params.get("profile"):"";$("profile").value=pid;
 subjects(params.get("subject")||"");if(["0","7","30","90","180"].includes(params.get("days")))$("days").value=params.get("days");
 await history();
}
$("profile").addEventListener("change",()=>task(async()=>{
 pid=$("profile").value;clearExport();clearImport(true);clearNotice();subjects("");await history()
},"auth-message"));
for(const id of ["subject","days","count","level","mode","difficulty","language","written"]){$(id).addEventListener("change",()=>{clearExport();notice("export-message","");sync()})}
$("prepare").addEventListener("click",()=>task(async()=>{
 clearExport();notice("export-message","Формируем отчёт…");
 const data=await api("adaptive/export",{profileId:pid,subject:$("subject").value,days:Number($("days").value),count:Number($("count").value),level:$("level").value,mode:$("mode").value,difficulty:$("difficulty").value,instructionLanguage:$("language").value,includeWritten:$("written").checked});
 report=data.report;const s=report.summary;
 $("export-metrics").append(make("strong",s.gradedErrors+" проверенных ошибок · "+s.workCount+" работ"),make("span",s.checked+" / "+s.assigned+" заданий оценено · подробностей "+s.includedErrorDetails+(s.omittedErrorDetails?" (пропущено "+s.omittedErrorDetails+" из-за ограничения размера)":"")));
 $("export-text").value=JSON.stringify(report,null,2);$("export-preview").hidden=false;notice("export-message","");
 await history();
},"export-message"));
$("export-text").addEventListener("input",()=>{$("privacy-confirm").checked=false;sync()});
$("privacy-confirm").addEventListener("change",sync);
$("download").addEventListener("click",()=>{
 if(!report||!$("privacy-confirm").checked||busy)return;
 try{
  const v=JSON.parse($("export-text").value);
  if(v.format!=="pulse-error-report"||v.version!==1||v.reportId!==report.reportId||JSON.stringify(v.targetTopics)!==JSON.stringify(report.targetTopics))throw Error("Не изменяйте format, version, reportId или targetTopics.");
  const url=URL.createObjectURL(new Blob([JSON.stringify(v,null,2)],{type:"application/json"})),a=make("a");
  a.href=url;a.download="Pulse_Errors_"+report.reportId+".json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  notice("export-message","Файл подготовлен. Проверьте папку загрузок.")
 }catch(e){notice("export-message",e.message)}
});
$("import-file").addEventListener("change",()=>task(async()=>{
 clearImport();notice("import-message","");const f=$("import-file").files[0];$("import-text").value="";
 if(!f)return;if(f.size>1048576)throw Error("Размер JSON не должен превышать 1 МБ.");
 $("import-text").value=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());$("file-label").textContent=f.name
},"import-message"));
$("import-text").addEventListener("input",()=>{clearImport();notice("import-message","");sync()});
function detail(q,i){
 const d=make("details");d.open=i<3;
 d.append(make("summary",(i+1)+". "+(q.topic||"Без темы")+" · "+q.type+" · "+q.points+" б."));
 const text=(label,value,cls)=>{if(value)d.append(make("p",label+": "+value,cls))};
 text("Инструкция",q.instruction);text("Задание",q.prompt);
 if(q.type==="match")text("Ключ",q.left.map((l,j)=>l+" → "+q.options[q.key[j]]).join("\n"),"key");
 else if(q.type==="order"){text("Фрагменты",q.options.join(" · "));text("Ключ",q.key.map(i=>q.options[i]).join(" "),"key")}
 else if(q.type==="gaps"){text("Ключ",q.gaps.map((g,j)=>(j+1)+": "+g.join(" / ")).join("\n"),"key")}
 else if(q.options?.length){text("Варианты",q.options.join("\n"));text("Ключ",q.type==="multi"?q.key.map(k=>q.options[k]).join(", "):q.answer,"key")}
 else{text(q.type==="open"?"Образец (ручная проверка)":"Ключ",q.answer,"key");if(q.alternatives?.length)text("Альтернативы",q.alternatives.join(" · "))}
 text("Объяснение",q.explanation);text("Цель",q.review?.focus);return d
}
function renderImport(data,raw){
 const w=data.work;validated={raw,existing:!!data.existing};
 $("import-metrics").append(make("strong",data.profile+" · "+w.questions.length+" заданий"),make("span",w.title+" · "+w.questions.reduce((n,q)=>n+q.points,0)+" баллов"));
 for(const warning of data.warnings||[])$("import-warnings").append(make("p",warning,"hint"));
 w.questions.forEach((q,i)=>$("import-questions").append(detail(q,i)));
 if(data.existing){$("existing").href=pathFor(data.id,w.status);$("existing").hidden=false}
 $("import-preview").hidden=false;
}
$("validate").addEventListener("click",()=>task(async()=>{
 clearImport();notice("import-message","Проверяем структуру и принадлежность…");
 const raw=$("import-text").value;const data=await api("adaptive/import-preview",{profileId:pid,text:raw});
 renderImport(data,raw);notice("import-message",data.existing?"Эта работа уже существует.":"Структура проверена. Задания требуют проверки учителем.");
},"import-message"));
$("create").addEventListener("click",()=>task(async()=>{
 if(!validated||validated.raw!==$("import-text").value||validated.existing)return;
 const data=await api("adaptive/import",{profileId:pid,text:validated.raw});
 clearImport();renderImport({...data,existing:true},$("import-text").value);
 notice("import-message",data.existing?"Черновик уже существует.":"Создан новый черновик. Откройте редактор, проверьте задания и опубликуйте вручную.");
 await history()
},"import-message"));
$("reload").addEventListener("click",()=>task(history,"auth-message"));
task(load,"auth-message");
})();
