"use strict";
(() => {
const $=id=>document.getElementById(id), node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n};
const option=(v,t)=>{const n=node("option",t);n.value=v;return n};
const TYPES=["short","blank","open"],MODES={strict:"Строгая: регистр и знаки важны",flexible:"Гибкая: ключ и варианты",intelligent:"Интеллектуальная: спорное на проверку",manual:"Только ручная проверка"};
let works=[], work=null, queued=[], picked=new Set(), settings=[], reviewRows=[], prepared=null, rawValidated="", apiStatus={enabled:false}, busy=false, sent=false;
function msg(s){$("message").textContent=s}
async function api(path,method="GET",body){let r=await fetch("/api/"+path,{method,credentials:"same-origin",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
 let data;try{data=await r.json()}catch{throw Error("Не удалось прочитать ответ English with Antony")}
 if(!r.ok){if(r.status===401||r.status===403){$("page").hidden=true}throw Error(data.error||"Ошибка запроса")};return data
}
const modelName=m=>({"gpt-5.4-mini":"GPT-5.4 mini","gpt-5.4":"GPT-5.4"}[m]||m);
function dollars(n){
 if(!Number.isFinite(n))return "—";
 if(n>0 && n<1000)return "< 0,000001 $";
 return "≈ "+(n/1e9).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:6})+" $"
}
function rate(){
 const m=$("model").value;
 $("rate-hint").textContent=m==="gpt-5.4-mini"?"Для обычных проверок. Вход 0,75 $ и выход 4,50 $ за миллион токенов.":m==="gpt-5.4"?"Для сложных ответов. Вход 2,50 $ и выход 15 $ за миллион токенов. Примерно в 3,3 раза дороже mini при том же объёме.":"Стоимость зависит от модели.";
}
async function loadStatus(){
 const selected=$("model").value;
 apiStatus=await api("smart/status");
 const {enabled,source,model,models,usage:u}=apiStatus;
 $("api-status").textContent=enabled?(source==="keychain"?"OpenAI API · ключ загружен из Связки ключей Mac":"OpenAI API · ключ настроен"):"OpenAI API отключён";
 $("api-status").className=enabled?"status-green":"status-off";
 const reason={locked:"Нет доступа к Связке ключей. Разблокируйте её и перезапустите Пульс.",missing:"Ключ не найден. Для настройки откройте Update.command.",invalid:"Проверьте ключ через Update.command."};
 $("api-hint").textContent=enabled?"Платный запрос выполняется только после вашего подтверждения. Оценки сохраняются отдельно.":(reason[source]||"")+" Доступен ручной обмен JSON.";
 $("model-box").hidden=!enabled;
 $("meter").hidden=!enabled||!u;
 if(!enabled)return;
 const list=models||[model];
 $("model").replaceChildren(...list.map(m=>option(m,modelName(m))));
 $("model").value=list.includes(selected)?selected:model;
 rate();
 if(!u)return;
 const last=u.last;
 $("last-cost").textContent=dollars(last?.nano);
 $("last-detail").textContent=last?modelName(last.model)+" · ответов "+last.answers+(last.input!=null?" · токенов "+(last.input+last.output):" · нет данных о токенах"):"Пока нет запросов";
 $("month-cost").textContent=u.calls && u.unknown===u.calls?"—":dollars(u.monthNano);
 $("month-detail").textContent=u.calls==null?"Нет данных":"Запросов "+u.calls+(u.unknown?" · без расчёта "+u.unknown:"");
 $("usage-note").textContent=(u.warning?"Не все расходы удалось записать или прочитать. ":"")+"Оценка расходов на письменные ответы в Пульсе на этом компьютере с момента обновления. Учитываем кэш. Итоговую сумму и другие запросы смотрите в OpenAI → Расходы.";
}
function enabled(){return !!work&&!busy}
function sync(){
 $("work").disabled=busy;$("refresh").disabled=!enabled();$("save-settings").disabled=!enabled()||!settings.length||work.status!=="draft"||work.students.length>0;
 $("bulk-apply").disabled=$("save-settings").disabled;$("bulk-mode").disabled=$("save-settings").disabled;
 $("prepare").disabled=!enabled()||!picked.size||picked.size>20;
 $("privacy").disabled=!prepared||busy;$("download").disabled=!prepared||!$("privacy").checked||busy;
 $("model").disabled=busy||sent;
 $("selection").textContent="Выбрано "+picked.size+" из 20";
 $("send-api").textContent=sent?"Пакет уже проверен":busy?"Подождите…":"Проверить через OpenAI API";
 $("send-api").disabled=sent||!prepared||!$("privacy").checked||!apiStatus.enabled||busy;
 $("preview").disabled=!enabled()||!$("result").value.trim();$("apply").disabled=!enabled()||!rawValidated||!$("confirm").checked;
 $("include-zero").disabled=busy;$("file").disabled=busy;$("result").disabled=busy;$("report").readOnly=!prepared||busy;
 for(const e of document.querySelectorAll("#queue input,#settings input,#settings select,#settings textarea,#reviews input"))e.disabled=busy|| (e.closest("#settings")&&(work?.status!=="draft"||work?.students.length>0));
}
async function task(fn){if(busy)return;busy=true;sync();try{await fn()}catch(e){msg(e.message)}finally{busy=false;sync()}}
const label=(s,field)=>{const l=node("label",undefined,"field");l.append(node("span",s),field);return l};
const checkbox=(s,checked)=>{const input=node("input");input.type="checkbox";input.checked=checked;const l=node("label",undefined,"adaptive-check");l.append(input,node("span",s));return [l,input]};
function clearReview(){rawValidated="";reviewRows=[];$("reviews").replaceChildren();$("review-panel").hidden=true;$("confirm").checked=false}
function clearBatch(){sent=false;prepared=null;$("report").value="";$("privacy").checked=false;$("result").value="";$("file").value="";clearReview()}
function showSettings(){
 const box=$("settings");box.replaceChildren();settings=[];if(!work)return;
 const editable=work.status==="draft"&&!work.students.length;
 $("settings-hint").textContent=editable?"Для коротких ответов выберите режим. Для перевода и исправления предложений — интеллектуальный. Полные совпадения с ключом короткого ответа засчитываются локально.":"Настройки уже опубликованной работы не меняются. Создайте черновик или копию.";
 work.questions.forEach((q,i)=>{if(!TYPES.includes(q.type))return;
 const d=node("div",undefined,"item smart-settings");d.append(node("strong",(i+1)+". "+q.prompt),node("small",q.type==="open"?"Образец: "+(q.answer||"нет"):"Ключ: "+q.answer));
 const mode=node("select");for(const [v,t] of Object.entries(MODES))if(q.type!=="open"||["manual","intelligent"].includes(v))mode.append(option(v,t));
 mode.value=q.grading?.mode||(q.type==="open"?"manual":"flexible");
 const criteria=node("textarea");criteria.maxLength=1000;criteria.value=q.grading?.criteria||"";criteria.placeholder="Например: обязательно There is / There are; проверять артикль.";
 const fields=node("div",undefined,"fields");fields.append(label("Режим",mode),label("Критерии для ChatGPT",criteria));d.append(fields);
 let alternatives=null;if(q.type!=="open"){alternatives=node("textarea");alternatives.value=(q.alternatives||[]).join("\n");alternatives.placeholder="Один допустимый вариант на строку";d.append(label("Дополнительные допустимые ответы",alternatives))}
 settings.push({i,mode,criteria,alternatives,type:q.type});box.append(d)
 });
 if(!settings.length)box.append(node("p","В работе нет письменных вопросов.","muted"))
}
function key(r){return r.studentId+":"+r.index}
function showQueue(){
 const box=$("queue");box.replaceChildren();const rows=queued.filter(r=>r.grade===null||$("include-zero").checked);picked=new Set([...picked].filter(k=>rows.some(r=>key(r)===k)));
 if(!rows.length){box.append(node("p","Нет ответов для выбранного фильтра. Если работа уже проверена, включите показ ответов с нулевым баллом.","muted"));sync();return}
 const select=node("button",rows.length>20?"Выбрать первые 20":"Выбрать все ("+rows.length+")","btn secondary");select.type="button";select.onclick=()=>{if(busy)return;clearBatch();picked=new Set(rows.slice(0,20).map(key));showQueue()};box.append(select);
 for(const r of rows){const d=node("div",undefined,"item");const [l,c]=checkbox(r.name+" · вопрос "+(r.index+1)+" · "+(r.grade===null?"На проверке":"0 баллов")+" / "+r.maxPoints,picked.has(key(r)));c.onchange=()=>{if(c.checked&&picked.size>=20){c.checked=false;msg("Не более 20 ответов в одном пакете.");return}clearBatch();c.checked?picked.add(key(r)):picked.delete(key(r));sync()};d.append(l,node("p",r.prompt),node("p",r.answer,"review-context"));box.append(d)}sync()
}
function showHistory(data){const box=$("history");box.replaceChildren();if(!data.length){box.append(node("p","Пакетов пока нет.","muted"));return}
 for(const b of data){const d=node("details",undefined,"item");d.append(node("summary",new Date(b.created).toLocaleString("ru-RU")+" · "+(b.applied?b.feedback.length+" оценок сохранено":"Ожидает подтверждения")));for(const r of b.feedback||[]){d.append(node("strong",r.name+" · вопрос "+(r.index+1)+" · "+r.approved+"/"+r.maxPoints),node("p",r.correction||"—"),node("p",r.explanation))}box.append(d)}
}
async function refresh(clear=true){if(!work){queued=[];picked.clear();showSettings();showQueue();showHistory([]);$("settings-hint").textContent="Выберите работу.";return}work=await api("works/"+work.id);const r=await api("smart/"+work.id+"/queue");queued=r.rows;if(clear){picked.clear();clearBatch()}showSettings();showQueue();showHistory(r.history)}
function validateEditableReport(){const v=JSON.parse($("report").value);if(!prepared||v.format!==prepared.format||v.version!==1||v.batchId!==prepared.batchId||!Array.isArray(v.items)||v.items.length!==prepared.items.length||JSON.stringify(v.returnTemplate)!==JSON.stringify(prepared.returnTemplate)||v.instructions!==prepared.instructions)throw Error("Не меняйте схему отчёта.");const original=new Map(prepared.items.map(r=>[r.itemId,r]));for(const r of v.items){const a=original.get(r.itemId);if(!a||r.type!==a.type||r.maxPoints!==a.maxPoints||r.referenceKind!==a.referenceKind)throw Error("Не меняйте itemId, тип или максимум баллов.");original.delete(r.itemId)}return v}
$("work").onchange=()=>task(async()=>{work=works.find(w=>w.id===$("work").value)||null;clearBatch();await refresh();msg("")});
$("refresh").onclick=()=>task(async()=>{await refresh();await loadStatus();msg("Список обновлён. Ответов по фильтру — "+queued.filter(r=>r.grade===null||$("include-zero").checked).length+".")});
$("include-zero").onchange=()=>{clearBatch();showQueue()};
$("model").onchange=()=>{rate();$("privacy").checked=false;sync()};
$("bulk-apply").onclick=()=>{const v=$("bulk-mode").value;for(const r of settings){if(r.type==="open"&&["strict","flexible"].includes(v))continue;r.mode.value=v}msg("Режим выбран. Нажмите «Сохранить настройки».")};
$("save-settings").onclick=()=>task(async()=>{const questions=settings.map(r=>({index:r.i,grading:{mode:r.mode.value,criteria:r.criteria.value},...(r.alternatives?{alternatives:r.alternatives.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)}:{})}));work=await api("smart/"+work.id+"/settings","PATCH",{updatedAt:work.updatedAt,questions});showSettings();msg("Настройки сохранены.")});
$("prepare").onclick=()=>task(async()=>{clearBatch();const items=queued.filter(r=>picked.has(key(r))).map(r=>({studentId:r.studentId,index:r.index}));prepared=(await api("smart/"+work.id+"/prepare","POST",{items,includeZero:$("include-zero").checked})).report;$("report").value=JSON.stringify(prepared,null,2);msg("Пакет подготовлен. Ответов — "+prepared.items.length+". Проверьте текст перед отправкой.");$("export").scrollIntoView?.({block:"start"});const data=await api("smart/"+work.id+"/queue");showHistory(data.history)});
$("report").oninput=()=>{$("privacy").checked=false;sync()};$("privacy").onchange=sync;
$("download").onclick=()=>{try{if(!prepared||!$("privacy").checked)return;const v=validateEditableReport(),url=URL.createObjectURL(new Blob([JSON.stringify(v,null,2)],{type:"application/json"})),a=node("a");a.href=url;a.download="Pulse_Written_"+v.batchId+".json";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);msg("JSON скачан. Прикрепите его к ChatGPT.")}catch(e){msg(e.message)}};
$("send-api").onclick=()=>task(async()=>{
 if(sent||!apiStatus.enabled||!$("privacy").checked)return;
 const v=validateEditableReport(),model=$("model").value;
 if(!window.confirm("Отправить ответы в OpenAI? Количество — "+v.items.length+". Модель — "+modelName(model)+". Запрос платный. Баллы вы подтвердите отдельно."))return;
 msg("OpenAI проверяет ответы…");$("privacy").checked=false;
 try{
   const r=await api("smart/"+work.id+"/api","POST",{text:JSON.stringify(v),confirm:true,model});
   sent=true;$("result").value=r.text;clearReview();await preview();
 }finally{
   try{await loadStatus()}catch{$("usage-note").textContent="Не удалось обновить расходы. Обновите страницу после сохранения оценок."}
 }
});
$("file").onchange=()=>task(async()=>{clearReview();const f=$("file").files[0];if(!f)return;if(f.size>500000)throw Error("Файл слишком большой (до 500 КБ).");$("result").value=new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer());msg("Файл загружен. Проверьте предложения.")});
$("result").oninput=()=>{clearReview();sync()};
async function preview(){clearReview();const raw=$("result").value;const d=await api("smart/"+work.id+"/preview","POST",{text:raw});rawValidated=raw;$("review-panel").hidden=false;
 $("review-count").textContent="Получено предложений — "+d.results.length+". Требуют ручной оценки — "+d.results.filter(r=>r.points===null).length+".";
 $("review-panel").scrollIntoView?.({block:"start"});
 for(const r of d.results){const el=node("div",undefined,"item");el.append(node("strong",r.name+" · вопрос "+(r.index+1)),node("p",r.prompt),node("p","Ответ: "+r.answer,"review-context"),node("p","Исправление: "+(r.correction||"—")),node("p",r.explanation),node("small","Прежний балл: "+(r.oldGrade??"не оценён")+" · Предложение: "+(r.points??"ручная проверка")+" / "+r.maxPoints));const [l,c]=checkbox("Сохранить эту оценку",r.points!==null);const p=node("input");p.type="number";p.min=0;p.max=r.maxPoints;p.step="any";p.value=r.points===null?"":r.points;el.append(l,label("Итоговый балл преподавателя",p));reviewRows.push({id:r.itemId,check:c,points:p,max:r.maxPoints});$("reviews").append(el)}msg("Предложения проверены по структуре. Подтвердите только подходящие оценки.");sync()
}
$("preview").onclick=()=>task(preview);$("confirm").onchange=sync;
$("apply").onclick=()=>task(async()=>{if($("result").value!==rawValidated||!$("confirm").checked)throw Error("Повторите предпросмотр.");const choices=reviewRows.filter(r=>r.check.checked).map(r=>{const v=r.points.value.trim(),p=Number(v);if(!v||!Number.isFinite(p)||p<0||p>r.max)throw Error("Проверьте итоговые баллы.");return {itemId:r.id,points:p}});if(!choices.length)throw Error("Выберите хотя бы одну оценку.");const r=await api("smart/"+work.id+"/apply","POST",{text:rawValidated,confirm:true,choices});await refresh();msg("Сохранено "+r.saved+" оценок. Результаты учеников обновлены.")});
task(async()=>{await loadStatus();works=(await api("works")).works;$("work").replaceChildren(option("","Выберите работу"),...works.map(w=>option(w.id,w.title+" · "+({draft:"Черновик",active:"Активна",closed:"Завершена"}[w.status]||w.status))));$("page").hidden=false;const id=new URLSearchParams(location.search).get("work");work=works.find(w=>w.id===id)||null;if(work){$("work").value=work.id;await refresh()}msg(work?"":"Выберите работу.")});
})();
