"use strict";
(()=>{
 const $=id=>document.getElementById(id), ids=["tasks","practice","history","progress"];
 const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=String(txt);return e};
 const fmt=n=>Number(n).toLocaleString("ru-RU",{maximumFractionDigits:2});
 const date=x=>x?new Date(x).toLocaleDateString("ru-RU"):"";
 const stateLabels={new:"Новое",in_progress:"В процессе",submitted:"Сдано",closed:"Завершено",overdue:"Просрочено",late:"Сдано с опозданием",draft:"Не опубликовано"};
 let snapshot=null,serial=0,busy=false,current="tasks";
 function notice(s){$("message").textContent=s||"";$("message").hidden=!s}
 async function api(action,method="GET",data){
   const res=await fetch("/api/cabinet/"+action,{method,cache:"no-store",headers:{"Content-Type":"application/json","ngrok-skip-browser-warning":"1"},body:data===undefined?undefined:JSON.stringify(data)});
   const b=await res.json().catch(()=>null);
   if(!res.ok||!b){const e=Error(b?.error||"Не удалось связаться с платформой English with Antony. Проверьте, открыт ли удалённый урок.");e.status=res.status;throw e}return b;
 }
 function empty(text){return el("div","surface cb-empty muted",text)}
 function loginScreen(){
   snapshot=null;$("dashboard").hidden=true;$("logout").hidden=true;$("login").hidden=false;
   $("tab-practice").textContent="Работа над ошибками";$("name").textContent=$("group").textContent="";$("cabinet-avatar").replaceChildren();
   for(const id of ["kpis","task-list","practice-list","history-list","trend","topics","subject"])$(id).replaceChildren();
   $("code").value="";$("code").type="password";$("show-code").checked=false;
 }
 function available(w){
   return w.status==="submitted" && w.canOpen && w.resultsVisible && w.score?.practiceCount>0;
 }
 function card(w,training=false){
   const root=el("article","surface cb-work"), info=el("div","stack cb-info"), head=el("div","cb-work-head");
   const h=w.homework, status=h?.status||w.status;
   head.append(el("span","cb-pill "+status,stateLabels[status]),el("small","muted",w.subject+" · "+w.questionCount+" вопросов"));
   info.append(head,el("h3","",w.title));
   if(h&&!training){
     info.append(el("strong","cb-hw-meta","Домашнее задание · "+(h.dueAt?"до "+new Date(h.dueAt).toLocaleString("ru-RU"):"без срока")));
     info.append(el("span","muted","Попытки: сдано "+h.completedAttempts+" из "+h.maxAttempts+(h.attemptNumber&&!w.submittedAt?" · текущая №"+h.attemptNumber:"")));
     if(h.overdue)info.append(el("p","muted",h.blocked?"Приём ответов закрыт. Обратитесь к преподавателю.":"Срок прошёл, но работу ещё можно сдать."));
     if(w.submittedAt&&h.completedAttempts<h.maxAttempts&&w.resultsVisible)info.append(el("small","muted","Разбор ответов откроется после последней попытки, если преподаватель разрешил показ результатов."));
     if(h.waitingForReview)info.append(el("p","muted","Дождитесь проверки перед повторной попыткой."));
     if(h.history?.length>1 || (h.history?.length&&!w.submittedAt)){
       const list=el("div","stack cb-hw-meta");
       for(const a of h.history)list.append(el("small","muted","Попытка "+a.number+" · "+date(a.submittedAt)+(a.score?.percent!=null?" · "+fmt(a.score.percent)+"%":"")));
       info.append(list);
     }
   }
   if(w.submittedAt)info.append(el("span","muted","Сдано: "+date(w.submittedAt)));
   if(w.answered!==null && w.answered!==undefined)info.append(el("span","muted","Заполнено: "+w.answered+" / "+w.questionCount));
   if(w.status==="submitted"){
     if(!w.resultsVisible)info.append(el("p","muted","Результаты пока не открыты преподавателем."));
     else if(w.score){
       const s=w.score;
       info.append(el("strong","cb-score",s.percent===null?"Ожидает проверки":fmt(s.percent)+"% · "+fmt(s.earned)+" / "+fmt(s.possible)+" проверенных баллов"));
       info.append(el("small","muted","Проверено "+s.checked+" / "+s.total));
       if(available(w))info.append(el("strong","cb-practice-count","Заданий для тренировки · "+s.practiceCount));
       else if(s.practiceCount===0&&s.checked===s.total)info.append(el("small","cb-practice-ok","Все задания выполнены верно"));
       if(!training&&w.feedback)info.append(el("p","cb-feedback",w.feedback));
     }
   }
   root.append(info);
   const actions=(h||available(w))?el("div",available(w)?"cb-hw-actions cb-train-actions":"cb-hw-actions"):root;
   if(available(w)){
     const train=el("button","btn primary",training?"Начать тренировку":"Работа над ошибками");
     train.type="button";train.disabled=busy;
     train.addEventListener("click",()=>openWork(w.id,train,null,true));
     actions.append(train);
   }
   if(w.canOpen){
     const action=el("button","btn "+(w.status==="new"||w.status==="in_progress"?"primary":"secondary"),w.status==="new"?"Начать":w.status==="in_progress"?"Продолжить":w.status==="submitted"&&w.resultsVisible?"Результаты":"Открыть");
     action.type="button";action.disabled=busy;action.addEventListener("click",()=>openWork(w.id,action));actions.append(action);
   }
   if(h?.canRetry){
     const retry=el("button","btn primary","Повторить · №"+(h.attemptNumber+1));
     retry.disabled=busy;retry.addEventListener("click",()=>{if(confirm("Начать новую попытку с чистого листа? Предыдущий результат останется в истории."))openWork(w.id,retry,h.attemptNumber)});
     actions.append(retry);
   }
   if(actions!==root)root.append(actions);
   return root;
 }
 function setTab(id){current=id;for(const x of ids){$(x).hidden=x!==id;$("tab-"+x).setAttribute("aria-pressed",String(x===id))}}
 function renderProgress(){
   if(!snapshot)return;
   const sub=$("subject").value;
   const filter=x=>!sub||x.subject===sub;
   const trend=snapshot.trend.filter(filter);
   $("trend").replaceChildren(...trend.map(x=>bar(x.title+" · "+date(x.date),x.percent,x.subject)));
   if(!trend.length)$("trend").append(el("p","muted","Пока нет полностью проверенных открытых результатов."));
   const topics=snapshot.topics.filter(filter);
   $("topics").replaceChildren(...topics.map(x=>bar(x.topic,x.percent,x.checked+" проверенных заданий"+(x.checked<3?" · мало данных":""))));
   if(!topics.length)$("topics").append(el("p","muted","Нет открытых результатов по темам."));
 }
 function bar(label,percent,description){
   const root=el("div","cb-progress-row"),head=el("div","row spread"),track=el("div","cb-track"),fill=el("div","cb-fill");
   head.append(el("span","cb-long",label),el("strong","",fmt(percent)+"%"));
   fill.style.width=Math.max(0,Math.min(100,percent))+"%";track.append(fill);
   root.append(head,track,el("small","muted",description));return root;
 }
 function render(d){
   snapshot=d;$("login").hidden=true;$("code").value="";$("dashboard").hidden=false;$("logout").hidden=false;
   $("name").textContent=d.profile.name;$("group").textContent=d.profile.group||"English with Antony";
   const photo=$("cabinet-avatar"),letter=String(d.profile.name||"?").trim().slice(0,1).toUpperCase();photo.textContent=letter;
   if(typeof d.profile.avatar==="string"&&d.profile.avatar.startsWith("data:image/png;base64,")){
     const img=el("img");img.alt="";img.src=d.profile.avatar;img.addEventListener("error",()=>{if(photo.children[0]===img)photo.textContent=letter});photo.replaceChildren(img);
   }
   const active=d.works.filter(w=>w.status==="new"||w.status==="in_progress"||w.homework?.canRetry), hist=d.works.filter(w=>w.status==="submitted"||w.status==="closed");
   const scores=hist.map(w=>w.score).filter(s=>s&&s.possible>0);
   const sum=scores.reduce((a,s)=>[a[0]+s.earned,a[1]+s.possible],[0,0]);
   $("kpis").replaceChildren(...[["К выполнению",active.filter(w=>w.status!=="submitted").length],["Сдано",hist.filter(w=>w.status==="submitted").length],["Открытые оценки",sum[1]?fmt(100*sum[0]/sum[1])+"%":"—"]].map(([k,v])=>{const x=el("div","surface cb-kpi");x.append(el("span","muted",k),el("strong","",v));return x}));
   $("task-list").replaceChildren(...(active.length?active.map(w=>card(w)):[empty("Нет активных заданий. Новые появятся здесь после публикации преподавателем.")]));
   $("history-list").replaceChildren(...(hist.length?hist.map(w=>card(w)):[empty("История пока пуста.")]));
   const ready=hist.filter(available).sort((a,b)=>Date.parse(b.submittedAt)-Date.parse(a.submittedAt));
   const total=ready.reduce((sum,w)=>sum+w.score.practiceCount,0);
   $("tab-practice").textContent="Работа над ошибками"+(total?" · "+total:"");
   let hint="Здесь появятся задания для повторения, когда ты сдашь работу и преподаватель откроет результаты.";
   const submitted=hist.filter(w=>w.status==="submitted");
   if(submitted.length){
     const notes=[];
     if(submitted.some(w=>w.score?.practiceDisabled))notes.push("Преподаватель отключил тренировку для некоторых работ.");
     if(submitted.some(w=>!w.resultsVisible))notes.push("Преподаватель ещё не открыл все результаты.");
     if(submitted.some(w=>w.resultsVisible&&w.homework&&w.homework.completedAttempts<w.homework.maxAttempts))notes.push("Для домашнего задания разбор доступен после последней попытки.");
     if(submitted.some(w=>w.score?.checked<w.score?.total))notes.push("Часть ответов ещё на проверке.");
     hint=notes.length?"Пока нет заданий для тренировки. "+notes.join(" "):"В проверенных работах нет ошибок.";
   }
   $("practice-list").replaceChildren(...(ready.length?ready.map(w=>card(w,true)):[empty(hint)]));
   const prev=$("subject").value,subjects=[...new Set([...d.trend,...d.topics].map(x=>x.subject).filter(Boolean))];
   const option=(t,v)=>{const o=el("option","",t);o.value=v;return o};
   $("subject").replaceChildren(option("Все предметы",""),...subjects.map(s=>option(s,s)));
   if(subjects.includes(prev))$("subject").value=prev;
   renderProgress();setTab(current);notice("");
 }
 async function load(){
   const seq=++serial;notice("Обновляем кабинет…");$("refresh").disabled=true;
   try{const d=await api("session");if(seq===serial)render(d)}
   catch(e){if(seq!==serial)return;if(e.status===401){loginScreen();notice("")}else {loginScreen();notice(e.message)}}
   finally{$("refresh").disabled=false}
 }
 async function openWork(id,button,attemptNumber,practice=false){
   if(busy)return;busy=true;button.disabled=true;notice("Открываем работу…");
   try{
     const r=await api(attemptNumber?"retry":"open","POST",attemptNumber?{workId:id,attemptNumber}:{workId:id});
     if(!/^\/join\/[A-Za-z0-9_-]{14}\?cabinet=1$/.test(r.url))throw Error("Неверный адрес работы.");
     location.assign(r.url+(practice?"#practice":""));
   }catch(e){if(e.status===401)loginScreen();notice(e.message)}
   finally{busy=false;button.disabled=false}
 }
 $("login-form").addEventListener("submit",async e=>{
   e.preventDefault();if(busy)return;busy=true;const seq=++serial;$("login-submit").disabled=true;notice("Входим…");
   try{const d=await api("login","POST",{profileCode:$("code").value});if(seq===serial){current="tasks";render(d)}}
   catch(e){if(seq===serial){$("code").value="";notice(e.message)}}finally{busy=false;$("login-submit").disabled=false}
 });
 $("show-code").addEventListener("change",()=>$("code").type=$("show-code").checked?"text":"password");
 $("logout").addEventListener("click",async()=>{
   if(busy)return;busy=true;++serial;$("logout").disabled=true;
   try{await api("logout","POST",{});loginScreen();notice("Вы вышли из кабинета.")}
   catch(e){notice(e.message)}finally{busy=false;$("logout").disabled=false}
 });
 $("refresh").addEventListener("click",load);
 $("subject").addEventListener("change",renderProgress);
 for(const id of ids)$("tab-"+id).addEventListener("click",()=>setTab(id));
 // A restored history-cache page must revalidate authorization before showing results.
 window.addEventListener("pagehide",()=>{++serial;loginScreen();$("login").hidden=true});
 window.addEventListener("pageshow",e=>{if(e.persisted)load()});
 load();
})();
