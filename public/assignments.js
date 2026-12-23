"use strict";
(()=>{
 const $=id=>document.getElementById(id);
 const el=(tag,cls,txt)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(txt!==undefined)x.textContent=String(txt);return x};
 const option=(t,v)=>{const x=el("option","",t);x.value=v;return x};
 let roster=[],data=null,seq=0,busy=false,editing=null;
 const initial=new URLSearchParams(location.search).get("profile");
 const labels={draft:"Черновик",active:"Активна",closed:"Завершена"};
 function notice(s){$("message").textContent=s||"";$("message").hidden=!s}
 async function api(path,method="GET",body){
   const res=await fetch("/api/"+path,{method,cache:"no-store",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
   const v=await res.json().catch(()=>null);
   if(!res.ok||!v){const e=Error(v?.error||"Не удалось связаться с платформой English with Antony.");e.status=res.status;throw e}
   return v;
 }
 function closeForm(){editing=null;$("homework-form").hidden=true}
 function edit(w){
   if(!data||busy)return;editing={pid:data.profile.id,w};
   const h=w.homework;
   $("hw-title").textContent="Домашнее задание · "+w.title;
   const date=h?.dueAt?new Date(h.dueAt):null;
   $("hw-due").value=date?new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16):"";
   $("hw-attempts").value=String(h?.maxAttempts||1);
   $("hw-attempts").disabled=w.started;$("hw-late").checked=h?.allowLate??true;
   $("hw-disable").hidden=!h||w.started;$("homework-form").hidden=false;
   $("hw-due").focus();
 }
 async function saveHomework(enabled){
   if(!editing||busy)return;const {pid,w}=editing;
   const date=$("hw-due").value?new Date($("hw-due").value):null;
   if(enabled&&date&&isNaN(date.getTime())){notice("Проверьте срок сдачи.");return}
   const payload=enabled?{enabled:true,dueAt:date?date.toISOString():null,maxAttempts:Number($("hw-attempts").value),allowLate:$("hw-late").checked}:{enabled:false};
   busy=true;$("hw-save").disabled=true;$("hw-disable").disabled=true;$("hw-cancel").disabled=true;$("profile").disabled=true;$("refresh").disabled=true;
   try{
     await api("homework/"+encodeURIComponent(pid)+"/"+encodeURIComponent(w.id),"PATCH",payload);
     closeForm();await load(pid);notice(enabled?"Домашнее задание сохранено.":"Режим домашнего задания отключён.");
   }catch(e){fail(e)}finally{busy=false;for(const id of ["hw-save","hw-disable","hw-cancel","profile","refresh"])$(id).disabled=false;render()}
 }
 function fail(e){if(e.status===401||e.status===403){closeForm();++seq;roster=[];data=null;$("workspace").hidden=true;for(const id of ["profile","assigned","available"])$(id).replaceChildren();$("cabinet-url").value="";notice("Войдите в кабинет преподавателя и откройте страницу заново.")}else notice(e.message)}
 function render(){
   if(!data)return;
   $("access").textContent=data.profile.accessEnabled?"Персональный код активен.":"Код не выдан или отключён. Выдайте код в карточке ученика.";
   $("cabinet-url").value=data.cabinetUrl||"";$("copy").disabled=!data.cabinetUrl;
   $("url-help").textContent=data.cabinetUrl?"Отправьте ссылку ученику один раз и отдельно передайте персональный код. При смене домена отправьте новую ссылку.":"Для удалённого доступа запустите ngrok или Cloudflare в основном окне English with Antony, затем нажмите «Обновить».";
   const q=$("search").value.trim().toLocaleLowerCase();
   const make=w=>{
     const r=el("div","cb-admin-row"),info=el("div","stack"),tools=el("div","row");
     const a=el("a","",w.title);a.href=(w.status==="draft"?"/edit/":"/work/")+encodeURIComponent(w.id);a.target="_blank";a.rel="noopener";
     info.append(a,el("small","muted",[w.subject,w.group,w.questions+" вопросов",labels[w.status],w.private?"Персональная":"Общая"].filter(Boolean).join(" · ")));
     if(w.assigned&&w.started)tools.append(el("span","cb-pill in_progress","Уже начата"));
     else{
       const b=el("button","btn "+(w.assigned?"secondary":"primary"),w.assigned?"Снять":"Назначить");
       b.disabled=busy;b.addEventListener("click",()=>change(w));tools.append(b);
     }
     if(w.homework){
       const h=w.homework;
       info.append(el("small","cb-hw-meta","Домашнее задание · "+(h.dueAt?"до "+new Date(h.dueAt).toLocaleString("ru-RU"):"без срока")+" · попытки "+h.completedAttempts+"/"+h.maxAttempts+(h.overdue?" · просрочено":h.late?" · с опозданием":"")));
     }
     if(w.assigned && w.status!=="closed" && (!w.started||w.homework)){
       const b=el("button","btn secondary",w.homework?"Настройки ДЗ":"Настроить ДЗ");
       b.type="button";b.disabled=busy;b.addEventListener("click",()=>edit(w));tools.append(b);
     }
     r.append(info,tools);return r;
   };
   const a=data.works.filter(w=>w.assigned),b=data.works.filter(w=>!w.assigned&&[w.title,w.group,w.subject].join(" ").toLocaleLowerCase().includes(q));
   $("assigned").replaceChildren(...(a.length?a.map(make):[el("p","muted","Пока нет назначений.")]));
   $("available").replaceChildren(...(b.length?b.map(make):[el("p","muted","Нет доступных работ. Создайте или импортируйте новую работу.")]));
 }
 async function load(pid,includeRoster=false){
   closeForm();const n=++seq;notice("Загружаем…");$("refresh").disabled=true;
   try{
     if(includeRoster){
       const c=await api("knowledge");if(n!==seq)return;roster=c.profiles;
       $("profile").replaceChildren(...roster.map(p=>option(p.name+(p.group?" · "+p.group:""),p.id)));
       pid=roster.some(p=>p.id===pid)?pid:roster[0]?.id;
       if(!pid){$("workspace").hidden=true;notice("Сначала создайте постоянный профиль ученика.");return}
       $("profile").value=pid;
     }
     if(!pid)return;
     const d=await api("assignments/"+encodeURIComponent(pid));
     if(n!==seq)return;data=d;$("workspace").hidden=false;render();notice("");
   }catch(e){if(n===seq)fail(e)}finally{if(n===seq)$("refresh").disabled=false}
 }
 async function change(w){
   if(busy||!data)return;closeForm();const pid=data.profile.id;
   if(!confirm(w.assigned?"Снять назначение? Работа останется персональной, другим ученикам доступ не откроется.":w.private?"Назначить эту работу выбранному ученику?":"Назначить работу и сделать её персональной? Общая ссылка больше не позволит гостям войти."))return;
   busy=true;render();$("profile").disabled=true;$("refresh").disabled=true;
   try{await api("assignments/"+encodeURIComponent(pid),w.assigned?"DELETE":"POST",{workId:w.id});await load(pid);notice(w.assigned?"Назначение снято.":"Работа назначена. Если она ещё черновик, опубликуйте её в редакторе.")}
   catch(e){fail(e)}finally{busy=false;$("profile").disabled=false;$("refresh").disabled=false;render()}
 }
 $("homework-form").addEventListener("submit",e=>{e.preventDefault();saveHomework(true)});
 $("hw-disable").addEventListener("click",()=>{if(confirm("Отключить режим домашнего задания?"))saveHomework(false)});
 $("hw-cancel").addEventListener("click",closeForm);
 $("profile").addEventListener("change",()=>{data=null;$("workspace").hidden=true;load($("profile").value)});
 $("search").addEventListener("input",render);
 $("refresh").addEventListener("click",()=>load($("profile").value,true));
 $("copy").addEventListener("click",async()=>{const x=$("cabinet-url");if(!x.value)return;try{await navigator.clipboard.writeText(x.value);notice("Ссылка скопирована.")}catch{x.focus();x.select();notice("Ссылка выделена — нажмите Command+C.")}});
 load(initial,true);
})();
