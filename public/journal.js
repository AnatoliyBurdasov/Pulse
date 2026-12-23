"use strict";
(()=>{
 const $=id=>document.getElementById(id),el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x};
 const opt=(name,value)=>{const o=el("option","",name);o.value=value;return o};
 const statusLabels={completed:"Проведён",planned:"Запланирован",cancelled:"Отменён",rescheduled:"Перенесён"};
 const attendanceLabels={unmarked:"Не отмечен",present:"Присутствовал",late:"Опоздал",absent:"Отсутствовал",excused:"Уважительная причина",notice:"Предупредил",sick:"Болезнь",noshow:"Без предупреждения",trial:"Пробное занятие"};
 const fmt=x=>x?new Date(x).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}):"—";
 const clock=x=>new Date(x).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"});
 const period=x=>new Date(x.getTime()-x.getTimezoneOffset()*60000).toISOString().slice(0,16);
 const query=new URLSearchParams(location.search),initialProfile=query.get("profile"),initialLesson=query.get("lesson");
 let catalog=null,groups=[],editing=null,busy=false,dirty=false,seq=0,editorSeq=0,activitySeq=0;
 const people=new Map(),hints=new Map();
 function notice(id,s){$(id).textContent=s||"";$(id).hidden=!s}
 async function api(path,method="GET",data){
   const r=await fetch("/api/journal"+path,{method,cache:"no-store",headers:{"Content-Type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
   const d=await r.json().catch(()=>null);
   if(!r.ok||!d){const e=Error(d?.error||"Не удалось связаться с платформой English with Antony.");e.status=r.status;throw e}
   return d;
 }
 function unauthorized(e){
   if(e.status!==401&&e.status!==403)return false;
   ++seq;++editorSeq;++activitySeq;catalog=null;editing=null;groups=[];people.clear();hints.clear();dirty=false;
   if($("lesson-dialog").open)$("lesson-dialog").close();
   $("workspace").hidden=true;$("new-lesson").disabled=true;
   for(const id of ["lessons","participants","kpis","filter-group","filter-profile","roster-group","roster-profile","linked-work"])$(id).replaceChildren();
   for(const id of ["title","start","end","group-name","lesson-notes","lesson-homework","next-plan","search"])$(id).value="";
   notice("message","Войдите в кабинет преподавателя и откройте журнал заново.");return true;
 }
 function groupOpts(placeholder){return [opt(placeholder,""),...groups.map((g,i)=>opt(g||"Без группы",String(i+1)))]}
 const selectedGroup=id=>groups[Number($(id).value)-1];
 function fillFilters(first=false){
   const oldGroup=selectedGroup("filter-group"),oldProfile=$("filter-profile").value;
   groups=[...new Set([...catalog.profiles.map(p=>p.group),...catalog.lessons.map(l=>l.group)])].sort((x,y)=>x.localeCompare(y,"ru"));
   $("filter-group").replaceChildren(...groupOpts("Все группы"));
   if(groups.includes(oldGroup))$("filter-group").value=String(groups.indexOf(oldGroup)+1);
   $("filter-profile").replaceChildren(opt("Все ученики",""),...catalog.profiles.map(p=>opt(p.name+(p.group?" · "+p.group:""),p.id)));
   const selected=first?initialProfile:oldProfile;
   if(catalog.profiles.some(p=>p.id===selected))$("filter-profile").value=selected;
 }
 function visibleLessons(){
   if(!catalog)return [];
   const q=$("search").value.trim().toLocaleLowerCase(),group=selectedGroup("filter-group"),pid=$("filter-profile").value,status=$("filter-status").value,days=Number($("filter-period").value)||0;
   const min=Date.now()-days*86400000;
   return catalog.lessons.filter(l=>(group===undefined||l.group===group)&&(!pid||l.participants.some(p=>p.profileId===pid))&&
      (!status||l.status===status)&&(!days||(Date.parse(l.startAt)>=min&&Date.parse(l.startAt)<=Date.now()))&&
      [l.title,l.group,...l.participants.map(p=>p.name)].join(" ").toLocaleLowerCase().includes(q));
 }
 function render(){
   const rows=visibleLessons(),pid=$("filter-profile").value;
   const held=rows.filter(l=>l.status==="completed");
   let present=0,marked=0,unknown=0;
   for(const l of held){for(const p of l.participants){if(pid&&p.profileId!==pid)continue;if(p.attendance==="unmarked"){unknown++;continue}marked++;if(p.attendance==="present"||p.attendance==="late"||p.attendance==="trial")present++}}
   const numbers=[["Проведено уроков",held.length],["Посещаемость",marked?Math.round(present/marked*1000)/10+"%":"—"],["Присутствий",present+"/"+marked],["Не отмечено",unknown]];
   $("kpis").replaceChildren(...numbers.map(([label,n])=>{const x=el("div","surface cb-kpi");x.append(el("span","muted",label),el("strong","",n));return x}));
   const cards=rows.map(l=>{
     const card=el("article","journal-row"),left=el("div","stack"),middle=el("div","stack"),head=el("div","row");
     head.append(el("span","journal-pill "+l.status,statusLabels[l.status]),el("small","muted",fmt(l.startAt)));
     left.append(head,el("h3","",l.title),el("p","muted",l.group||"Без группы"),el("small","muted",l.participants.map(p=>p.name).join(", ")));
     const selected=pid?l.participants.find(p=>p.profileId===pid):null;
     if(l.status==="completed"&&selected)middle.append(el("span","journal-pill "+selected.attendance,attendanceLabels[selected.attendance]));
     else if(l.status==="completed")middle.append(el("strong","",l.stats.present+"/"+l.stats.marked+" присутствий"),el("small","muted","Отмечено "+l.stats.marked+" / "+l.participants.length));
     else middle.append(el("small","muted",l.participants.length+" участников"));
     const btn=el("button","btn secondary","Открыть урок");btn.type="button";btn.addEventListener("click",()=>open(l.id));
     card.append(left,middle,btn);return card;
   });
   $("lessons").replaceChildren(...(cards.length?cards:[el("p","muted","Нет уроков по выбранным условиям. Нажмите «Новый урок».")]));
 }
 async function load(first=false){
   const n=++seq;notice("message","Загружаем…");$("refresh").disabled=true;
   try{
     const result=await api("");if(n!==seq)return;catalog=result;$("workspace").hidden=false;$("new-lesson").disabled=false;
     fillFilters(first);render();notice("message","");if(!busy&&!$("lesson-dialog").open)setBusy(false);
     if(first&&initialLesson&&catalog.lessons.some(l=>l.id===initialLesson))await open(initialLesson);
   }catch(e){if(n===seq&&!unauthorized(e))notice("message",e.message)}
   finally{if(n===seq)$("refresh").disabled=false}
 }
 function clearHints(){++activitySeq;hints.clear();notice("editor-message","");renderPeople()}
 function fillRosterSelectors(){
   $("roster-group").replaceChildren(...groupOpts("Выберите группу"));
   $("roster-profile").replaceChildren(opt("Выберите ученика",""),...catalog.profiles.filter(p=>!people.has(p.id)).map(p=>opt(p.name+(p.group?" · "+p.group:""),p.id)));
 }
 function add(p){
   if(!p||people.has(p.id))return;
   people.set(p.id,{profileId:p.id,name:p.name,group:p.group,attendance:"unmarked",note:""});
   dirty=true;
 }
 function addGroup(){
   const g=selectedGroup("roster-group");if(g===undefined)return;
   for(const p of catalog.profiles.filter(p=>p.group===g))add(p);
   if(!$("group-name").value)$("group-name").value=g;clearHints();fillRosterSelectors();
 }
 function renderPeople(){
   $("roster-count").textContent=people.size+" участников";
   $("all-present").disabled=busy||$("lesson-status").value!=="completed"||!people.size;
   $("check-activity").disabled=busy||!$("linked-work").value||!people.size;
   const rows=[...people.values()].map(p=>{
     const r=el("div","journal-participant"),who=el("div","stack"),mark=el("label","field"),note=el("label","field journal-note");
     who.append(el("strong","",p.name),el("small","muted",p.group||"Без группы"));
     const choose=el("select");choose.setAttribute("aria-label","Посещаемость — "+p.name);
     choose.append(...Object.entries(attendanceLabels).map(([v,t])=>opt(t,v)));choose.value=p.attendance;
     choose.disabled=$("lesson-status").value!=="completed"||busy;choose.addEventListener("change",()=>{p.attendance=choose.value;dirty=true});
     mark.append(el("span","","Посещаемость"),choose);
     const input=el("textarea");input.rows=2;input.maxLength=2000;input.value=p.note;input.placeholder="Личная заметка";input.disabled=busy;
     input.addEventListener("input",()=>{p.note=input.value;dirty=true});note.append(el("span","","Заметка ученика"),input);
     const remove=el("button","btn secondary small","Убрать");remove.type="button";remove.disabled=busy;remove.addEventListener("click",()=>{if((p.note||p.attendance!=="unmarked")&&!confirm("Убрать ученика и его отметку из этого урока?"))return;people.delete(p.profileId);dirty=true;clearHints();fillRosterSelectors()});
     r.append(who,mark,note,remove);
     if($("linked-work").value){
       const h=hints.get(p.profileId);
       const evidence=h?[h.startedAt?"Начало теста "+clock(h.startedAt):"",h.submittedAt?"Сдан "+clock(h.submittedAt):"",h.lastSeen?"Последняя активность "+clock(h.lastSeen):""].filter(Boolean):[];
       r.append(el("p","hint muted",h?(evidence.length?"English with Antony: "+evidence.join(" · "):"English with Antony: нет зафиксированной активности в интервале"):"English with Antony: нажмите «Проверить активность»"));
     }
     return r;
   });
   $("participants").replaceChildren(...(rows.length?rows:[el("p","muted","Добавьте группу или отдельного ученика.")]));
 }
 function dates(){
   const start=new Date($("start").value),end=new Date($("end").value);
   if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end-start>86400000)throw Error("Укажите корректное начало и конец урока (до 24 часов).");
   return {startAt:start.toISOString(),endAt:end.toISOString()};
 }
 function show(data){
   ++editorSeq;++activitySeq;people.clear();hints.clear();editing=data||null;dirty=false;
   const d=data||{title:"",group:"",status:"completed",notes:"",homework:"",nextPlan:"",workId:null,participants:[]};
   $("editor-title").textContent=data?"Редактировать урок":"Новый урок";
   const end=new Date();end.setSeconds(0,0);const start=new Date(end.getTime()-3600000);
   $("title").value=d.title;$("start").value=period(data?new Date(d.startAt):start);$("end").value=period(data?new Date(d.endAt):end);
   $("group-name").value=d.group;$("lesson-status").value=d.status;
   $("lesson-notes").value=d.notes;$("lesson-homework").value=d.homework;$("next-plan").value=d.nextPlan;
   $("linked-work").replaceChildren(opt("Без связанного теста",""),...catalog.works.map(w=>opt(w.title+(w.group?" · "+w.group:""),w.id)));
   if(data&&d.workId)$("linked-work").value=d.workId;
   else $("linked-work").value="";
   for(const p of d.participants)people.set(p.profileId,{...p});
   for(const h of d.activity||[])hints.set(h.profileId,h);
   if(!data&&$("filter-profile").value){const p=catalog.profiles.find(x=>x.id===$("filter-profile").value);add(p);if(p)$("group-name").value=p.group}
   else if(!data&&selectedGroup("filter-group")!==undefined){const g=selectedGroup("filter-group");for(const p of catalog.profiles.filter(p=>p.group===g))add(p);$("group-name").value=g}
   fillRosterSelectors();renderPeople();$("delete-lesson").hidden=!data;notice("editor-message","");
   dirty=false;$("lesson-dialog").showModal();
 }
 async function open(lid){
   if(busy||!catalog)return;const n=++editorSeq;
   try{const d=await api("/"+encodeURIComponent(lid));if(n===editorSeq&&catalog)show(d)}
   catch(e){if(!unauthorized(e))notice("message",e.message)}
 }
 function close(force=false){
   if(busy&&!force)return;
   if(!force&&dirty&&!confirm("Закрыть без сохранения изменений?"))return;
   ++editorSeq;++activitySeq;editing=null;people.clear();hints.clear();dirty=false;
   $("participants").replaceChildren();$("lesson-dialog").close();
 }
 async function refreshActivity(){
   if(busy||!people.size||!$("linked-work").value)return;
   const n=++activitySeq;
   try{
     const dt=dates();$("check-activity").disabled=true;notice("editor-message","Проверяем активность…");
     const d=await api("/activity","POST",{...dt,workId:$("linked-work").value,profileIds:[...people.keys()]});
     if(n!==activitySeq)return;hints.clear();for(const h of d.activity)hints.set(h.profileId,h);
     renderPeople();notice("editor-message","Подсказки обновлены. Посещаемость не изменена.");
   }catch(e){if(n===activitySeq&&!unauthorized(e))notice("editor-message",e.message)}
   finally{if(n===activitySeq)$("check-activity").disabled=busy||!$("linked-work").value||!people.size}
 }
 function setBusy(value){
   busy=value;
   for(const id of ["save-lesson","cancel-editor","close-editor","delete-lesson","add-group","add-profile","title","start","end","group-name","lesson-status","linked-work","roster-group","roster-profile","lesson-notes","lesson-homework","next-plan"])$(id).disabled=value;
   renderPeople();
 }
 async function save(ev){
   ev.preventDefault();if(busy)return;
   try{
     const datesValue=dates(),title=$("title").value.trim();if(!title||!people.size)throw Error("Укажите тему и добавьте участников.");
     const payload={title,group:$("group-name").value,...datesValue,status:$("lesson-status").value,
         notes:$("lesson-notes").value,homework:$("lesson-homework").value,nextPlan:$("next-plan").value,workId:$("linked-work").value||null,
         participants:[...people.values()].map(p=>({profileId:p.profileId,attendance:p.attendance,note:p.note}))};
     if(editing)payload.revision=editing.revision;
     setBusy(true);notice("editor-message","Сохраняем урок…");
     await api(editing?"/"+encodeURIComponent(editing.id):"",editing?"PATCH":"POST",payload);
     close(true);await load();if(catalog)notice("message","Урок сохранён.");
   }catch(e){if(!unauthorized(e))notice("editor-message",e.message)}
   finally{if(catalog)setBusy(false);else busy=false}
 }
 async function remove(){
   if(busy||!editing||!confirm("Удалить запись урока и её отметки? Тесты и профили не удаляются."))return;
   setBusy(true);
   try{await api("/"+encodeURIComponent(editing.id),"DELETE",{revision:editing.revision});close(true);await load();if(catalog)notice("message","Запись удалена.")}
   catch(e){if(!unauthorized(e))notice("editor-message",e.message)}
   finally{if(catalog)setBusy(false);else busy=false}
 }
 for(const id of ["filter-profile","filter-group","filter-period","filter-status"])$(id).addEventListener("change",render);
 $("search").addEventListener("input",render);$("refresh").addEventListener("click",()=>load());$("new-lesson").addEventListener("click",()=>{if(catalog&&!busy)show(null)});
 $("add-group").addEventListener("click",addGroup);
 $("add-profile").addEventListener("click",()=>{add(catalog.profiles.find(p=>p.id===$("roster-profile").value));clearHints();fillRosterSelectors()});
 $("all-present").addEventListener("click",()=>{if($("lesson-status").value==="completed"&&confirm("Отметить всех выбранных учеников присутствовавшими? Текущие отметки будут заменены.")){for(const p of people.values())p.attendance="present";dirty=true;renderPeople()}});
 for(const id of ["start","end","linked-work"])$(id).addEventListener("change",()=>{dirty=true;clearHints()});
 $("lesson-status").addEventListener("change",()=>{dirty=true;renderPeople()});
 $("lesson-form").addEventListener("input",()=>{dirty=true});$("lesson-form").addEventListener("submit",save);
 $("check-activity").addEventListener("click",refreshActivity);$("delete-lesson").addEventListener("click",remove);
 $("close-editor").addEventListener("click",()=>close());$("cancel-editor").addEventListener("click",()=>close());$("lesson-dialog").addEventListener("cancel",e=>{e.preventDefault();close()});
 load(true);
})();
