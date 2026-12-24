"use strict";
const $ = id => document.getElementById(id);
const LIMIT = 2 * 1024 * 1024;
const labels = {choice:"Один вариант",multi:"Несколько вариантов",tf:"True / False",blank:"Пропуск",match:"Сопоставление",short:"Короткий ответ",open:"Развёрнутый ответ",order:"Порядок слов",gaps:"Несколько пропусков",correction:"Исправление ошибок"};
let rawText = "", validatedText = null, busy = false, edited = false;
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
async function api(path, body) {
  const r = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {"Content-Type": "application/json"},
    cache: "no-store",
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw Error(data?.error || "Нет ответа от сервера. Проверьте подключение.");
  return data;
}
function error(message) {
  $("error").textContent = message || "";
  $("error").hidden = !message;
}
function sync() {
  $("validate").disabled = busy || !rawText.trim();
  $("file").disabled = busy;
  $("raw").disabled = busy;
  $("sample").disabled = busy;
  $("reviewed").disabled = busy;
  $("create").disabled = busy || validatedText === null;
}
function clearPreview() {
  validatedText = null;
  $("preview").hidden = true;
  $("reviewed").checked = false;
  $("question-list").replaceChildren();
  $("warnings").replaceChildren();
  $("toggle").textContent = "Свернуть все вопросы";
}
function update(text, name) {
  clearPreview();
  error("");
  rawText = text;
  $("raw").value = text;
  $("file-name").textContent = name || "Вставлен текст JSON";
  edited = !!text;
  sync();
}
async function loadFile(file) {
  if (!file || busy) return;
  update("", "Выберите или перетащите JSON");
  if (file.size > LIMIT) { error("Размер JSON ограничен 2 МБ."); return; }
  busy = true; sync();
  try {
    const text = new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer());
    update(text, file.name);
  } catch { error("Файл должен быть текстовым JSON в кодировке UTF-8."); }
  finally { busy = false; sync(); }
}
function line(parent, label, value) {
  if (!value) return;
  const p = node("p");
  p.append(node("strong", label + ": "), document.createTextNode(value));
  parent.append(p);
}
function render(data) {
  const w = data.work;
  $("test-title").textContent = w.title;
  $("meta").textContent = [w.subject, w.group, w.showResults ? "Результаты видны после сдачи" : "Ключи скрыты от учеников"].filter(Boolean).join(" · ");
  $("count").textContent = w.questions.length + " вопросов · " + w.questions.reduce((n,q)=>n+q.points,0) + " баллов · скриптов: " + (w.audioScripts?.length || 0);
  const list = $("question-list");
  list.replaceChildren();
  w.questions.forEach((q,i) => {
    const detail = node("details", undefined, "import-question");
    detail.open = true;
    detail.append(node("summary", (i+1) + ". " + (q.topic || labels[q.type]) + " · " + q.points + " б."));
    const body = node("div", undefined, "import-question-content");
    const meta = [labels[q.type],q.difficulty,q.page ? "Стр. " + q.page : null].filter(Boolean).join(" · ");
    body.append(node("small",meta));
    line(body,"Инструкция",q.instruction);
    body.append(node("strong",q.prompt));
    if (q.type === "match") {
      const ol = node("ol");
      q.left.forEach((l,j)=>ol.append(node("li",l+" → "+q.options[q.key[j]],"correct")));
      body.append(ol);
      if(q.partialCredit)line(body,"Оценивание","Частичные баллы за верные пары");
    } else if(q.type==="order"){
      line(body,"Фрагменты",q.options.join(" · "));
      line(body,"Правильный порядок",q.key.map(i=>q.options[i]).join(" "));
    } else if(q.type==="gaps"){
      q.gaps.forEach((variants,j)=>line(body,"Пропуск "+(j+1),variants.join(" / ")));
      line(body,"Оценивание","Частичные баллы за верные пропуски");
    } else if (q.options.length) {
      const ol = node("ol");
      q.options.forEach((option,j)=>{
        const correct = q.type === "multi" ? q.key.includes(j) : option === q.answer;
        ol.append(node("li",option+(correct?" ✓":""),correct?"correct":""));
      });
      body.append(ol);
    } else {
      line(body,q.type==="open"?"Образец ответа (ручная оценка)":"Правильный ответ",q.answer);
      if (q.alternatives?.length) line(body,"Также принимаются",q.alternatives.join(" · "));
    }
    line(body,"Объяснение",q.explanation);
    line(body,"Цель",q.review?.focus);
    if(q.source) body.append(node("blockquote",q.source));
    detail.append(body);
    list.append(detail);
  });
  $("warnings").replaceChildren();
  $("warnings").hidden = !data.warnings.length;
  if(data.warnings.length) {
    $("warnings").append(node("strong","Обратите внимание"));
    data.warnings.forEach(w=> $("warnings").append(node("p",w)));
  }
  $("preview").hidden = false;
  $("preview").scrollIntoView({behavior:"smooth",block:"start"});
}
$("file").addEventListener("change",e=>loadFile(e.target.files[0]));
$("raw").addEventListener("input",e=>{
  clearPreview(); error(""); rawText=e.target.value;
  $("file").value=""; $("file-name").textContent="Вставлен текст JSON"; edited=!!rawText; sync();
});
$("drop").addEventListener("dragover",e=>{e.preventDefault(); if(!busy) $("drop").classList.add("drag");});
$("drop").addEventListener("dragleave",()=>$("drop").classList.remove("drag"));
$("drop").addEventListener("drop",e=>{e.preventDefault(); $("drop").classList.remove("drag"); if(!busy) { $("file").value=""; loadFile(e.dataTransfer.files[0]); }});
$("sample").addEventListener("click",async()=>{
  if(busy)return;
  update("", "Загружается пример…");
  busy=true; sync();
  try {
    const r=await fetch("/Pulse_Example_Test.json",{cache:"no-store"});
    if(!r.ok) throw Error();
    $("file").value="";
    update(await r.text(),"Pulse_Example_Test.json");
  } catch { error("Не удалось открыть пример. Попробуйте скачать его."); }
  finally {busy=false;sync();}
});
$("validate").addEventListener("click",async()=>{
  if(busy)return;
  clearPreview(); error("");
  if(new TextEncoder().encode(rawText).length>LIMIT){error("Размер JSON ограничен 2 МБ.");sync();return;}
  busy=true;sync();
  $("validate").textContent="Проверяем…";
  try { const res=await api("works/import-preview",{text:rawText}); validatedText=rawText; render(res); }
  catch(e) { error(e.message); }
  finally { busy=false; $("validate").textContent="Проверить файл";sync(); }
});
$("toggle").addEventListener("click",()=>{
  const all=[...$("question-list").querySelectorAll("details")];
  const open=all.some(d=>!d.open);
  all.forEach(d=>d.open=open);
  $("toggle").textContent=open?"Свернуть все вопросы":"Развернуть все вопросы";
});
$("create").addEventListener("click",async()=>{
  if(busy || validatedText===null)return;
  busy=true;sync();error("");
  $("create").textContent="Сохраняем черновик…";
  try {
    const res=await api("works/import",{text:validatedText,reviewed:$("reviewed").checked});
    edited=false;
    location.assign("/edit/"+encodeURIComponent(res.id));
  } catch(e) {
    error(e.message);
    $("error").scrollIntoView({block:"center"});
    busy=false;sync();$("create").textContent="Создать черновик и открыть редактор";
  }
});
window.addEventListener("beforeunload",e=>{if(edited){e.preventDefault();e.returnValue="";}});
(async()=>{
  try {
    const profile=await api("teacher/session");
    if(!profile.teacher) throw Error("Войдите в кабинет учителя, чтобы импортировать тест.");
    $("teacher-name").textContent=profile.name;
    $("access").hidden=true;
    $("workspace").hidden=false;
  } catch(e) {
    $("access").replaceChildren(document.createTextNode(e.message+" "),node("a","Открыть кабинет"));
    $("access").querySelector("a").href="/";
  }
})();
