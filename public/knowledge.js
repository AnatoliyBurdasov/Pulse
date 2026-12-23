"use strict";
(()=>{
 const K=window.PulseKnowledge,$=id=>document.getElementById(id);
 const initialParams=new URLSearchParams(location.search),initialAttempt=initialParams.get("attempt"),initialProfile=initialParams.get("profile");
 let catalog=null,record=null,analysis=null,currentId="",sequence=0,mode="",selection=new Set(),chartPoints=[],detailKey=null,busy=false,reportBusy=false,reportContext=null,accessBusy=false,photoContext=null,photoImage=null,photoSeq=0,photoBusy=false;
 const num=n=>Number(n).toLocaleString("ru-RU",{maximumFractionDigits:2});
 const pct=v=>v==null?"—":num(v)+"%";
 const diff=v=>v==null?"—":(v>0?"+":"")+num(v)+" п.п.";
 const date=v=>v?new Date(v).toLocaleDateString("ru-RU"):"—";
 const avatar=s=>String(s||"?").trim().slice(0,1).toUpperCase();
 const states={high:"Хорошо",mid:"Закрепить",low:"Повторить",limited:"Предварительно",none:"Нет оценок"};
 function el(tag,cls,text){const x=document.createElement(tag);if(cls)x.className=cls;if(text!==undefined)x.textContent=String(text);return x}
 function drawProfileAvatar(holder,p){
   const letter=avatar(p.name);holder.textContent=letter;
   if(!p.avatarVersion)return;
   const image=el("img");image.alt="";image.src="/api/knowledge/profiles/"+encodeURIComponent(p.id)+"/avatar?v="+encodeURIComponent(p.avatarVersion);
   image.addEventListener("error",()=>{if(holder.children[0]===image)holder.textContent=letter});
   holder.replaceChildren(image);
 }
 function renderAvatar(){
   const p=record?.profile;if(!p)return;
   drawProfileAvatar($("avatar"),p);
   $("change-avatar").textContent=p.avatarVersion?"Изменить фото":"Добавить фото";
 }
 function photoNotice(msg){$("avatar-message").textContent=msg||"";$("avatar-message").hidden=!msg}
 function resetPhoto(keepContext=false){
   ++photoSeq;photoImage=null;$("avatar-file").value="";
   $("avatar-preview").hidden=true;$("avatar-current").hidden=false;$("avatar-adjust").hidden=true;
   $("avatar-save").disabled=true;
   $("avatar-zoom").value="1";$("avatar-x").value=$("avatar-y").value="50";
   if(!keepContext){photoContext=null;$("avatar-owner").textContent="";$("avatar-current").replaceChildren();photoNotice("");if($("avatar-dialog").open)$("avatar-dialog").close()}
 }
 function openAvatar(){
   if(!record||photoBusy)return;resetPhoto();
   const p=record.profile;photoContext={id:p.id,name:p.name,avatarVersion:p.avatarVersion,sequence};
   $("avatar-owner").textContent=p.name;drawProfileAvatar($("avatar-current"),p);
   $("avatar-delete").hidden=!p.avatarVersion;$("avatar-delete").disabled=false;
   $("avatar-dialog").showModal();
 }
 function drawCrop(){
   if(!photoImage)return;
   const c=$("avatar-preview"),ctx=c.getContext("2d",{willReadFrequently:true}),w=photoImage.naturalWidth,h=photoImage.naturalHeight;
   const side=Math.min(w,h)/Number($("avatar-zoom").value);
   const x=(w-side)*Number($("avatar-x").value)/100,y=(h-side)*Number($("avatar-y").value)/100;
   ctx.fillStyle="#ffffff";ctx.fillRect(0,0,192,192);ctx.drawImage(photoImage,x,y,side,side,0,0,192,192);
 }
 async function choosePhoto(){
   const file=$("avatar-file").files?.[0];if(!file||!photoContext||photoBusy)return;
   resetPhoto(true);photoNotice("");
   if(file.size>12*1024*1024 || (file.type&&!["image/jpeg","image/png","image/webp"].includes(file.type))){
     photoNotice("Выберите JPG, PNG или WebP размером до 12 МБ.");return;
   }
   const n=photoSeq;let url;
   try{
     url=URL.createObjectURL(file);const image=new Image();
     await new Promise((res,rej)=>{image.onload=res;image.onerror=rej;image.src=url});
     if(n!==photoSeq||!photoContext)return;
     const w=image.naturalWidth,h=image.naturalHeight;
     if(!w||!h||w*h>50000000)throw Error("Слишком большое изображение. Выберите фото меньшего размера.");
     photoImage=image;drawCrop();
     $("avatar-current").hidden=true;$("avatar-preview").hidden=false;$("avatar-adjust").hidden=false;$("avatar-save").disabled=false;
   }catch(e){if(n===photoSeq){photoImage=null;photoNotice(e?.message||"Не удалось открыть изображение. Выберите другое фото.")}}
   finally{if(url)URL.revokeObjectURL(url)}
 }
 function photoPayload(){
   const rgba=$("avatar-preview").getContext("2d",{willReadFrequently:true}).getImageData(0,0,192,192).data;
   let rgb="";for(let i=0;i<rgba.length;i+=4)rgb+=String.fromCharCode(rgba[i],rgba[i+1],rgba[i+2]);
   return {rgb:btoa(rgb)};
 }
 async function saveAvatar(remove=false){
   if(photoBusy||!photoContext||(!remove&&!photoImage))return;
   const ctx=photoContext;
   if(remove&&!confirm("Удалить фотографию ученика? Оценки и профиль останутся."))return;
   photoBusy=true;photoNotice(remove?"Удаляем…":"Сохраняем…");
   const controls=["avatar-save","avatar-delete","avatar-file","avatar-close","avatar-zoom","avatar-x","avatar-y"];
   controls.forEach(id=>$(id).disabled=true);
   try{
     const result=await api("/profiles/"+encodeURIComponent(ctx.id)+"/avatar",remove?"DELETE":"PATCH",remove?undefined:photoPayload());
     const cached=catalog?.profiles.find(p=>p.id===ctx.id);if(cached)cached.avatarVersion=result.avatarVersion;
     if(record?.profile.id===ctx.id&&sequence===ctx.sequence){
       record.profile.avatarVersion=result.avatarVersion;renderAvatar();searchProfiles();notice(remove?"Фото удалено.":"Фото сохранено.");
     }
     resetPhoto();
   }catch(e){if(!protect(e))photoNotice(e.message)}
   finally{photoBusy=false;controls.forEach(id=>$(id).disabled=false);$("avatar-save").disabled=!photoImage}
 }
 function button(text,cls,fn){const x=el("button",cls,text);x.type="button";x.addEventListener("click",fn);return x}
 function anchor(text,href,cls="text-btn"){const x=el("a",cls,text);x.href=href;return x}
 function option(text,value){const x=el("option","",text);x.value=value;return x}
 function notice(text){$("message").textContent=text||"";$("message").hidden=!text}
 function dialogNotice(text){$("dialog-error").textContent=text||"";$("dialog-error").hidden=!text}
 function protect(e){
   if(e.status===401||e.status===403){
    ++sequence;currentId="";catalog=record=analysis=null;selection.clear();chartPoints=[];clearAccess();resetPhoto();
    resetRoster();sections=[];collapsed.clear();searchClosed.clear();
    $("roster-group").replaceChildren();$("roster-hints").replaceChildren();
    $("profile-list").replaceChildren();$("profile-view").hidden=true;$("workspace").hidden=true;
    for(const id of ["attempt-list","kpis","trend","topic-rows","history-rows","topic-detail","subject","trend-topic"])$(id).replaceChildren();
    for(const id of ["profile-name","profile-group","avatar","profile-input-name","profile-input-group","profile-search","attempt-search","reopened-note"]){$(id).textContent="";if("value" in $(id))$(id).value=""}
    $("unlinked-count").textContent="";
    if($("profile-dialog").open)$("profile-dialog").close();
    if($("report-dialog").open)$("report-dialog").close();
    $("report-comment").value="";$("report-profile").textContent="";$("report-group").replaceChildren();$("report-subject").replaceChildren();$("report-message").textContent="";reportContext=null;
    $("message").replaceChildren(el("span","","Кабинет недоступен. "),anchor("Войти в English with Antony","/"));
    $("message").hidden=false;
    return true;
   }
   return false;
 }
 async function api(path,method="GET",data){
   const response=await fetch("/api/knowledge"+path,{method,cache:"no-store",
      headers:{"Content-Type":"application/json"},body:data===undefined?undefined:JSON.stringify(data)});
   const body=await response.json().catch(()=>null);
   if(!response.ok||!body){const e=Error(body?.error||"Не удалось связаться с локальным сервером.");e.status=response.status;throw e}
   return body;
 }
 let archivedRows=[],dragged=null,operation=null,highlight=null,rgTimer=null;
 function resetRoster(){
   archivedRows=[];stopDrag();operation=null;
   if($("rg-dialog").open)$("rg-dialog").close();
   $("rg-fields").replaceChildren();$("rg-message").textContent="";$("rg-note").textContent="";$("rg-error").textContent="";
 }
 function rgNotice(text){
   const box=$("rg-message");box.textContent=text;box.hidden=!text;
   clearTimeout(rgTimer);rgTimer=setTimeout(()=>box.hidden=true,5500);
 }
 function rosterDialog(title,note,label,run,danger=false){
   if(busy)return;
   operation=run;
   $("rg-title").textContent=title;$("rg-note").textContent=note;
   $("rg-error").hidden=true;$("rg-fields").replaceChildren();
   const btn=$("rg-submit");btn.textContent=label;btn.hidden=!label;
   btn.className="btn "+(danger?"rg-danger":"primary");
   $("rg-dialog").showModal();
   return $("rg-fields");
 }
 async function performRoster(op,p,extra={},done=""){
   if(busy)return;
   busy=true;$("rg-submit").disabled=true;
   try{
     const result=await api("/roster","POST",{op,...(p?{id:p.id,name:p.name,previousGroup:p.group}:{}),...extra});
     if($("rg-dialog").open)$("rg-dialog").close();
     $("roster-group").value="";$("profile-search").value="";searchClosed.clear();
     const key=groupKey(result.label||extra.label||p?.group);
     collapsed.delete(key);
     const id=op==="move"||op==="restore"?p.id:currentId===p?.id?"":currentId;
     await refresh(id);
     if(!catalog)return;
     rgNotice(done);
     requestAnimationFrame(()=>{
       if(op==="create"){
         const next=[...$("profile-list").children].find(n=>n.rosterKey===key);
         if(next)$("profile-list").scrollTop+=next.getBoundingClientRect().top-$("profile-list").getBoundingClientRect().top;
       }else revealSelected();
     });
   }catch(e){
     if(protect(e))return;
     if($("rg-dialog").open){$("rg-error").textContent=e.message;$("rg-error").hidden=false}
     else rgNotice(e.message);
   }finally{busy=false;$("rg-submit").disabled=false}
 }
 function newGroup(){
   const name=el("input");name.placeholder="Например, Kids 2";name.required=true;name.maxLength=160;name.id="rg-name";name.setAttribute("aria-label","Название группы");
   rosterDialog("Создать группу","Введите название. Затем перетащите в группу учеников из списка.","Создать группу",()=>performRoster("create",null,{label:name.value.trim()},"Группа создана." )).append(name);
   name.focus();
 }
 function moveCard(p,label){
   if(groupKey(p.group)===groupKey(label))return;
   return performRoster("move",p,{label},p.name+" → "+(label||"Без группы"));
 }
 function picker(p){
   if(busy)return;
   const box=el("select");box.id="rg-target";box.setAttribute("aria-label","Новая группа");
   const targets=sections.filter(g=>g.key!=="none"&&g.key!==groupKey(p.group));
   if(p.group)targets.push({label:"Без группы",key:"none"});
   box.append(option("Выберите группу","-"),...targets.map(g=>option(g.label,g.key)));
   const fields=rosterDialog("Переместить ученика",p.name+" · "+(p.group||"Без группы"),"Переместить",()=>{
     const g=targets.find(t=>t.key===box.value);
     if(g)return moveCard(p,g.key==="none"?"":g.label);
     $("rg-error").textContent="Выберите группу.";$("rg-error").hidden=false;
   });
   fields.append(box);box.focus();
 }
 function removeCard(profile){
   if(busy)return;
   const p=catalog.profiles.find(p=>p.id===profile.id);
   if(!p)return;
   const linked=p.count||catalog.protected?.includes(p.id);
   const desc=p.name+" · "+(p.group||"Без группы")+" · работ в карточке "+p.count+". ";
   rosterDialog(linked?"Убрать карточку в архив?":"Удалить карточку?",
     desc+(linked?"Есть связанные данные. Карточка исчезнет из списка «Динамика знаний». Результаты, оплаты, назначения и доступ ученика сохранятся. Вернуть карточку можно из архива.":"Карточка, фото и персональный код будут удалены навсегда. Отменить это действие нельзя."),
     linked?"В архив":"Удалить навсегда",()=>performRoster(linked?"archive":"remove",p,{confirm:true},linked?"Карточка в архиве.":"Карточка удалена."),!linked);
 }
 function archiveList(){
   const fields=rosterDialog("Архив карточек","Выберите ученика, чтобы вернуть его в список.","",null);
   for(const p of archivedRows){
     const row=el("div","rg-archived");
     row.append(el("span","",p.name+" · "+(p.group||"Без группы")+" · работ "+p.count),button("Вернуть","btn secondary small",()=>performRoster("restore",p,{},"Карточка восстановлена.")));
     fields.append(row);
   }
 }
 function stopDrag(){
   dragged=null;highlight?.classList.remove("rg-over");highlight=null;
 }
 function draggableRow(b,p){
   const row=el("div","rg-row");
   const grip=button("","rg-grip",()=>picker(p));
   grip.title="Переместить в группу";grip.setAttribute("aria-label","Переместить · "+p.name);
   row.draggable=true;
   row.addEventListener("dragstart",e=>{
     if(busy){e.preventDefault();return}
     dragged=p;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","Pulse");
   });
   row.addEventListener("dragend",stopDrag);
   row.append(b,grip);return row;
 }
 function dropZone(section,members,g){
   section.rosterKey=g.key;
   if(!g.members.length){
     const empty=el("div","rg-empty");
     empty.append(el("span","","Перетащите ученика сюда"),button("Удалить","text-btn",()=>rosterDialog("Удалить пустую группу?",g.label,"Удалить группу",()=>performRoster("drop",null,{label:g.label},"Группа удалена."),true)));
     members.append(empty);
   }
   section.addEventListener("dragover",e=>{
     if(!dragged)return;
     e.preventDefault();
     const list=$("profile-list"),rect=list.getBoundingClientRect();
     if(e.clientY>rect.bottom-34)list.scrollTop+=22;
     if(e.clientY<rect.top+34)list.scrollTop-=22;
     const same=g.key===groupKey(dragged.group);
     e.dataTransfer.dropEffect=same?"none":"move";
     if(highlight!==section){highlight?.classList.remove("rg-over");highlight=section}
     section.classList.toggle("rg-over",!same);
   });
   section.addEventListener("dragleave",e=>{if(!section.contains(e.relatedTarget))section.classList.remove("rg-over")});
   section.addEventListener("drop",e=>{
     if(!dragged)return;
     e.preventDefault();const p=dragged;stopDrag();
     moveCard(p,g.key==="none"?"":g.label);
   });
 }
 $("rg-add").addEventListener("click",()=>{if(!busy)newGroup()});
 $("rg-form").addEventListener("submit",e=>{e.preventDefault();if(!busy)operation?.()});
 $("rg-dialog").addEventListener("cancel",e=>{if(busy)e.preventDefault()});
 $("rg-cancel").addEventListener("click",()=>{if(!busy)$("rg-dialog").close()});
 $("rg-archive").addEventListener("click",()=>{if(!busy)archiveList()});
 $("rg-remove").addEventListener("click",()=>{if(record)removeCard(record.profile)});

 const collapsed=new Set(),searchClosed=new Set();
 let sections=[];
 const groupKey=label=>K.norm(label)?"g:"+K.norm(label):"none";
 const byName=(a,b)=>a.localeCompare(b,"ru",{numeric:true,sensitivity:"base"});
 function groupProfiles(){
   const map=new Map();
   for(const label of catalog.rosterGroups||[]){
     const key=groupKey(label);map.set(key,{key,label,members:[],explicit:true});
   }
   $("rg-archive").hidden=!archivedRows.length;
   $("rg-archive").textContent="Архив карточек · "+archivedRows.length;
   for(const p of catalog.profiles){
     const key=groupKey(p.group);
     let g=map.get(key);
     if(!g){g={key,label:p.group||"Без группы",members:[]};map.set(key,g)}
     // Prefer natural spelling when a label also exists entirely in capitals.
     if(!g.explicit&&p.group&&g.label===g.label.toUpperCase()&&p.group!==p.group.toUpperCase())g.label=p.group;
     g.members.push(p);
   }
   sections=[...map.values()].sort((a,b)=>a.key==="none"?1:b.key==="none"?-1:byName(a.label,b.label));
   const used=[];
   for(const g of sections){
     g.members.sort((a,b)=>byName(a.name,b.name));
     let h=0;
     for(const c of K.norm(g.label))h=(h*31+c.codePointAt(0)*137)%360;
     for(let n=0;n<24&&used.some(x=>Math.min(Math.abs(h-x),360-Math.abs(h-x))<Math.min(38,190/(used.length+1)));n++)h=(h+137)%360;
     used.push(h);g.hue=h;
   }
   const box=$("roster-group"),saved=box.value;
   box.replaceChildren(option("Все группы · "+catalog.profiles.length,""),...sections.map(g=>option(g.label+" · "+g.members.length,g.key)));
   box.value=map.has(saved)?saved:"";
   box.disabled=!sections.length;
   $("roster-hints").replaceChildren(...sections.filter(g=>g.key!=="none").map(g=>option(g.label,g.label)));
 }
 function tint(node,g){
   node.setAttribute("style","--roster-h:"+g.hue+";--roster-s:"+(g.key==="none"?"12%":"68%"));
 }
 function profileRow(p){
   const b=button("","profile-option"+(p.id===currentId?" selected":""),()=>openProfile(p.id));
   b.setAttribute("aria-pressed",String(p.id===currentId));
   const n=p.count||0;
   const suffix=n%100>=11&&n%100<=14?"работ":n%10===1?"работа":[2,3,4].includes(n%10)?"работы":"работ";
   const textBox=el("span","profile-text");
   textBox.append(el("strong","",p.name),el("small","",n+" "+suffix+(p.accessEnabled?" · код выдан":"")));
   const photo=el("span","profile-avatar");drawProfileAvatar(photo,p);b.append(photo,textBox);
   return draggableRow(b,p);
 }
 function searchProfiles(){
   if(!catalog)return;
   const q=K.norm($("profile-search").value),filter=$("roster-group").value;
   const list=$("profile-list"),before=list.scrollTop||0,blocks=[];
   for(const [i,g] of sections.entries()){
     if(filter&&filter!==g.key)continue;
     const matches=g.members.filter(p=>K.norm(p.name+" "+g.label).includes(q));
     if(!matches.length&&(g.members.length||!K.norm(g.label).includes(q)))continue;
     const section=el("section","roster-section");
     tint(section,g);
     const members=el("div","roster-members");
     members.id="roster-members-"+i;
     const folded=q?searchClosed:collapsed;
     const heading=button("","roster-toggle",()=>{
       if(folded.has(g.key))folded.delete(g.key);else folded.add(g.key);
       update();
     });
     heading.setAttribute("aria-controls",members.id);
     heading.append(el("span","roster-dot"),el("span","roster-label",g.label),
       el("span","roster-count",matches.length===g.members.length?matches.length:matches.length+" / "+g.members.length),
       el("span","roster-arrow"));
     members.append(...matches.map(profileRow));
     function update(){
       members.hidden=folded.has(g.key);
       heading.setAttribute("aria-expanded",String(!members.hidden));
     }
     update();
     dropZone(section,members,g);section.append(heading,members);blocks.push(section);
   }
   list.replaceChildren(...blocks);
   list.scrollTop=before;
   if(!blocks.length)list.append(el("p","profile-list-empty",catalog.profiles.length?"Ничего не найдено.":"Пока нет карточек."));
   $("unlinked-count").textContent="Непривязанных сданных работ · "+catalog.attempts.filter(a=>!a.profileId&&a.submittedAt).length;
 }
 function revealSelected(){
   const list=$("profile-list"),row=list.querySelector?.(".profile-option.selected");
   if(!row)return;
   const area=list.getBoundingClientRect(),rect=row.getBoundingClientRect();
   const head=row.closest("section").querySelector(".roster-toggle").offsetHeight;
   if(rect.top<area.top+head)list.scrollTop+=rect.top-area.top-head;
   else if(rect.bottom>area.bottom)list.scrollTop+=rect.bottom-area.bottom;
 }
 function filterRoster(){
   const key=$("roster-group").value;
   $("profile-search").value="";
   searchClosed.clear();collapsed.delete(key);
   $("profile-list").scrollTop=0;
   searchProfiles();
   const target=sections.find(g=>g.key===key);
   if(target&&!target.members.length){currentId="";record=analysis=null;++sequence;clearAccess();$("profile-view").hidden=true;$("empty").hidden=false;$("refresh").disabled=false;notice("");return}
   if(target&&!target.members.some(p=>p.id===currentId))return openProfile(target.members[0].id);
   revealSelected();
 }
 async function refresh(id=currentId,preferAttempt=false){
   const seq=++sequence;clearAccess();resetPhoto();
   notice("Загружаем актуальные результаты…");$("refresh").disabled=true;
   $("profile-view").hidden=true;$("empty").hidden=true;
   try {
     const next=await api("");
     if(seq!==sequence)return;
     archivedRows=next.profiles.filter(p=>next.archived?.includes(p.id));catalog={...next,profiles:next.profiles.filter(p=>!next.archived?.includes(p.id))};$("workspace").hidden=false;
     const pre=preferAttempt&&catalog.attempts.find(a=>a.id===initialAttempt);
     currentId=catalog.profiles.some(p=>p.id===id)?id:pre?.profileId||(preferAttempt&&catalog.profiles.some(p=>p.id===initialProfile)?initialProfile:"");
     record=null;analysis=null;detailKey=null;chartPoints=[];
     groupProfiles();
     const box=$("roster-group");
     if(!currentId&&catalog.profiles.length&&!pre)currentId=(sections.find(g=>g.key===box.value)||sections.find(g=>g.members.length))?.members[0]?.id||"";
     const picked=catalog.profiles.find(p=>p.id===currentId);
     if(picked&&box.value&&box.value!==groupKey(picked.group))box.value="";
     if(picked&&preferAttempt)collapsed.delete(groupKey(picked.group));
     searchProfiles();
     if(picked&&preferAttempt)requestAnimationFrame(revealSelected);
     if(currentId){
       const fresh=await api("/profiles/"+encodeURIComponent(currentId));
       if(seq!==sequence)return;
       record=fresh;renderProfile();
     }else{
       $("profile-view").hidden=true;$("empty").hidden=false;
     }
     notice("");
     if(pre&&!pre.profileId){
       const matches=catalog.profiles.filter(p=>K.norm(p.name)===K.norm(pre.name)&&K.norm(p.group)===K.norm(pre.group));
       if(matches.length){
         notice("Результат ещё не привязан. Найдена карточка с таким именем и группой — выберите её и привяжите результат вручную.");
       }else openDialog("create",pre);
     }
   }catch(e){if(seq===sequence&&!protect(e)){notice(e.message);$("profile-view").hidden=true;record=null;analysis=null}}
   finally{if(seq===sequence)$("refresh").disabled=false;else if(!catalog)$("refresh").disabled=false}
 }
 async function openProfile(id){
   if(currentId===id&&record)return;
   await refresh(id);
 }
 function renderProfile(){
   $("empty").hidden=true;$("profile-view").hidden=false;
   const p=record.profile;renderAccess();
   if($("cabinet-assign-link"))$("cabinet-assign-link").href="/assignments.html?profile="+encodeURIComponent(p.id);
   $("profile-name").textContent=p.name;$("profile-group").textContent=p.group||"Без группы";
   const group=sections.find(g=>g.key===groupKey(p.group));if(group)tint($("profile-group"),group);
   renderAvatar();
   const subjects=K.subjects(record.history),prev=$("subject").value;
   $("subject").replaceChildren(...subjects.map(s=>option(s.name,s.key)));
   if(subjects.some(s=>s.key===prev))$("subject").value=prev;
   $("subject").disabled=!subjects.length;
   const count=record.history.filter(a=>!a.submittedAt).length;
   $("reopened-note").textContent=count?count+" работ(а) сейчас открыта повторно и временно не включена в расчёт.":"";
   renderReport();
 }
 function clearAccess(){$("access-code").value="";$("access-code-box").hidden=true}
 function renderAccess(){
   const p=record?.profile;
   $("access-status").textContent=p?.accessEnabled?"Код активен · выдан "+date(p.accessIssuedAt):"Код ещё не выдан или отключён.";
   $("issue-access").textContent=p?.accessEnabled?"Перевыпустить код":"Выдать код";
   $("issue-access").disabled=accessBusy||!p;
   $("revoke-access").hidden=!p?.accessEnabled;$("revoke-access").disabled=accessBusy||!p;
 }
 async function manageAccess(revoke=false){
   if(!record||accessBusy)return;
   const pid=currentId,seq=sequence,active=record.profile.accessEnabled;
   if((revoke||active)&&!confirm(revoke?"Отключить персональный код? Сеансы ученика завершатся, результаты сохранятся.":"Перевыпустить код? Старый перестанет работать, сеансы ученика завершатся."))return;
   accessBusy=true;clearAccess();renderAccess();
   try{
     const r=await api("/profiles/"+encodeURIComponent(pid)+"/access",revoke?"DELETE":"POST",{confirm:true});
     const cached=catalog?.profiles.find(p=>p.id===pid);if(cached)cached.accessEnabled=!revoke;
     if(pid!==currentId||seq!==sequence||!record)return;
     record.profile.accessEnabled=!revoke;record.profile.accessIssuedAt=revoke?null:r.issuedAt;
     if(!revoke){$("access-code").value=r.code;$("access-code-box").hidden=false;notice("Новый код выдан. Скопируйте его и передайте ученику лично.")}
     else notice("Код отключён. Результаты и история сохранены.");
     searchProfiles();
   }catch(e){if(!protect(e)&&pid===currentId&&seq===sequence)notice(e.message)}
   finally{accessBusy=false;if(record)renderAccess()}
 }
 async function copyAccess(){
   const input=$("access-code");if(!input.value)return;
   try{await navigator.clipboard.writeText(input.value);notice("Код скопирован. Передайте его только этому ученику.")}
   catch{input.focus();input.select();notice("Код выделен. Скопируйте его клавишами Command+C или Ctrl+C.")}
 }
 function scoreCell(score){
   const td=el("td"),bar=el("div","knowledge-bar"),fill=el("i");
   td.append(el("span","knowledge-score",pct(score.percent)),el("small","",num(score.earned)+" / "+num(score.possible)+" балл."));
   fill.style.width=(score.percent??0)+"%";bar.append(fill);td.append(bar);return td;
 }
 function deltaCell(c){
   const td=el("td");td.append(el("strong","knowledge-delta "+(c?(c.delta>0?"positive":c.delta<0?"negative":""):""),diff(c?.delta)));
   if(c)td.append(el("small","",c.overlap?c.overlap+" из "+c.latestDistinct+" вопросов повторяются":"Без совпавших вопросов"));
   else td.append(el("small","","Недостаточно сравнимых данных"));
   return td;
 }
 function emptyRow(body,cols,text){const tr=el("tr"),td=el("td","",text);td.colSpan=cols;tr.append(td);body.append(tr)}
 function renderReport(){
   if(!record)return;
   analysis=K.analyze(record.history,{subject:$("subject").value,days:$("period").value});
   $("adaptive-link").href="/adaptive.html?profile="+encodeURIComponent(currentId)+"&subject="+encodeURIComponent($("subject").value)+"&days="+encodeURIComponent($("period").value);
   const o=analysis.overall;
   const metrics=[["Тестирований",analysis.testCount,"Сданные и привязанные работы"],
     ["Результат за период",pct(o.percent),num(o.earned)+" / "+num(o.possible)+" оценённых баллов"],
     ["Проверено",o.checked+" / "+o.total,o.distinct+" разных проверенных вопросов"],
     ["Темы для повторения",analysis.topics.filter(t=>t.band==="low").length,"По последнему достаточному тесту"]];
   $("kpis").replaceChildren(...metrics.map(([title,value,hint])=>{
     const n=el("div","surface knowledge-kpi");n.append(el("span","muted",title),el("strong","",value),el("small","",hint));return n;
   }));
   const prev=$("trend-topic").value;
   $("trend-topic").replaceChildren(option("Общий результат","*"),...analysis.topics.map(t=>option(t.name,t.key)));
   if(prev==="*"||analysis.topics.some(t=>t.key===prev))$("trend-topic").value=prev;
   const tbody=$("topic-rows");tbody.replaceChildren();
   for(const t of analysis.topics){
     const row=el("tr"),title=el("td"),checked=el("td"),recommend=el("td");
     title.append(button(t.name,"topic-link",()=>{detailKey=t.key;$("trend-topic").value=t.key;renderTrend();renderDetail();$("topic-detail").scrollIntoView({block:"nearest"})}),
       el("small","",t.points.length+" работ · "+t.score.distinct+" разных вопросов"));
     checked.append(el("strong","",t.score.checked+" / "+t.score.total),el("small","",t.repeatErrors+" повторных ошибок"));
     recommend.append(el("span","pill "+t.band,t.key?states[t.band]:"Не размечено"));
     if(t.band==="limited")recommend.append(el("small","","Нужно больше проверенных данных"));
     row.append(title,scoreCell(t.score),scoreCell(t.last.score),deltaCell(t.comparison),checked,recommend);tbody.append(row);
   }
   if(!analysis.topics.length)emptyRow(tbody,6,"Нет сданных работ в выбранном периоде.");
   const history=$("history-rows");history.replaceChildren();
   for(const h of [...analysis.history].reverse()){
     const row=el("tr"),name=el("td"),actions=el("td"),checked=el("td","",h.score.checked+" / "+h.score.total);
     name.append(el("strong","",h.title),el("small","",date(h.submittedAt)+" · "+h.name+(h.group?" · "+h.group:"")));
     if(h.control){
       const x=h.control;
       const minutes=ms=>Math.floor(ms/60000)+":"+String(Math.floor(ms/1000)%60).padStart(2,"0");
       const summary=el("details","rg-summary");
       summary.append(el("summary","",x.exits||x.copy||x.paste||x.full||x.blur?"Контроль · есть события":"Контроль · нет событий"),
       el("small","","Длительность · "+minutes(x.duration)+(x.tabs?" · Выходы · "+x.exits+" · Вне теста · "+minutes(x.away)+" · Потеря фокуса · "+x.blur:"")),
       el("small","","Копирование · "+x.copy+" · Вставка · "+x.paste+" · Выход из полного экрана · "+x.full),
       el("small","","События сами по себе ничего не доказывают. При необходимости обсудите ответы устно."));
       name.append(summary);
     }
     actions.append(anchor("Ответы","/work/"+encodeURIComponent(h.workId)+"?student="+encodeURIComponent(h.id)),
       el("span",""," · "),h.authenticated?el("span","muted","По коду"):button("Отвязать","text-btn",()=>detach(h)));
     if(!h.score.full)checked.append(el("small","","Не всё проверено"));
     row.append(name,scoreCell(h.score),checked,actions);history.append(row);
   }
   for(const a of record.history.filter(a=>!a.submittedAt)){
     const row=el("tr"),n=el("td"),act=el("td");
     n.append(el("strong","",a.title),el("small","","Открыта повторно · "+a.name));
     act.append(a.authenticated?el("span","muted","По коду"):button("Отвязать","text-btn",()=>detach(a)));row.append(n,el("td","","—"),el("td","","—"),act);history.append(row);
   }
   if(!history.children.length)emptyRow(history,4,"Нет связанных результатов.");
   $("export").disabled=!analysis.testCount;
   if(!analysis.topics.some(t=>t.key===detailKey))detailKey=null;
   renderTrend();renderDetail();
 }
 function trendSet(){
   const key=$("trend-topic").value;
   const t=analysis.topics.find(t=>t.key===key);
   return key==="*"||!t?{name:"Общий результат",points:analysis.history,comparison:analysis.allComparison}:{name:t.name,points:t.points,comparison:t.comparison};
 }
 function renderTrend(){
   const box=$("trend");box.replaceChildren();chartPoints=[];
   if(!analysis)return;
   const t=trendSet();chartPoints=t.points;
   if(!t.points.length||!t.points.some(p=>p.score.percent!==null)){
     box.append(el("p","muted","Нет проверенных результатов для графика."));return;
   }
   const label=el("div","trend-labels");
   label.append(el("strong","",t.name),el("span","knowledge-delta "+(t.comparison?(t.comparison.delta>=0?"positive":"negative"):""),t.comparison?"Первый → последний: "+diff(t.comparison.delta):"Изменение пока не рассчитано"));
   const canvas=el("canvas","trend-chart");canvas.id="trend-canvas";canvas.setAttribute("role","img");canvas.setAttribute("aria-label","График процентов по порядку сдачи, подробные значения ниже");
   const dates=el("div","trend-labels");dates.append(el("span","",date(t.points[0].submittedAt)),el("span","","Порядок сдачи работ"),el("span","",date(t.points[t.points.length-1].submittedAt)));
   box.append(label,canvas,dates);
   if(t.comparison&&t.comparison.overlap)box.append(el("p","hint",t.comparison.overlap+" из "+t.comparison.latestDistinct+" проверенных вопросов последней работы уже встречались в первой."));
   const list=el("div","trend-points");
   if(t.points.length>8)list.append(el("small","muted","Последние 8 точек; полная история — ниже."));
   for(const h of t.points.slice(-8)){
     const row=el("div","trend-row"),bar=el("div","knowledge-bar"),fill=el("i");
     fill.style.width=(h.score.percent??0)+"%";bar.append(fill);
     row.append(el("span","",date(h.submittedAt)+" · "+h.title+(h.score.full?"":" (не всё проверено)")),bar,el("strong","",pct(h.score.percent)));list.append(row);
   }
   box.append(list);requestAnimationFrame(drawChart);
 }
 function drawChart(){
   const canvas=$("trend-canvas");if(!canvas||!chartPoints.length)return;
   const width=Math.round(canvas.clientWidth),height=Math.round(canvas.clientHeight);
   if(width<80||height<80)return;
   const dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=width*dpr;canvas.height=height*dpr;
   const ctx=canvas.getContext("2d");if(!ctx)return;
   ctx.scale(dpr,dpr);const pad={l:34,r:17,t:14,b:15},w=width-pad.l-pad.r,h=height-pad.t-pad.b;
   ctx.font="11px Inter, sans-serif";ctx.textAlign="right";ctx.textBaseline="middle";
   for(let i=0;i<=4;i++){const p=i*25,y=pad.t+h*(1-p/100);ctx.strokeStyle="#e2e7ef";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(width-pad.r,y);ctx.stroke();ctx.fillStyle="#68758a";ctx.fillText(p+"%",pad.l-6,y);}
   const x=i=>pad.l+(chartPoints.length===1?w/2:i*w/(chartPoints.length-1)),y=p=>pad.t+h*(1-p/100);
   ctx.strokeStyle="#305bed";ctx.lineWidth=2.4;ctx.beginPath();let pen=false;
   for(let i=0;i<chartPoints.length;i++){const p=chartPoints[i].score.percent;if(p===null){pen=false;continue}if(pen)ctx.lineTo(x(i),y(p));else ctx.moveTo(x(i),y(p));pen=true}ctx.stroke();
   for(let i=0;i<chartPoints.length;i++){const s=chartPoints[i].score;if(s.percent===null)continue;ctx.beginPath();ctx.arc(x(i),y(s.percent),chartPoints.length>35?2.5:4,0,2*Math.PI);ctx.fillStyle=s.full?"#305bed":"#e39239";ctx.fill();ctx.strokeStyle="#fff";ctx.lineWidth=1;ctx.stroke()}
 }
 function renderDetail(){
   const box=$("topic-detail"),t=analysis?.topics.find(t=>t.key===detailKey);
   box.replaceChildren();box.hidden=!t;
   if(!t)return;
   const head=el("div","row spread");head.append(el("h3","",t.name),button("Закрыть","text-btn",()=>{detailKey=null;renderDetail()}));box.append(head);
   box.append(el("p","","Последняя работа: "+date(t.last.submittedAt)+" · "+pct(t.last.score.percent)+". Проверено "+t.last.score.checked+" из "+t.last.score.total+"."));
   box.append(el("p","hint","Повторных ошибок: "+t.repeatErrors+" (одинаковый вопрос оценён ниже максимума в двух или более работах)."));
   const levels=Object.entries(t.score.difficulty).map(([k,v])=>k+": "+v).join(" · ");
   if(levels)box.append(el("p","hint","Сложность проверенных заданий: "+levels+". Сложность не изменяет баллы."));
   const list=el("div","stack");
   for(const p of [...t.points].reverse()){
     const row=el("div","row spread");row.append(el("span","",date(p.submittedAt)+" · "+p.title+" · "+pct(p.score.percent)),anchor("Аналитика","/analytics.html?work="+encodeURIComponent(p.workId)+"&student="+encodeURIComponent(p.id)));list.append(row);
   }
   box.append(list);
 }
 function searchable(a){return K.norm([a.name,a.title,a.group,a.subject].join(" "))}
 function available(){return catalog?.attempts.filter(a=>!a.profileId&&a.submittedAt)||[]}
 function renderAttempts(){
   const q=K.norm($("attempt-search").value),items=available().filter(a=>searchable(a).includes(q));
   $("attempt-list").replaceChildren(...items.map(a=>{
     const label=el("label","attempt-entry"),check=el("input");check.type="checkbox";check.checked=selection.has(a.id);check.value=a.id;
     check.addEventListener("change",()=>{
       if(check.checked){
         selection.add(a.id);
         if(mode==="create"&&!$("profile-input-name").value.trim()){$("profile-input-name").value=a.name;$("profile-input-group").value=a.group}
       }else selection.delete(a.id);
       renderSelection();
     });
     const desc=el("span");desc.append(el("strong","",a.name),el("span","",a.title),el("small","",date(a.submittedAt)+" · "+(a.group||"Без группы")+" · "+(a.subject||"Без предмета")));
     label.append(check,desc);return label;
   }));
   if(!items.length)$("attempt-list").append(el("p","profile-list-empty","Нет непривязанных сданных работ по этому поиску."));
   renderSelection();
 }
 function renderSelection(){$("selection-count").textContent="Выбрано результатов: "+selection.size}
 function openDialog(kind,pre){
   if(!catalog||busy||(kind!=="create"&&!record))return;
   mode=kind;selection=new Set();
   $("dialog-title").textContent=kind==="link"?"Привязать результаты":kind==="edit"?"Изменить карточку":"Новая карточка ученика";
   $("profile-fields").hidden=kind==="link";$("link-fields").hidden=kind==="edit";
   $("profile-input-name").value=kind==="create"?(pre?.name||""):(record?.profile.name||"");
   $("profile-input-group").value=kind==="create"?(pre?.group??sections.find(g=>g.key!=="none"&&g.key===$("roster-group").value)?.label??""):(record?.profile.group||"");
   $("attempt-search").value=pre?.name||(kind==="link"?record.profile.name:"");
   if(pre&&!pre.profileId&&pre.submittedAt)selection.add(pre.id);
   $("delete-profile").hidden=kind!=="edit";$("delete-profile").textContent="Удалить карточку";
   $("save-profile").textContent=kind==="link"?"Привязать выбранные":"Сохранить карточку";
   dialogNotice("");renderAttempts();$("profile-dialog").showModal();
 }
 function suggest(){
   const n=K.norm($("profile-input-name").value),g=K.norm($("profile-input-group").value);
   if(!n){dialogNotice("Сначала введите имя ученика.");return}
   const matches=available().filter(a=>K.norm(a.name)===n&&K.norm(a.group)===g);
   if(!matches.length){dialogNotice("Точных совпадений имени и группы нет. Выберите работы вручную.");return}
   $("attempt-search").value="";for(const a of matches)selection.add(a.id);
   dialogNotice("Предложено "+matches.length+" совпадений. Проверьте каждый результат перед сохранением.");renderAttempts();
 }
 async function save(e){
   e.preventDefault();if(busy)return;
   dialogNotice("");
   const data={name:$("profile-input-name").value.trim(),group:$("profile-input-group").value.trim()};
   if(mode!=="link"&&!data.name){dialogNotice("Введите имя ученика.");return}
   if(mode==="link"&&!selection.size){dialogNotice("Выберите хотя бы одну работу.");return}
   busy=true;$("save-profile").disabled=true;
   const current=currentId;
   try{
     let id=current;
     if(mode==="create")id=(await api("/profiles","POST",{...data,attemptIds:[...selection]})).id;
     else if(mode==="edit")await api("/profiles/"+current,"PATCH",data);
     else await api("/profiles/"+current+"/link","POST",{attemptIds:[...selection]});
     if(mode!=="link"){
       const key=groupKey(data.group);
       if($("roster-group").value&&$("roster-group").value!==key)$("roster-group").value="";
       $("profile-search").value="";collapsed.delete(key);searchClosed.clear();
     }
     $("profile-dialog").close();await refresh(id);
     if(currentId===id)requestAnimationFrame(revealSelected);
   }catch(e){if(!protect(e))dialogNotice(e.message)}
   finally{busy=false;$("save-profile").disabled=false}
 }
 async function detach(a){
   if(!confirm("Отвязать результат «"+a.title+"»? Работа и баллы сохранятся."))return;
   try{await api("/profiles/"+currentId+"/unlink","POST",{attemptIds:[a.id]});await refresh(currentId)}
   catch(e){if(!protect(e))notice(e.message)}
 }
 function remove(){
   if(!busy&&record){$("profile-dialog").close();removeCard(record.profile)}
 }
 function csv(rows){
   return "\uFEFF"+rows.map(r=>r.map(v=>{
     let s=String(v??"");if(typeof v==="string"&&/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;
     return '"'+s.replace(/"/g,'""')+'"';
   }).join(";")).join("\r\n")
 }
 function download(){
   if(!analysis||!record)return;
   const rows=[["Вид","Ученик","Тема / работа","Дата последней сдачи","Набрано","Макс. оценённых","Проверено","Всего","Разных вопросов","Результат %","Изменение п.п.","Повторные ошибки"]];
   for(const t of analysis.topics){const s=t.score;rows.push(["Тема",record.profile.name,t.name,date(t.last.submittedAt),s.earned,s.possible,s.checked,s.total,s.distinct,s.percent,t.comparison?.delta??"",t.repeatErrors])}
   for(const h of analysis.history){const s=h.score;rows.push(["Работа",record.profile.name,h.title,date(h.submittedAt),s.earned,s.possible,s.checked,s.total,s.distinct,s.percent,"",""])}
   const url=URL.createObjectURL(new Blob([csv(rows)],{type:"text/csv;charset=utf-8;"})),a=el("a");a.href=url;a.download="English_with_Antony_динамика.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function reportNotice(message){$("report-message").textContent=message||"";$("report-message").hidden=!message}
 function reportSubjects(preferred){
   const type=$("report-mode").value;
   const ids=new Set(type==="individual"?(reportContext?[reportContext.id]:[]):catalog.profiles.filter(p=>p.group===$("report-group").value).map(p=>p.id));
   const subjects=new Map();
   for(const a of catalog.attempts){
     if(!a.submittedAt||!ids.has(a.profileId))continue;
     const key=K.norm(a.subject);if(!subjects.has(key))subjects.set(key,a.subject||"");
   }
   const values=[...subjects.values()].sort((a,b)=>a.localeCompare(b,"ru"));
   $("report-subject").replaceChildren(...values.map(v=>option(v||"Без предмета",v)));
   const match=values.find(v=>K.norm(v)===K.norm(preferred));
   if(match!==undefined)$("report-subject").value=match;
   $("report-subject").disabled=!values.length;
   $("report-submit").disabled=reportBusy||!values.length;
   reportNotice(values.length?"":"Нет привязанных сданных работ в выбранной карточке или группе.");
 }
 function reportMode(resetComment=true){
   const mode=$("report-mode").value,personal=mode==="individual";
   if(resetComment)$("report-comment").value="";
   $("report-profile").hidden=!personal;$("report-profile").textContent=personal?(reportContext?.name||"Выберите карточку ученика"):"";
   $("report-group-field").hidden=personal;
   $("report-comment-field").hidden=mode==="batch";
   $("report-submit").textContent=mode==="batch"?"Скачать ZIP":"Скачать PDF";
   $("report-privacy").textContent=personal?"В файле будут имя ученика, его оценки и комментарий. Отправляйте лично ученику или родителю.":mode==="group"?"Без списка имён и индивидуальных баллов. Оценки темы или недели скрыты, если их получил только один ученик; в малой группе всё же возможны догадки.":"Архив содержит отдельные персональные PDF всех карточек текущей группы. Никаких общих комментариев. Не отправляйте весь архив в общий чат.";
   reportSubjects($("report-subject").value||$("subject").value);
 }
 function openReport(mode){
   if(!catalog||reportBusy)return;
   reportContext=record?.profile||null;
   const groups=[...new Set(catalog.profiles.map(p=>p.group))].sort((a,b)=>a.localeCompare(b,"ru"));
   if(mode!=="individual"&&!groups.length){notice("Сначала создайте карточки учеников.");return}
   if(mode==="individual"&&!reportContext)return;
   $("report-mode").replaceChildren(...(reportContext?[option("Персональный PDF","individual")]:[]),option("Сводный PDF группы","group"),option("Отдельный PDF каждому ученику (ZIP)","batch"));
   $("report-mode").value=mode;
   $("report-group").replaceChildren(...groups.map(g=>option(g||"Без группы",g)));
   if(reportContext&&groups.includes(reportContext.group))$("report-group").value=reportContext.group;
   $("report-period").value=$("period").value||"0";$("report-subject").replaceChildren();reportMode();$("report-dialog").showModal();
 }
 async function exportReport(ev){
   ev.preventDefault();if(reportBusy||!catalog||$("report-submit").disabled)return;
   const mode=$("report-mode").value;
   const data={mode,subject:$("report-subject").value,days:Number($("report-period").value),comment:mode==="batch"?"":$("report-comment").value};
   if(mode==="individual")data.profileId=reportContext?.id;else data.group=$("report-group").value;
   reportBusy=true;for(const id of ["report-submit","report-mode","report-period","report-group","report-subject","report-comment","report-close"])$(id).disabled=true;
   reportNotice("Формируем отчёт по сохранённым результатам…");
   try{
     const response=await fetch("/api/knowledge/exports",{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
     if(!response.ok){const b=await response.json().catch(()=>null);const e=Error(b?.error||"Не удалось сформировать файл.");e.status=response.status;throw e}
     const mime=response.headers.get("Content-Type")||"";
     if(!mime.startsWith(mode==="batch"?"application/zip":"application/pdf"))throw Error("Сервер вернул неожиданный формат. Проверьте версию English with Antony.");
     const blob=await response.blob(),url=URL.createObjectURL(blob),a=el("a");
     const match=(response.headers.get("Content-Disposition")||"").match(/filename\*=UTF-8''([^;]+)/i);
     a.href=url;a.download=match?decodeURIComponent(match[1]):(mode==="batch"?"Pulse_reports.zip":"Pulse_report.pdf");
     document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
     reportNotice("Файл сформирован. Проверьте папку загрузок.");
   }catch(e){if(!protect(e))reportNotice(e.message)}
   finally{reportBusy=false;for(const id of ["report-submit","report-mode","report-period","report-group","report-subject","report-comment","report-close"])$(id).disabled=false;if(!catalog)$("report-submit").disabled=true}
 }
 $("change-avatar").addEventListener("click",openAvatar);
 $("avatar-close").addEventListener("click",()=>{if(!photoBusy)resetPhoto()});
 $("avatar-dialog").addEventListener("cancel",e=>{e.preventDefault();if(!photoBusy)resetPhoto()});
 $("avatar-file").addEventListener("change",choosePhoto);
 for(const id of ["avatar-zoom","avatar-x","avatar-y"])$(id).addEventListener("input",drawCrop);
 $("avatar-form").addEventListener("submit",e=>{e.preventDefault();saveAvatar()});
 $("avatar-delete").addEventListener("click",()=>saveAvatar(true));
 $("individual-report").addEventListener("click",()=>openReport("individual"));
 $("group-report").addEventListener("click",()=>openReport("group"));
 $("issue-access").addEventListener("click",()=>manageAccess(false));$("revoke-access").addEventListener("click",()=>manageAccess(true));$("copy-access").addEventListener("click",copyAccess);$("hide-access").addEventListener("click",clearAccess);
 $("report-mode").addEventListener("change",()=>reportMode());
 $("report-group").addEventListener("change",()=>{ $("report-comment").value="";reportSubjects($("report-subject").value) });
 $("report-form").addEventListener("submit",exportReport);
 $("report-close").addEventListener("click",()=>{if(!reportBusy)$("report-dialog").close()});
 $("report-dialog").addEventListener("cancel",ev=>{if(reportBusy)ev.preventDefault()});
 $("roster-group").addEventListener("change",filterRoster);
 $("profile-search").addEventListener("input",()=>{
   searchClosed.clear();$("profile-list").scrollTop=0;searchProfiles();
   if(!K.norm($("profile-search").value))revealSelected();
 });$("refresh").addEventListener("click",()=>refresh());
 $("new-profile").addEventListener("click",()=>openDialog("create"));$("empty-new").addEventListener("click",()=>openDialog("create"));
 $("link-profile").addEventListener("click",()=>openDialog("link"));$("edit-profile").addEventListener("click",()=>openDialog("edit"));
 $("profile-dialog").addEventListener("cancel",e=>{if(busy)e.preventDefault()});
 $("close-dialog").addEventListener("click",()=>{if(!busy)$("profile-dialog").close()});$("profile-form").addEventListener("submit",save);
 $("attempt-search").addEventListener("input",renderAttempts);$("suggest").addEventListener("click",suggest);$("delete-profile").addEventListener("click",remove);
 $("subject").addEventListener("change",()=>{detailKey=null;renderReport()});$("period").addEventListener("change",()=>{detailKey=null;renderReport()});
 $("trend-topic").addEventListener("change",renderTrend);$("export").addEventListener("click",download);window.addEventListener("resize",()=>requestAnimationFrame(drawChart));
 refresh("",true);
})();
