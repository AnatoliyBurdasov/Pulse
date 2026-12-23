"use strict";
(() => {
  const A = window.PulseAnalytics;
  const $ = id => document.getElementById(id);
  const id = new URLSearchParams(location.search).get("work");
  let preferredStudent = new URLSearchParams(location.search).get("student");
  let work = null, report = null, snapshot = "", detail = null, timer = null, busy = false, stale = true;
  let remPlan=null, remContext="", remBusy=false, remGeneration=0;
  const number = n => A.round(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
  const percent = n => n === null ? "—" : number(n) + "%";
  const bands = { high: "Хорошо", mid: "Закрепить", low: "Повторить", limited: "Мало данных", none: "Нет оценок" };
  const states = { correct: "Верно", wrong: "Ошибка", partial: "Частично", pending: "На проверке", blank: "Без ответа" };
  const stateBands = { correct: "high", wrong: "low", partial: "mid", pending: "limited", blank: "none" };
  function el(tag, cls, value) {
    const x = document.createElement(tag);
    if (cls) x.className = cls;
    if (value !== undefined) x.textContent = value;
    return x;
  }
  function pill(band, label) { return el("span", "pill " + band, label ?? bands[band]); }
  function button(label, className, fn) {
    const b = el("button", className, label); b.type = "button"; b.addEventListener("click", fn); return b;
  }
  function options() { return { includeDemo: $("demo").checked, all: $("scope").value === "all", studentId: $("student").value }; }
  function updateStudents() {
    const selected = preferredStudent || $("student").value;
    preferredStudent = null;
    const group = el("option", "", "Вся группа"); group.value = "";
    const select = $("student");
    const available = A.pool(work, options());
    const items = available.map(s => {
      const o = el("option", "", s.name + (s.demo ? " (пример)" : "") + (!s.submittedAt ? " · не сдал" : ""));
      o.value = s.id; return o;
    });
    select.replaceChildren(group, ...items);
    select.value = available.some(s => s.id === selected) ? selected : "";
  }
  function emptyRow(tbody, cols, message) {
    const tr = el("tr"), td = el("td", "", message); td.colSpan = cols; tr.append(td); tbody.append(tr);
  }
  function renderKpis() {
    const {overall: g, selected} = report;
    const metrics = [
      ["Участники", String(selected.length), "В текущем отчёте"],
      ["Результат", percent(g.percent), number(g.earned) + " / " + number(g.possible) + " оценённых баллов"],
      ["Проверено", g.checked + " / " + g.opportunities, "Заданий · " + g.pending + " на проверке"],
      ["Темы для повторения", String(report.topics.filter(t => t.key && t.group.band === "low").length),
        "Из тем с ≥ 3 оценёнными вопросами"]
    ];
    $("kpis").replaceChildren(...metrics.map(([label, value, sub]) => {
      const box = el("div", "surface analytics-kpi");
      box.append(el("div", "muted", label), el("div", "kpi-value", value), el("small", "", sub));
      return box;
    }));
  }
  function sortedTopics() {
    const a = [...report.topics], order = $("sort").value;
    if (order === "alpha") a.sort((x,y) => x.name.localeCompare(y.name,"ru"));
    else if (order === "order") a.sort((x,y) => x.indices[0]-y.indices[0]);
    return a;
  }
  function openDetail(key, studentId) {
    if (studentId !== undefined) $("student").value = studentId;
    detail = key;
    render();
    $("details").focus({preventScroll:true});
    $("details").scrollIntoView({block:"start",behavior:"smooth"});
  }
  function renderTopics() {
    const body = $("topic-rows");
    body.replaceChildren();
    const frag = document.createDocumentFragment();
    for (const t of sortedTopics()) {
      const g = t.group, tr = el("tr"), name = el("td");
      name.append(button(t.name, "topic-link", () => openDetail(t.key)),
        el("span","topic-size", t.indices.length + " заданий · " + g.gradedStudents + " уч. с оценками"));
      const result = el("td","topic-result");
      result.append(el("strong","",percent(g.percent)),el("small","",number(g.earned)+" / "+number(g.possible)+" балл."));
      const bar = el("div","topic-bar"), fill = el("i",g.band);
      fill.style.width = (g.percent ?? 0) + "%"; bar.append(fill); result.append(bar);
      const checked = el("td","",g.checked+" / "+g.opportunities);
      checked.title = g.checkedQuestions + " разных оценённых вопросов";
      const band = el("td");
      band.append(pill(t.key ? g.band : "none", t.key ? bands[g.band] : "Не размечено"));
      if (g.checked && g.checked < g.opportunities) band.append(el("span","topic-size","Предварительно"));
      tr.append(name,result,checked,el("td","",g.wrong),el("td","",g.partial),el("td","",g.pending),el("td","",g.blank),band);
      frag.append(tr);
    }
    body.append(frag);
    if (!report.topics.length) emptyRow(body,8,"В работе нет заданий.");
  }
  function renderHeat() {
    const table = $("heat"), head = el("thead"), tr = el("tr");
    tr.append(el("th","","Тема"));
    for (const s of report.students) {
      const th = el("th","",s.name); th.scope = "col";
      if (s.demo) th.append(el("span","topic-size","Пример"));
      else if (!s.submittedAt) th.append(el("span","topic-size","Не сдал"));
      tr.append(th);
    }
    head.append(tr);
    const body = el("tbody");
    if (!report.students.length) emptyRow(body,1,"Нет участников в выбранном фильтре.");
    else for (const t of sortedTopics()) {
      const row = el("tr"), th = el("th","",t.name);
      th.scope = "row"; th.append(el("span","topic-size",t.indices.length+" заданий")); row.append(th);
      t.cells.forEach((g,i) => {
        const td = el("td"), s = report.students[i];
        const cell = button(percent(g.percent), "heat-cell " + (t.key ? g.band : "none"), () => openDetail(t.key,s.id));
        cell.append(el("small","",g.checked+" / "+g.opportunities));
        cell.title = s.name+" · "+t.name+" · "+number(g.earned)+"/"+number(g.possible)+" балл. · "+
          (t.key ? bands[g.band] : "Без темы") + (g.checked < g.opportunities ? " · неполная проверка" : "");
        cell.setAttribute("aria-label", cell.title);
        td.append(cell); row.append(td);
      });
      body.append(row);
    }
    table.replaceChildren(head,body);
  }
  function renderDetail() {
    const t = report.topics.find(t => t.key === detail);
    $("details").hidden = !t;
    if (!t) return;
    $("detail-title").textContent = "Разбор: "+t.name;
    $("detail-context").textContent = (options().studentId ? report.selected[0]?.name || "Ученик" : "Вся группа") +
      " · "+percent(t.group.percent)+" · "+t.group.checked+" из "+t.group.opportunities+" оценено";
    const list = $("detail-list"), frag = document.createDocumentFragment();
    for (const i of t.indices) {
      const q = work.questions[i];
      let responses = report.selected.map(s=>({s,e:A.evaluation(q,s,i)}));
      if ($("errors-only").checked) responses = responses.filter(({e}) => e.status !== "correct");
      if (!responses.length) continue;
      const card = el("section","detail-question stack");
      card.append(el("strong","","Вопрос "+(i+1)+" · "+q.points+" балл. "+(q.page ? "· стр. "+q.page : "")),
        el("p","",q.prompt));
      const key = el("div","detail-key");
      key.append(el("strong","","Ключ / образец"),el("p","",A.solution(q)));
      if(q.explanation) key.append(el("p","hint",q.explanation));
      card.append(key);
      const answerList = el("div","detail-answers");
      for (const {s,e} of responses) {
        const row = el("div","detail-answer");
        const who = el("div","",s.name+(s.demo?" (пример)":""));
        if (!e.answered && e.grade !== null) who.append(el("span","muted","Оценка без полного ответа"));
        if (!s.submittedAt) who.append(el("span","muted","Не сдал"));
        const label = states[e.status]+(e.grade === null ? "" : " · "+number(e.grade)+"/"+q.points);
        row.append(who,el("p","",A.readable(q,e.answer)),pill(stateBands[e.status],label));
        answerList.append(row);
      }
      card.append(answerList); frag.append(card);
    }
    list.replaceChildren(frag);
    if (!list.children.length) list.append(el("p","analytics-empty",report.selected.length?"Нет ответов, соответствующих фильтру.":"Нет участников в текущем отчёте."));
  }
  function render() {
    if (!work) return;
    updateStudents();
    report = A.analyze(work,options());
    const chosen = report.selected.length === 1 && options().studentId && report.selected[0].submittedAt && !report.selected[0].demo && !work.demo ? report.selected[0].id : "";
    if ($("knowledge-link")) $("knowledge-link").href = "/knowledge.html" + (chosen ? "?attempt=" + encodeURIComponent(chosen) : "");
    renderKpis();
    renderTopics();
    renderHeat();
    renderDetail();
    syncRemediation();
    const noTopic = report.topics.find(t=>t.key==="");
    $("missing-topic").textContent = noTopic ? noTopic.indices.length+" заданий не имеют темы: они сгруппированы отдельно, без рекомендации о повторении." : "";
    $("export").disabled = stale || !report.selected.length;
  }
  function remMessage(value, warn=false) {
    $("rem-message").textContent=value;
    $("rem-message").hidden=!value;
    $("rem-message").className="notice"+(warn?" warn":"");
  }
  function remStudent() { return options().studentId ? report?.selected.find(s=>s.id===options().studentId) : null; }
  function resetRemediation() {
    remGeneration++;
    remPlan=null;
    $("rem-preview").hidden=true;
    $("rem-summary").replaceChildren(); $("rem-rows").replaceChildren(); $("rem-questions").replaceChildren();
    $("rem-note").textContent="";
    remMessage("");
  }
  function remButtons() {
    const s=remStudent(), disabled=stale || remBusy || !s?.submittedAt;
    $("rem-prepare").disabled=disabled;
    $("rem-create").disabled=disabled || !remPlan?.count;
    for (const name of ["rem-count","rem-topics","rem-mode"]) $(name).disabled=remBusy;
  }
  function syncRemediation() {
    const s=remStudent();
    const context=JSON.stringify([s?.id,s?.name,s?.submittedAt,s?.grades,work?.questions,work?.title,work?.group,work?.subject]);
    if(context!==remContext){remContext=context;resetRemediation();}
    $("rem-controls").hidden=!s?.submittedAt;
    $("rem-hint").textContent=!s?"Выберите конкретного ученика в поле «Отчёт» выше.":!s.submittedAt?
      "Ученик ещё не сдал работу. Подбор доступен после сдачи.":"Ученик: "+s.name+(s.demo?" (учебный пример)":"");
    remButtons();
  }
  function showRemPlan(plan) {
    remPlan=plan;
    $("rem-preview").hidden=!plan.count;
    if(!plan.count){
      remMessage("Нет подходящих оценённых ошибок с учебной темой. Неоценённых заданий: "+plan.ignoredUngraded+
        "; ошибок без темы: "+plan.ignoredUntagged+".",true);remButtons();return;
    }
    const metrics=[["Заданий",plan.count+" / "+plan.requested],["Других заданий",String(plan.new)],["Повтор ошибок",String(plan.repeat)]];
    $("rem-summary").replaceChildren(...metrics.map(([label,value])=>{
      const node=el("div","rem-stat");node.append(el("strong","",value),el("small","",label));return node;
    }));
    $("rem-rows").replaceChildren(...plan.topics.map(t=>{
      const row=el("tr");const name=el("td","",t.name);
      name.append(el("span","topic-size",t.checked+" / "+t.total+" оценено"+(t.checked<3?" · мало данных":"")));
      row.append(name,el("td","",percent(t.percent)),el("td","",t.errors),el("td","",t.new),el("td","",t.repeat));return row;
    }));
    $("rem-questions").replaceChildren(...plan.items.map((p,i)=>{
      const q=p.question,card=el("section","detail-question stack");
      card.append(el("strong","",(i+1)+". "+q.topic+" · "+q.points+" балл."),
        pill(p.origin==="new"?"high":"mid",p.origin==="new"?"Другое задание":"Повтор ошибки"),
        el("p","",q.prompt),el("small","muted","Источник: "+p.workTitle+" · вопрос "+p.number));
      // Teacher-only preview. Keys are rendered as text; no HTML supplied by the imported test.
      card.append(el("p","hint","Ключ / образец: "+A.solution(q)));return card;
    }));
    const notes=[];
    if(plan.count<plan.requested)notes.push("Доступно меньше заданий, чем запрошено: "+plan.count+". Дубликаты не добавлены.");
    if(!plan.bankEligible && $("rem-mode").value==="mixed")notes.push("У исходной работы не заполнен предмет или группа — поиск по другим работам отключён.");
    if($("rem-mode").value==="mixed" && !plan.new)notes.push("Других подходящих проверенных заданий нет: предложен повтор исходных ошибок.");
    if(plan.otherErrorTopics)notes.push("Темы с ошибками вне выбранного плана: "+plan.otherErrorTopics+".");
    if(plan.ignoredUngraded)notes.push("Неоценённых заданий исключено: "+plan.ignoredUngraded+".");
    if(plan.ignoredUntagged)notes.push("Ошибок без темы исключено: "+plan.ignoredUntagged+".");
    if(plan.new)notes.push("Другие задания отличаются от исходного теста, но могли встречаться в прошлых работах.");
    $("rem-note").textContent=notes.join(" ");
    remMessage("");remButtons();
  }
  async function remPost(create, data) {
    const res=await fetch("/api/works/"+encodeURIComponent(id)+"/remediation"+(create?"":"-preview"),
      {method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},
       body:JSON.stringify(data),...(typeof AbortSignal.timeout==="function"?{signal:AbortSignal.timeout(20000)}:{})});
    const result=await res.json().catch(()=>null);
    if(!res.ok||!result){const e=new Error(result?.error||"Сервер недоступен.");e.status=res.status;throw e;}
    return result;
  }
  async function prepareRemediation() {
    const s=remStudent();
    if(stale||remBusy||!s?.submittedAt)return;
    const count=Number($("rem-count").value);
    if(!Number.isInteger(count)||count<1||count>40){remMessage("Введите целое число от 1 до 40.",true);return;}
    resetRemediation();
    const generation=remGeneration, data={studentId:s.id,count,topics:Number($("rem-topics").value),mode:$("rem-mode").value};
    remBusy=true;remButtons();remMessage("Подбираем задания по сохранённым оценкам…");
    try {
      const plan=await remPost(false,data);
      if(generation===remGeneration&&!stale){plan.request=data;showRemPlan(plan);}
    } catch(e){if(generation===remGeneration)remMessage(e.message,true);}
    finally{remBusy=false;remButtons();}
  }
  async function createRemediation() {
    if(stale||remBusy||!remPlan?.count)return;
    const plan=remPlan;
    remBusy=true;remButtons();remMessage("Создаём отдельный черновик…");
    try {
      const result=await remPost(true,{...plan.request,nonce:plan.nonce,token:plan.token});
      if(!/^[a-f0-9]{24}$/.test(result.id))throw new Error("Черновик сохранён, но не удалось открыть редактор. Проверьте список работ.");
      location.assign("/edit/"+result.id);
    } catch(e) {
      if(e.status===409||e.status===401||e.status===403){resetRemediation();}
      remMessage(e.message,true);
    } finally{remBusy=false;remButtons();}
  }
  async function request(path) {
    const res = await fetch(path,{cache:"no-store",credentials:"same-origin",
      ...(typeof AbortSignal.timeout === "function" ? {signal:AbortSignal.timeout(12000)} : {})});
    const data = await res.json().catch(()=>null);
    if (!res.ok || !data) {
      const e = new Error(data?.error || "Сервер недоступен."); e.status=res.status; throw e;
    }
    return data;
  }
  function message(value, warn=false) {
    $("message").textContent=value; $("message").hidden=!value;
    $("message").className="notice"+(warn?" warn":"");
  }
  async function refresh() {
    if (busy) return;
    busy=true; clearTimeout(timer);
    $("refresh").disabled=true;
    let again=true;
    try {
      if (!id || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
        message("Откройте нужную работу и выберите «Аналитика по темам».",true);
        again=false; return;
      }
      const next = await request("/api/works/"+encodeURIComponent(id));
      if (!Array.isArray(next.questions) || !Array.isArray(next.students)) throw new Error("Неверный ответ сервера.");
      const sig = JSON.stringify([next.title,next.group,next.subject,next.status,next.questions,
        next.students.map(s=>[s.id,s.name,s.demo,s.submittedAt,s.answers,s.grades])]);
      const changed = sig !== snapshot;
      work = next;
      stale=false;
      if (changed) {
        snapshot=sig;
        $("work-title").textContent=[work.title,work.subject,work.group].filter(Boolean).join(" · ");
        if (work.demo && !$("demo").dataset.touched && !$("dashboard").dataset.initialized) $("demo").checked=true;
        $("dashboard").dataset.initialized="yes";
        render();
      } else {$("export").disabled=!report?.selected.length;remButtons();}
      $("dashboard").hidden=false;
      $("live").className="badge active";
      $("live").textContent=work.status==="active"?"Автообновление":"Данные сохранены";
      message(!report.students.length ? "Нет участников в текущем фильтре. Выберите все участники или дождитесь сдачи работы." : "");
    } catch(e) {
      stale=true; $("export").disabled=true;remButtons();
      $("live").className="badge"; $("live").textContent="Нет связи";
      if ([401,403,404].includes(e.status)) {
        // Hide and discard previously fetched sensitive data on session expiration or deletion.
        work=null; report=null; snapshot=""; detail=null;resetRemediation();remContext="";
        $("dashboard").hidden=true;
        $("work-title").textContent="";
        $("student").replaceChildren();
        $("kpis").replaceChildren(); $("topic-rows").replaceChildren(); $("heat").replaceChildren(); $("detail-list").replaceChildren();
        $("detail-title").textContent="Разбор темы"; $("detail-context").textContent="";
        message(e.status===401||e.status===403?"Войдите в кабинет учителя заново через раздел «Работы».":"Работа больше недоступна.",true);
        again=false;
      } else message("Не удалось обновить данные. "+(work?"Показаны последние полученные результаты. ":"")+(e.message||""),true);
    } finally {
      busy=false; $("refresh").disabled=false;
      if (again) timer=setTimeout(refresh,2000);
    }
  }
  function exportCSV() {
    if (!work || stale || !report?.selected.length) return;
    const rows=[["Работа","Отчёт","Участник","Тема","Оценено","Всего заданий","Верно","Ошибки","Частично","На проверке","Без ответа","Баллы","Максимум оценённых","Максимум всех","Процент","Разных оценённых вопросов","Ориентир"]];
    function add(t,g,who,name) {
      rows.push([work.title,who,name,t.name,g.checked,g.opportunities,g.correct,g.wrong,g.partial,g.pending,g.blank,
        g.earned,g.possible,g.assigned,g.percent===null?"":A.round(g.percent),g.checkedQuestions,t.key?bands[g.band]:"Не размечено"]);
    }
    const individual=!!options().studentId;
    for(const t of sortedTopics()){
      add(t,t.group,individual?"Ученик":"Группа",individual?report.selected[0]?.name:"");
      if (!individual) t.cells.forEach((g,i)=>add(t,g,"Ученик",report.students[i].name));
    }
    const url=URL.createObjectURL(new Blob([A.csv(rows)],{type:"text/csv;charset=utf-8"}));
    const a=el("a"); a.href=url; a.download="Pulse_analytics_"+id+".csv"; document.body.append(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  if(id && /^[a-zA-Z0-9_-]{1,80}$/.test(id)) { $("back").href="/work/"+encodeURIComponent(id); $("back").textContent="← К мониторингу"; }
  $("refresh").addEventListener("click",refresh);
  $("export").addEventListener("click",exportCSV);
  for (const key of ["scope","student","demo","sort"]) $(key).addEventListener("change",()=>{
    if(key==="demo") $("demo").dataset.touched="yes";
    if (!work) return;
    render();
    if (!stale) message(!report.students.length?"Нет участников в текущем фильтре. Выберите все участники или дождитесь сдачи работы.":"");
  });
  $("rem-prepare").addEventListener("click",prepareRemediation);
  $("rem-create").addEventListener("click",createRemediation);
  for(const name of ["rem-count","rem-topics","rem-mode"]) $(name).addEventListener("change",()=>{resetRemediation();remButtons();});
  $("errors-only").addEventListener("change",()=>{if(report)renderDetail();});
  $("clear-detail").addEventListener("click",()=>{detail=null;$("details").hidden=true;});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden && !busy)refresh();});
  window.addEventListener("pagehide",()=>clearTimeout(timer));
  window.addEventListener("pageshow",e=>{if(e.persisted)refresh();});
  refresh();
})();
