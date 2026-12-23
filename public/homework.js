"use strict";
(()=>{
 const $=id=>document.getElementById(id), el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=String(txt);return e};
 const labels={new:"Не начато",in_progress:"В процессе",overdue:"Просрочено",submitted:"Сдано вовремя",late:"Сдано с опозданием",draft:"Черновик",closed:"Закрыто"};
 const date=x=>x?new Date(x).toLocaleString("ru-RU"):"Без срока";
 const score=s=>s?.percent!=null?Number(s.percent).toLocaleString("ru-RU")+"% · "+s.earned+"/"+s.possible+" баллов ("+s.checked+"/"+s.total+" проверено)":"Нет проверенных баллов";
 const priority={overdue:0,in_progress:1,new:2,late:3,submitted:4,closed:5,draft:6};
 let rows=[],seq=0;
 function notice(t){$("message").textContent=t||"";$("message").hidden=!t}
 async function api(path){
   const response=await fetch("/api/homework"+path,{cache:"no-store"}), data=await response.json();
   if(!response.ok)throw Error(data.error||"Не удалось загрузить журнал.");
   return data;
 }
 function readable(q,a){
   if(!a)return "—";
   if(q.type==="order"||q.type==="gaps"){
     try{const arr=JSON.parse(a);if(Array.isArray(arr))return q.type==="order"?arr.map(i=>q.options[i]??"…").join(" "):arr.map((x,i)=>"("+(i+1)+") "+(x||"…")).join(" · ")}catch{}
   }
   if(q.type==="multi"||q.type==="match"){
     try{
       const nums=JSON.parse(a);if(Array.isArray(nums))return nums.map((n,i)=>
       (q.type==="match"?(q.left?.[i]||"")+" → ":"")+(q.options?.[n]??"—")).join("; ");
     }catch{}
   }
   return a;
 }
 async function detail(r,button,container){
   if(!container.hidden){container.hidden=true;container.replaceChildren();button.textContent="История попыток";return}
   const n=seq;button.disabled=true;
   try{
     const d=await api("/"+encodeURIComponent(r.profileId)+"/"+encodeURIComponent(r.workId));
     if(n!==seq)return;
     container.replaceChildren();
     if(!d.archives.length)container.append(el("p","muted","Предыдущих попыток пока нет."));
     for(const a of d.archives){
       const section=el("details","stack"),s=a.state,summary=el("summary","", "Попытка "+a.number+" · "+date(s.submittedAt));
       const list=el("ol","");
       d.questions.forEach((q,i)=>list.append(el("li","",q.prompt+"\nОтвет: "+readable(q,s.answers[i])+"\nБаллы: "+(s.grades[i]??"Не проверено")+" / "+q.points)));
       section.append(summary,list);
       if(s.feedback)section.append(el("p","cb-feedback",s.feedback));
       container.append(section);
     }
     container.hidden=false;button.textContent="Скрыть историю";
   }catch(e){notice(e.message)}finally{button.disabled=false}
 }
 function make(r){
   const h=r.homework,root=el("article","cb-hw-row"),a=el("div","stack"),b=el("div","stack"),c=el("div","stack"),d=el("div","stack");
   a.append(el("strong","",r.name),el("small","muted",r.group||"Без группы"));
   const link=el("a","",r.title);link.href="/work/"+encodeURIComponent(r.workId);
   if(h.status==="draft")link.href="/edit/"+encodeURIComponent(r.workId);
   b.append(link,el("small","muted",r.subject+" · "+r.questionCount+" вопросов"),el("small","muted","До: "+date(h.dueAt)));
   c.append(el("span","cb-pill "+h.status,labels[h.status]),el("small","muted","Сдано попыток: "+h.completedAttempts+"/"+h.maxAttempts),
       el("small","muted","Ответов: "+r.answered+"/"+r.questionCount));
   if(h.blocked&&h.overdue)c.append(el("small","muted","Сдача закрыта"));
   if(h.waitingForReview)c.append(el("small","muted","Ожидает проверки"));
   if(h.history.length){const last=h.history[h.history.length-1];c.append(el("small","", "Последний результат: "+score(last.score)))}
   const assign=el("a","btn secondary","Настройки");assign.href="/assignments.html?profile="+encodeURIComponent(r.profileId);
   d.append(assign);
   const archived=h.history.length-(h.status==="submitted"||h.status==="late"?1:0);
   const panel=el("div","cb-hw-detail");panel.hidden=true;
   if(archived>0){const btn=el("button","btn secondary","История попыток");btn.addEventListener("click",()=>detail(r,btn,panel));d.append(btn)}
   root.append(a,b,c,d,panel);return root;
 }
 function render(){
   const q=$("search").value.trim().toLocaleLowerCase(), status=$("status").value;
   const counts=[["К выполнению",rows.filter(r=>["new","in_progress"].includes(r.homework.status)).length],["Просрочено",rows.filter(r=>r.homework.status==="overdue").length],["Сдано",rows.filter(r=>["submitted","late"].includes(r.homework.status)).length]];
   $("kpis").replaceChildren(...counts.map(([name,n])=>{const card=el("div","surface cb-kpi");card.append(el("span","muted",name),el("strong","",n));return card}));
   const filtered=rows.filter(r=>(!status||r.homework.status===status)&&[r.name,r.group,r.title,r.subject].join(" ").toLocaleLowerCase().includes(q)).sort((a,b)=>priority[a.homework.status]-priority[b.homework.status]||(a.homework.dueAt||"Z").localeCompare(b.homework.dueAt||"Z"));
   $("rows").replaceChildren(...(filtered.length?filtered.map(make):[el("p","muted","Нет заданий по этому фильтру.")]));
 }
 async function load(){
   const n=++seq;notice("Загружаем…");$("refresh").disabled=true;
   try{const d=await api("");if(n!==seq)return;rows=d.rows;$("workspace").hidden=false;render();notice("")}
   catch(e){if(n===seq){rows=[];$("rows").replaceChildren();$("kpis").replaceChildren();$("workspace").hidden=true;notice(e.message)}}
   finally{if(n===seq)$("refresh").disabled=false}
 }
 $("status").addEventListener("change",render);$("search").addEventListener("input",render);$("refresh").addEventListener("click",load);
 load();
})();
