"use strict";
// Regression tests for the mechanisms where a mistake costs pupils their answers or marks.
// They run the real code of the built bundles; only React, network and browser are replaced.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const L = require("./ui_lab");
const Advanced = require("./public/advanced-formats.js");

const NGROK = "lesson.ngrok-free.dev";
const SYNC = "Участник сменился. Снова войдите в работу.";

function storage(map = new Map()) {
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

// A small stand-in for the server: same revision rule, same closed/submitted rules.
function server({ eco, types = ["short", "short"] } = {}) {
  const s = {
    work: { status: "active", eco, questions: types.map((type) => ({ type, options: ["a", "b"] })) },
    student: { id: "one", answers: types.map(() => ""), revisionNumber: 0, submittedAt: null },
  };
  const requests = [];
  let offline = false, gate = null;
  async function api(endpoint, method, body) {
    requests.push({ endpoint, method, body: L.json(body) });
    if (gate) await gate;
    if (offline) throw Object.assign(Error("offline"), { status: 0 });
    if(body.controlSync)return L.json({control:s.work.control||{mode:"free"},controlRevision:s.work.controlRevision||0,controlState:s.work.controlState,status:s.work.status});
    if (body.answers) {
      if (body.revisionNumber !== s.student.revisionNumber) throw Object.assign(Error("conflict"), { status: 409 });
      s.student.answers = L.json(body.answers);
      s.student.revisionNumber++;
      if (body.submit) s.student.submittedAt = "2026-01-01T00:00:00Z";
    }
    return L.json(s);
  }
  return {
    s, api, requests,
    offline: (v) => { offline = v; },
    hold() { let open; gate = new Promise((r) => { open = r; }); return () => { gate = null; open(); }; },
    sent: () => requests.filter((r) => r.body.answers),
  };
}

function attempt(bundle, { host = "localhost", srv = server(), store = storage(), initial } = {}) {
  let timers = [], id = 0, clock = 1000000;
  const listeners = {};
  let poll;
  const compiled = L.load(bundle), claim = L.find(compiled, "pulse-celebrated-");
  const kinds = compiled.code.slice(claim.start, claim.end).match(/([\w$]+)\.kindOf\b/)[1];
  const h = L.component(bundle, SYNC, {
    api: /await ([\w$]+)\([\w$]+,"PATCH"/,
    apiStub: srv.api,
    globals: {
      [kinds]: require("./frontend/kinds"),
      location: { hostname: host },
      sessionStorage: store,
      Date: { now: () => clock },
      window: { addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener() {}, scrollTo() {} },
      document: { hidden: false, addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener() {} },
      setInterval(fn){poll=fn;return 1},clearInterval(){poll=null},
      setTimeout(fn, delay) { const t = { fn, delay, id: ++id }; timers.push(t); return t.id; },
      clearTimeout(x) { timers = timers.filter((t) => t.id !== x); },
    },
  });
  const args = ["join/test", initial || L.json(srv.s), () => {}];
  let controls = h.render(...args);
  return {
    srv, store, listeners,
    get view() { controls = h.render(...args); return controls.view; },
    change: (i, v) => controls.change(i, v),
    request: (a) => controls.request(a),
    resolve: (v) => controls.resolve(v),
    dismissCelebration: () => controls.dismissCelebration(),
    advance: (ms) => { clock += ms; },
    delay: () => { assert.equal(timers.length, 1, "ровно один запланированный запрос"); return timers[0].delay; },
    start: () => { assert.equal(timers.length, 1); return timers.shift().fn(); },
    poll: () => poll(),
    pendingTimers: () => timers.length,
    done: () => h.unmount(),
  };
}

for (const bundle of ["app", "pupil"]) {
  test(bundle + ": обрыв связи — ответы остаются, сохраняются в вкладке и уходят один раз", async () => {
    const a = attempt(bundle);
    await a.start();
    a.srv.offline(true);
    a.change(0, "мой ответ");
    await a.start();
    assert.equal(a.view.answers[0], "мой ответ");
    assert.equal(a.delay(), 3000);
    assert.match([...a.store.map.values()][0], /мой ответ/);
    a.srv.offline(false);
    a.listeners.online();
    await a.start();
    assert.equal(a.srv.s.student.answers[0], "мой ответ");
    assert.equal(a.srv.s.student.revisionNumber, 1);
    await a.start();
    assert.equal(a.srv.s.student.revisionNumber, 1, "повторной записи нет");
    assert.equal(a.store.map.size, 0, "черновик очищен после сохранения");
    a.done();
  });

  test(bundle + ": перезагрузка страницы без связи восстанавливает несохранённое", async () => {
    const store = storage(), srv = server();
    const before = attempt(bundle, { srv, store });
    await before.start();
    srv.offline(true);
    before.change(1, "черновик");
    await before.start();
    before.done();
    srv.offline(false);
    const after = attempt(bundle, { srv, store });
    assert.equal(after.view.answers[1], "черновик");
    await after.start();
    assert.equal(srv.s.student.answers[1], "черновик");
    after.done();
  });

  test(bundle + ": одновременно идёт только один запрос, набранное во время него не теряется", async () => {
    const a = attempt(bundle);
    await a.start();
    a.change(0, "1");
    const release = a.srv.hold();
    const first = a.start();
    a.change(0, "12");
    await a.start();
    assert.equal(a.srv.sent().length, 1);
    release();
    await first;
    assert.equal(a.view.answers[0], "12");
    assert.equal(a.delay(), 200);
    await a.start();
    assert.equal(a.srv.s.student.answers[0], "12");
    a.done();
  });

  test(bundle + ": изменение с другого устройства не перезаписывается молча", async () => {
    const a = attempt(bundle);
    await a.start();
    a.srv.s.student.answers[0] = "с телефона";
    a.srv.s.student.revisionNumber++;
    a.change(0, "с ноутбука");
    await a.start();
    assert.equal(a.srv.s.student.answers[0], "с телефона");
    assert.deepEqual(L.json(a.view.conflicts), [0]);
    assert.equal(a.view.answers[0], "с ноутбука");
    a.resolve(true);
    await a.start();
    assert.equal(a.srv.s.student.answers[0], "с ноутбука");
    a.done();
  });

  test(bundle + ": двойное нажатие «Сдать» сдаёт один раз", async () => {
    const a = attempt(bundle);
    await a.start();
    a.change(0, "x");
    a.request("submit");
    a.request("submit");
    await a.start();
    await a.start();
    assert.equal(a.srv.requests.filter((r) => r.body.submit).length, 1);
    assert.ok(a.srv.s.student.submittedAt);
    a.done();
  });

  test(bundle + ": режим экономии объединяет отправки, сдача уходит сразу", async () => {
    const a = attempt(bundle, { host: NGROK, srv: server({ eco: true, types: ["choice", "short"] }) });
    await a.start();
    assert.equal(a.delay(), 120000);
    a.change(0, "a");
    assert.equal(a.delay(), 1500);
    a.advance(3000);
    a.change(1, "сло");
    assert.equal(a.delay(), 1000, "не позже 4 с от первого изменения");
    a.advance(1500);
    a.change(1, "слово");
    assert.equal(a.delay(), 0);
    await a.start();
    assert.deepEqual(a.srv.sent().at(-1).body.answers, ["a", "слово"]);
    assert.equal(a.srv.sent().length, 1);
    a.request("submit");
    assert.equal(a.delay(), 0);
    await a.start();
    assert.equal(a.delay(), 300000);
    a.done();
  });

  test(bundle + ": без экономии и без ngrok интервалы прежние", async () => {
    for (const [host, eco, idle] of [[NGROK, false, 60000], ["x.trycloudflare.com", true, 5000]]) {
      const a = attempt(bundle, { host, srv: server({ eco }) });
      await a.start();
      assert.equal(a.delay(), idle);
      a.done();
    }
  });

  test(bundle + ": на паузе ответы не отправляются, после разрешения отправляются", async () => {
    const srv = server();
    srv.s.work.controlState = { paused: true };
    const a = attempt(bundle, { srv });
    await a.start();
    assert.equal(a.delay(), 5000);
    a.change(0, "на паузе");
    await a.start();
    assert.equal(srv.sent().length, 0);
    assert.equal(a.view.answers[0], "на паузе");
    assert.equal(a.delay(), 5000);
    srv.s.work.controlState = { paused: false };
    await a.start();
    await a.start();
    assert.equal(srv.s.student.answers[0], "на паузе");
    a.done();
  });

  test(bundle + ": преподаватель завершил работу — приём прекращается", async () => {
    const a = attempt(bundle);
    await a.start();
    a.srv.s.student.answers = ["сохранено раньше", ""];
    a.srv.s.student.submittedAt = "2026-01-01T00:00:00Z";
    a.srv.s.student.finishedByTeacher = true;
    a.srv.s.work.status = "closed";
    await a.start();
    assert.equal(a.view.answers[0], "сохранено раньше");
    a.change(0, "поздно");
    assert.equal(a.view.answers[0], "сохранено раньше");
    assert.equal(a.srv.sent().length, 0);
    a.done();
  });
}

for (const bundle of ["app", "pupil"]) {
  test(bundle + ": celebration waits for successful submission, survives polling and stays dismissed", async () => {
    const a=attempt(bundle);await a.start();a.srv.s.student.name="Анна";
    a.request("submit");const release=a.srv.hold();const pending=a.start();
    assert.equal(a.view.celebration,null);release();await pending;
    assert.equal(a.view.error,"");assert.ok(a.view.student.submittedAt);
    const message=a.view.celebration.message;assert.match(message,/Анна/);
    await a.start();assert.equal(a.view.celebration.message,message);
    a.dismissCelebration();assert.equal(a.view.celebration,null);await a.start();
    assert.equal(a.view.celebration,null);a.done();
  });

  test(bundle + ": failed submission has no celebration; successful retry does", async () => {
    const a=attempt(bundle);await a.start();a.srv.offline(true);a.request("submit");await a.start();
    assert.equal(a.view.celebration,null);assert.equal(a.view.student.submittedAt,null);
    a.srv.offline(false);a.request("submit");await a.start();
    assert.ok(a.view.celebration);a.done();
  });

  test(bundle + ": reload of submitted work and completion in another tab do not celebrate", async () => {
    const srv=server(),store=storage();const a=attempt(bundle,{srv,store});
    await a.start();a.request("submit");await a.start();assert.ok(a.view.celebration);a.done();
    const reload=attempt(bundle,{srv,store});assert.equal(reload.view.celebration,null);await reload.start();
    assert.equal(reload.view.celebration,null);reload.done();
    const other=attempt(bundle);await other.start();other.srv.s.student.submittedAt="from another tab";
    await other.start();assert.equal(other.view.celebration,null);other.done();
  });

  test(bundle + ": new homework attempt celebrates again; reopening the same attempt does not", async () => {
    const srv=server(),store=storage();srv.s.student.homeworkAttempt=1;srv.s.student.name="Саша";
    const a=attempt(bundle,{srv,store});await a.start();a.request("submit");await a.start();
    assert.equal(a.view.celebration.message,"Домашка сдана, Саша! 📚 Свобода!");a.dismissCelebration();
    srv.s.student.submittedAt=null;await a.start();a.request("submit");await a.start();
    assert.equal(a.view.celebration,null);a.done();
    srv.s.student.homeworkAttempt=2;srv.s.student.submittedAt=null;
    const retry=attempt(bundle,{srv,store});await retry.start();retry.request("submit");await retry.start();
    assert.equal(retry.view.celebration.message,"Домашка сдана, Саша! 📚 Свобода!");retry.done();
  });

  test(bundle + ": server conflict and teacher-forced completion do not celebrate", async () => {
    const a=attempt(bundle);await a.start();a.srv.s.student.revisionNumber++;
    a.srv.s.student.finishedByTeacher=true;a.srv.s.student.submittedAt="teacher";
    a.request("submit");await a.start();assert.equal(a.view.celebration,null);a.done();
  });

  test(bundle + ": celebration is safe when browser storage is disabled", async () => {
    const store={getItem(){throw Error("disabled")},setItem(){throw Error("disabled")},removeItem(){throw Error("disabled")}};
    const a=attempt(bundle,{store});await a.start();a.request("submit");await a.start();
    assert.equal(a.view.error,"");assert.ok(a.view.celebration);a.dismissCelebration();
    a.srv.s.student.submittedAt=null;await a.start();a.request("submit");await a.start();
    assert.equal(a.view.celebration,null);a.done();
  });
}

function controlled(bundle, { mode, store = storage(), respond, fullscreen, attempt } = {}) {
  const sent = [], listeners = {}, made = [];
  let timers = [], id = 0, offline = false, refreshed = 0;
  const element = (tag) => {
    const e = { tag, children: [], open: false, hidden: false, textContent: "", events: {},
      append(...n) { this.children.push(...n); }, setAttribute() {}, remove() { this.removed = true; },
      showModal() { this.open = true; }, close() { this.open = false; },
      addEventListener(n, f) { this.events[n] = f; }, removeEventListener() {} };
    made.push(e);
    return e;
  };
  const on = (n, f) => { listeners[n] = f; };
  const off = (n) => { delete listeners[n]; };
  const document = { hidden: false, fullscreenEnabled: !!fullscreen, fullscreenElement: null, documentElement: fullscreen || {}, body: element("body"),
    createElement: element, hasFocus: () => true, querySelector: () => ({ contains: node => !!node }), addEventListener: on, removeEventListener: off };
  const h = L.component(bundle, "pulse-events-", {
    globals: {
      document, sessionStorage: store, location: { hostname: "localhost" }, AbortSignal,
      window: { addEventListener: on, removeEventListener: off, getSelection: () => null },
      setInterval(){return 1},clearInterval(){},
      setTimeout(fn, delay) { const t = { fn, delay, id: ++id }; timers.push(t); return t.id; },
      clearTimeout(x) { timers = timers.filter((t) => t.id !== x); },
      fetch: async (url, o) => {
        sent.push({ url, method: o.method, body: JSON.parse(o.body) });
        if (offline) throw Error("offline");
        return { ok: true, status: 200, json: async () => respond ? respond(sent.at(-1).body) : { controlState: { paused: false, seq: sent.length, exits: 0 } } };
      },
    },
  });
  const config = { mode, tabs: mode !== "free", copy: mode !== "free", paste: mode !== "free", full: mode === "exam", shuffle: false };
  const view = { student: { id: "s1", submittedAt: null, ...(attempt ? {homeworkAttempt:attempt} : {}) }, work: { status: "active", control: config, controlState: { paused: false, seq: 0, exits: 0, out: 0 } } };
  const draw = () => h.render(h.react.React, "join/test", view, true, () => { refreshed++; });
  draw();
  const dialog = () => made.find((e) => e.tag === "dialog"&&!e.removed);
  const inside = (tag) => dialog().children.find((e) => e.tag === tag);
  return {
    sent, store, view, listeners, draw, timers: () => timers, document,
    offline: (v) => { offline = v; },
    get refreshed() { return refreshed; },
    screen:draw,
    dialog, title: () => inside("h2").textContent, info: () => inside("p").textContent, note: () => inside("small").textContent, button: () => inside("button"),
    runTimers(delay = 0) { const due=timers.filter(t=>t.delay===delay);timers=timers.filter(t=>t.delay!==delay);due.forEach(t=>t.fn()); },
    warningState: () => JSON.parse([...store.map].find(([k])=>k.startsWith("pulse-warnings-"))?.[1]||"null"),
    fire: (n, e) => listeners[n] && listeners[n](e),
    hide(v) { document.hidden = v; listeners.visibilitychange(); },
    done: () => h.unmount(),
  };
}

for (const bundle of ["app", "pupil"]) {
  test(bundle + ": свободный режим предупреждает локально без событий и запретов", () => {
    const c = controlled(bundle, { mode: "free" });
    assert.equal(c.title(), "Антихитрец");
    assert.match(c.info(), /Ошибаться разрешено, мухлевать — нет!/);
    assert.equal(c.button().textContent, "Закрыть");c.button().onclick();
    let blocked=0;
    const e={target:{closest:()=>null},preventDefault(){blocked++},stopImmediatePropagation(){}};
    c.fire("copy",e);c.runTimers();
    assert.match(c.title(), /Опа! Что это/);assert.equal(c.warningState().count,1);
    c.button().onclick();c.hide(true);c.hide(false);c.runTimers();
    assert.equal(c.warningState().count,2);
    assert.equal(blocked,0);assert.equal(c.sent.length,0);
    c.done();
  });

  test(bundle + ": контролируемый режим отмечает уход, возврат, копирование и вставку", async () => {
    const c = controlled(bundle, { mode: "watch" });
    assert.equal(c.title(), "Контролируемый режим");
    c.button().onclick();
    assert.equal(c.dialog().open, false);
    c.hide(true); await L.tick();
    c.hide(false); await L.tick();
    c.runTimers();assert.match(c.title(), /Опа! Что это/);
    assert.deepEqual(c.sent.map((s) => s.body.controlEvent.kind), ["hidden", "back"]);
    assert.ok(c.sent.every((s) => s.url === "/api/join/test" && s.method === "PATCH"));
    assert.deepEqual(Object.keys(c.sent[0].body).sort(), ["controlEvent", "studentId"]);
    assert.equal(c.sent[0].body.studentId, "s1");
    c.button().onclick();
    let blocked = 0;
    const event = { target: { closest: () => null }, preventDefault() { blocked++; }, stopImmediatePropagation() {} };
    c.fire("copy", event); c.runTimers();await L.tick();c.button().onclick();
    const answer={...event,target:{closest:selector=>selector.includes("textarea")?{}:null}};
    c.fire("paste", answer); c.runTimers();await L.tick();
    assert.equal(blocked, 2);
    assert.deepEqual(c.sent.slice(2).map((s) => s.body.controlEvent.kind), ["copy", "paste"]);
    c.done();
  });

  test(bundle + ": экзамен — пауза без кнопки продолжения и снятие только преподавателем", async () => {
    const c = controlled(bundle, { mode: "exam", respond: () => ({ controlState: { paused: true, seq: 5, exits: 3 } }) });
    assert.equal(c.title(), "Экзаменационный режим");
    c.button().onclick();
    c.hide(true); await L.tick();
    assert.equal(c.title(), "Тест на паузе");
    assert.equal(c.button().hidden, true);
    c.button().onclick();
    assert.equal(c.dialog().open, true, "ученик не может снять паузу сам");
    c.view.work = { ...c.view.work, controlState: { paused: false, seq: 6, exits: 3 } };
    c.draw();
    assert.equal(c.dialog().open, false);
    assert.equal(c.refreshed, 1);
    c.done();
  });

  test(bundle + ": события контроля без связи не теряются и не дублируются", async () => {
    const store = storage();
    const c = controlled(bundle, { mode: "watch", store });
    c.button().onclick();
    c.offline(true);
    c.hide(true); await L.tick();
    assert.equal(c.sent.length, 1);
    assert.equal(JSON.parse(store.map.get("pulse-events-s1-0")).length, 1);
    c.offline(false);
    c.fire("online"); await L.tick(); await L.tick();
    assert.equal(c.sent.length, 2);
    assert.ok(c.sent[0].body.controlEvent.id);
    assert.equal(c.sent[1].body.controlEvent.id, c.sent[0].body.controlEvent.id, "повтор с тем же номером события");
    assert.equal(store.map.has("pulse-events-s1-0"), false);
    c.done();
  });
}

// Exercise the actual observer in both shipped entry points.
for (const bundle of ["app", "pupil"]) {
  const target = (type) => ({ closest: selector => {
    if (selector === "[data-pulse-task]") return type === "text" ? {} : null;
    if (selector.includes("textarea")) return type === "answer" ? {} : null;
    if (selector.includes(".stu-player")) return type === "audio" || type === "chat" ? {} : null;
    return null;
  }});
  const gesture = (type = "text", extra = {}) => ({target:target(type),blocked:0,
    preventDefault(){this.blocked++},stopImmediatePropagation(){},...extra});

  test(bundle + ": paste/beforeinput and context-menu paste count once, keep native action in free mode", () => {
    const c=controlled(bundle,{mode:"free"});c.button().onclick();
    c.fire("contextmenu",gesture());
    const paste=gesture("answer");c.fire("paste",paste);
    c.fire("beforeinput",gesture("answer",{inputType:"insertFromPaste"}));c.runTimers();
    assert.equal(c.warningState().count,1);assert.equal(paste.blocked,0);
    assert.equal(c.warningState().last.paste>=0,true);assert.equal(c.sent.length,0);
    assert.equal(c.button().textContent,"Закрыть");c.done();
  });

  test(bundle + ": watch blocks one paste/drop gesture and sends exactly one existing event", async () => {
    const c=controlled(bundle,{mode:"watch"});c.button().onclick();
    const paste=gesture("answer"),before=gesture("answer",{inputType:"insertFromPaste"});
    c.fire("paste",paste);c.fire("beforeinput",before);c.runTimers();await L.tick();
    assert.equal(paste.blocked,1);assert.equal(before.blocked,1);
    assert.equal(c.warningState().count,1);assert.deepEqual(c.sent.map(x=>x.body.controlEvent.kind),["paste"]);
    c.button().onclick();
    c.fire("drop",gesture("answer",{dataTransfer:{types:["text/plain"]}}));
    c.fire("beforeinput",gesture("answer",{inputType:"insertFromDrop"}));c.runTimers();await L.tick();
    assert.equal(c.warningState().count,2);assert.deepEqual(c.sent.map(x=>x.body.controlEvent.kind),["paste","paste"]);
    c.done();
  });

  test(bundle + ": escalation, phrase rotation and count survive reload; new homework attempt resets", () => {
    const store=storage();let c=controlled(bundle,{mode:"free",store,attempt:1});c.button().onclick();
    const headings=[/Опа! Что это/,/Опять\?/,/начинает подозревать/,/Миссия/,/Агент 007/,/Агент 007/];
    let previous;
    headings.forEach((heading,i)=>{
      c.fire("copy",gesture());c.runTimers();
      assert.match(c.title(),heading);assert.equal(c.warningState().count,i+1);
      assert.notEqual(c.info(),previous);previous=c.info();c.button().onclick();
    });c.done();
    c=controlled(bundle,{mode:"free",store,attempt:1});assert.equal(c.dialog().open,false);
    c.fire("copy",gesture());c.runTimers();assert.match(c.title(),/Агент 007/);
    assert.equal(c.warningState().count,7);assert.notEqual(c.info(),previous);c.done();
    c=controlled(bundle,{mode:"free",store,attempt:2});assert.equal(c.dialog().open,true);
    c.button().onclick();c.fire("copy",gesture());c.runTimers();assert.match(c.title(),/Опа! Что это/);c.done();
  });

  test(bundle + ": own editing, chat, audio and answer context menu do not trigger warnings", () => {
    const c=controlled(bundle,{mode:"watch"});c.button().onclick();
    for(const type of ["answer","chat","audio"]) {
      c.fire("copy",gesture(type));c.fire("cut",gesture(type));c.fire("contextmenu",gesture(type));
    }
    c.fire("paste",gesture("chat"));c.fire("paste",gesture("audio"));
    for(const inputType of ["insertText","deleteContentBackward","insertCompositionText","historyUndo"])
      c.fire("beforeinput",gesture("answer",{inputType}));
    c.fire("dragstart",gesture("answer"));
    c.fire("drop",gesture("answer",{dataTransfer:{types:["text/plain"]}}));c.fire("dragend",gesture("answer"));
    c.runTimers();assert.equal(c.warningState().count,0);assert.equal(c.sent.length,0);assert.equal(c.dialog().open,false);c.done();
  });

  test(bundle + ": cut, text drop, context and print use distinct phrases; no new server event kinds", () => {
    const c=controlled(bundle,{mode:"free"});c.button().onclick();
    for(const kind of ["cut","drop","context","print"]) {
      if(kind==="print"){c.fire("beforeprint");c.fire("beforeprint");c.fire("afterprint");c.fire("afterprint")}
      else c.fire(kind==="context"?"contextmenu":kind,gesture(kind==="drop"?"answer":"text",{dataTransfer:{types:["text/plain"]}}));
      c.runTimers();assert.ok(c.warningState().last[kind]>=0);c.button().onclick();
    }
    assert.equal(c.warningState().count,4);assert.equal(c.sent.length,0);c.done();
  });

  test(bundle + ": a server pause replaces a joke and cannot be dismissed", () => {
    const c=controlled(bundle,{mode:"exam"});c.button().onclick();
    c.fire("contextmenu",gesture());c.runTimers();assert.match(c.title(),/Опа! Что это/);
    c.view.work={...c.view.work,controlState:{paused:true,seq:3,exits:3}};c.draw();
    assert.equal(c.title(),"Тест на паузе");assert.equal(c.button().hidden,true);
    c.button().onclick();assert.equal(c.title(),"Тест на паузе");
    c.fire("copy",gesture());c.runTimers();assert.equal(c.warningState().count,1);c.done();
  });

  test(bundle + ": returning and printing reuse an already open warning without losing an action", () => {
    const c=controlled(bundle,{mode:"free"});c.button().onclick();
    c.fire("copy",gesture());c.runTimers();
    c.hide(true);c.hide(false);c.runTimers();
    assert.equal(c.warningState().count,2);assert.ok(c.warningState().last.away>=0);assert.match(c.title(),/Опять\?/);
    c.fire("beforeprint");c.fire("afterprint");c.runTimers();
    assert.equal(c.warningState().count,3);assert.ok(c.warningState().last.print>=0);assert.equal(c.sent.length,0);c.done();
  });

  test(bundle + ": exam departure hint uses server cycle, keeps jokes and yields to pause", async () => {
    let cycle=0,seq=0;
    const c=controlled(bundle,{mode:"exam",respond:body=>{
      const hidden=body.controlEvent.kind==="hidden";
      if(hidden)cycle++;
      return {controlState:{paused:cycle>=3,seq:++seq,cycle,exits:cycle,out:hidden?1:0}};
    }});
    c.button().onclick();c.fire("copy",gesture());c.runTimers();await L.tick();
    assert.equal(c.note(),"");c.button().onclick();
    for(const n of [1,2]){
      c.hide(true);await L.tick();c.hide(false);await L.tick();c.runTimers();
      assert.equal(c.note(),"Предупреждение "+n+" из 3");
      assert.ok(c.warningState().last.away>=0);
      assert.equal(c.warningState().count,n+1,"local joke count differs from server cycle");
      assert.match(c.title(),n===1?/Опять\?/:/начинает подозревать/);
      c.button().onclick();
    }
    c.hide(true);await L.tick();c.hide(false);await L.tick();c.runTimers();
    assert.equal(c.title(),"Тест на паузе");assert.equal(c.button().hidden,true);
    assert.doesNotMatch(c.note(),/Предупреждение/);c.done();
  });

  for(const mode of ["free","watch"])test(bundle+": departure in "+mode+" has no exam counter",async()=>{
    const c=controlled(bundle,{mode});c.button().onclick();
    c.hide(true);await L.tick();c.hide(false);await L.tick();c.runTimers();
    assert.ok(c.warningState().last.away>=0);assert.equal(c.note(),"");c.done();
  });
}

const buttons = (tree, label) => L.all(tree, (n) => n.type === "button" && L.text(n) === label);
const input = (tree, name) => L.all(tree, (n) => n.type === "input" && n.props.name === name)[0];

async function finishDialog(info, work = { id: "w1", status: "active" }) {
  const calls = [], performed = [];
  const h = L.component("app", "pf-modal", {
    api: /([\w$]+)\("works\/"\+[\w$.]+\+"\/finish"\)/,
    apiStub: async (...a) => { calls.push(a); return info; },
  });
  const props = { work, perform: async (v) => performed.push(L.json(v)), close() {} };
  h.render(props);
  await L.tick();
  return { calls, performed, draw: () => h.render(props) };
}
const base = { version: "v1", closed: false, unfinished: 2, submitted: 1, homework: 0, empty: 1, guests: 0, publish: false, practice: false };

test("завершение работы: автосдача по умолчанию, результаты скрыты, пока не отмечено", async () => {
  const d = await finishDialog(base);
  assert.deepEqual(L.json(d.calls[0]), ["works/w1/finish"]);
  let tree = d.draw();
  assert.equal(input(tree, "complete").props.checked, true);
  assert.equal(input(tree, "publish").props.checked, false);
  assert.equal(input(tree, "practice").props.disabled, true);
  await buttons(tree, "Завершить")[0].props.onClick();
  assert.deepEqual(d.performed[0], { version: "v1", complete: true, publish: false, practice: false });
});

test("публикация результатов включает работу над ошибками по выбору", async () => {
  const d = await finishDialog({ ...base, closed: true, unfinished: 0, publish: true, practice: true }, { id: "w1", status: "closed" });
  let tree = d.draw();
  assert.equal(input(tree, "complete").props.disabled, true);
  await buttons(tree, "Сохранить")[0].props.onClick();
  assert.deepEqual(d.performed[0], { version: "v1", complete: false, publish: true, practice: true });
});

test("преподаватель разрешает продолжить и меняет режим через прежние адреса сервера", async () => {
  const calls = [];
  const make = () => L.component("app", "pc-board", {
    api: /await ([\w$]+)\("works\/"/,
    apiStub: async (...a) => { calls.push(L.json(a)); return {...work,students:[]}; },
    globals: { PulseAdvanced: Advanced, CustomEvent: class {}, window: { dispatchEvent() {},confirm:()=>true } },
  });
  const work = { id: "w1", status: "active", control: { mode: "exam", tabs: true }, questions: [{ type: "short", points: 1 }],
    students: [{ id: "s1", name: "Alex", answers: ["x"], grades: [null], submittedAt: null, lastSeen: new Date().toISOString() }],
    monitor: { s1: { paused: true, exits: 3, out: 0, events: [] } } };
  const h = make(), props = { w: work, refresh() {}, select() {} };
  await buttons(h.render(props), "Разрешить продолжить")[0].props.onClick();
  assert.deepEqual(calls[0], ["works/w1/resume", "POST", { id: "s1", cycle: 3 }]);
  const empty = make(), before = { w: { ...work, students: [], monitor: {} }, refresh() {}, select() {} };
  buttons(empty.render(before), "Настроить")[0].props.onClick();
  await buttons(empty.render(before), "Сохранить режим")[0].props.onClick();
  assert.deepEqual(calls[1], ["works/w1"]);
  assert.deepEqual(calls[2], ["works/w1", "PATCH", { control: { mode: "exam", tabs: true },expectedControlRevision:0,controlCounts:{working:0,submitted:0} }]);
});

test("три режима задают прежние настройки контроля", () => {
  const h = L.component("app", "Режим контроля");
  const changes = [];
  const tree = h.render({ r: h.react.React, config: { mode: "free" }, change: (v) => changes.push(L.json(v)) });
  const select = L.all(tree, (n) => n.type === "select")[0];
  for (const value of ["free", "watch", "exam"]) select.props.onChange({ target: { value } });
  assert.deepEqual(changes, [
    { mode: "free", tabs: false, copy: false, paste: false, full: false, shuffle: false },
    { mode: "watch", tabs: true, copy: true, paste: true, full: false, shuffle: false },
    { mode: "exam", tabs: true, copy: true, paste: true, full: true, shuffle: false },
  ]);
});

for (const bundle of ["app", "pupil"]) {
  test(bundle + ": работа над ошибками строится по неверным ответам и отключается преподавателем", () => {
    const h = L.component(bundle, "ew-report", { globals: { window: { location: { search: "", hash: "" } } } });
    const results = h.render(h.react.React, "answer-field", () => true, (q, v) => v, () => "key", () => "1 янв.", () => "10:00");
    const work = { questions: [{ type: "tf", prompt: "Верный", answer: "a", points: 1 }, { type: "tf", prompt: "Ошибочный", answer: "a", points: 1 }] };
    const student = { grades: [1, 0], answers: ["a", "b"], submittedAt: "2026-01-01" };
    const frozen = JSON.stringify(student);
    const draw = (w, s = student) => h.react.render(() => results({ work: w, student: s }));
    assert.equal(buttons(draw({ ...work, practiceEnabled: false }), "Работа над ошибками · 1").length, 0);
    assert.match(L.text(draw(work, { ...student, finishedByTeacher: true })), /Работу завершил преподаватель/);
    buttons(draw(work), "Работа над ошибками · 1")[0].props.onClick();
    const round = draw(work);
    assert.match(L.text(round), /Задание 1 из 1/);
    assert.match(L.text(round), /Ошибочный/);
    assert.equal(JSON.stringify(student), frozen, "оценки не меняются");
  });
}

test("меню преподавателя: разделы с корзиной, на отдельных страницах обычные переходы", () => {
  // Four main sections first, the rest under «Ещё».
  const expected = ["/", "/audio.html", "/students", "/reports", "/ai", "/bank.html", "/knowledge.html", "/adaptive.html", "/desk.html", "/smart.html", "/trash"];
  const h = L.component("app", "Разделы преподавателя", { globals: { pulseStandalone: null } });
  const links = L.all(h.render("/reports"), (n) => n.type === "a");
  assert.deepEqual(links.map((n) => n.props.href), expected);
  assert.deepEqual(links.filter((n) => n.props.className === "on").map((n) => n.props.href), ["/reports"]);
  assert.deepEqual(links.filter((n) => n.props.onClick).map((n) => n.props.href), ["/", "/students", "/reports", "/ai", "/trash"]);
});

test("«Я проверил все вопросы» меняет только отметки проверки", () => {
  const h = L.component("app", "check-all-reviews");
  const questions = [{ prompt: "a", review: { state: "manual" } }, { prompt: "b" }];
  const changes = [];
  const tree = h.render({ questions, change: (v) => changes.push(L.json(v)), disabled: false });
  L.all(tree, (n) => n.type === "input")[0].props.onChange({ target: { checked: true } });
  assert.deepEqual(changes[0].questions, [{ prompt: "a", review: { state: "reviewed" } }, { prompt: "b" }]);
});

test("панель ngrok: переключатель экономии и переход на Cloudflare идут по прежним адресам", async () => {
  const calls = [];
  let confirmed = false;
  const h = L.component("app", "ng-panel", {
    api: /await ([\w$]+)\("tunnel\/"/,
    apiStub: async (...a) => { calls.push(L.json(a)); return {}; },
    globals: { confirm: () => confirmed, Intl },
  });
  const lesson = { busy: false, update: async () => {}, status: { provider: "ngrok", state: "ready", usage: {}, guard: { eco: false, run: 7, available: false } } };
  const click = async (label) => { await L.all(h.render({ lesson }), (n) => n.type === "button" && L.text(n) === label)[0].props.onClick(); await L.tick(); };
  await click("Экономия выключена");
  await click("Перейти на Cloudflare");
  assert.deepEqual(calls, [["tunnel/economy", "POST", { enabled: true }]]);
  confirmed = true;
  await click("Перейти на Cloudflare");
  assert.deepEqual(calls[1], ["tunnel/switch-cloudflare", "POST", { confirm: true, run: 7 }]);
});

test("счётчики «Верно» и «Ошибок» считаются по выставленным баллам", () => {
  const h = L.component("app", "Без полного ответа — ");
  const tree = h.render({ profile: { cells: ["correct", "wrong", "blank"], count: { correct: 1, wrong: 1, partial: 0, pending: 0, blank: 1 } } });
  assert.match(L.text(tree), /Верно 1\/3/);
  assert.match(L.text(tree), /Ошибок 1\/3/);
});

for (const bundle of ["app", "pupil"]) {
  test(bundle + ": экзамен просит полный экран и отмечает выход из него; отказ браузера не мешает тесту", async () => {
    let requested = 0;
    const c = controlled(bundle, { mode: "exam", fullscreen: { requestFullscreen: async () => { requested++; } } });
    c.button().onclick();
    assert.equal(requested, 1);
    c.document.fullscreenElement = c.document.documentElement; c.fire("fullscreenchange");
    c.document.fullscreenElement = null; c.fire("fullscreenchange"); await L.tick();
    assert.deepEqual(c.sent.map((s) => s.body.controlEvent.kind), ["full"]);
    c.done();
    const refused = controlled(bundle, { mode: "exam", fullscreen: { requestFullscreen: async () => { throw Error("denied"); } } });
    refused.button().onclick(); await L.tick();
    assert.equal(refused.dialog().open, false);
    assert.equal(refused.sent.length, 0);
    refused.done();
  });
}

for(const bundle of ["app","pupil"]){
 test(bundle+": live policy rebinds options, versions events and removes the old pause",async()=>{
   const c=controlled(bundle,{mode:"exam"});c.button().onclick();
   c.view.work.controlState={paused:true,seq:5,cycle:3,out:0};c.draw();
   assert.equal(c.title(),"Тест на паузе");
   c.view.work={...c.view.work,control:{mode:"free"},controlRevision:1,controlState:{paused:false,seq:6,out:0}};
   c.draw();assert.equal(c.dialog().open,false);
   c.view.work={...c.view.work,control:{mode:"watch",tabs:false,copy:false,paste:false,full:false},controlRevision:2};c.draw();
   c.hide(true);c.hide(false);await L.tick();assert.equal(c.sent.length,0);
   c.button().onclick();
   c.view.work={...c.view.work,control:{...c.view.work.control,tabs:true},controlRevision:3};c.draw();
   c.hide(true);await L.tick();assert.equal(c.sent.at(-1).body.controlEvent.revision,3);
   assert.equal(c.sent.at(-1).body.controlEvent.kind,"hidden");c.done();
 });
 test(bundle+": denied fullscreen leaves a visible gesture button and no violation",async()=>{
   let requests=0;
   const c=controlled(bundle,{mode:"exam",fullscreen:{requestFullscreen:async()=>{requests++;throw Error("gesture required")}}});
   c.button().onclick();await L.tick();
   assert.equal(c.screen().screenNeeded,true);
   assert.equal(c.sent.length,0);assert.equal(requests,1);
   await c.screen().requestScreen();await L.tick();
   assert.equal(requests,2);assert.equal(c.sent.length,0);c.done();
 });
 test(bundle+": lightweight policy poll preserves unsaved answers and resumes their save",async()=>{
   const srv=server();srv.s.work.controlState={paused:true,seq:4};srv.s.work.controlRevision=1;
   const a=attempt(bundle,{srv});await a.start();a.change(0,"мой несохранённый ответ");
   srv.s.work.controlState={paused:false,seq:5};srv.s.work.control={mode:"free"};srv.s.work.controlRevision=2;
   await a.poll();
   assert.equal(srv.requests.at(-1).body.controlSync,true);
   assert.equal(srv.requests.at(-1).body.answers,undefined);
   assert.equal(a.view.answers[0],"мой несохранённый ответ");
   assert.equal(a.view.work.controlRevision,2);assert.equal(a.delay(),0);
   await a.start();assert.equal(srv.s.student.answers[0],"мой несохранённый ответ");a.done();
 });
}
