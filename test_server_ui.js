"use strict";
// End-to-end: the built pupil code talks to the real server.py on 127.0.0.1.
// The server gets an empty temporary data folder with invented pupils; no tunnel is started.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn } = require("node:child_process");
const { test } = require("node:test");
const L = require("./ui_lab");

async function startServer() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "pulse-e2e-"));
  const child = spawn("python3", ["server.py", "--tunnel", "--port", "0"], {
    cwd: __dirname,
    env: { PATH: process.env.PATH, HOME: data, PULSE_DATA: data, PULSE_OPENAI_ENABLED: "0", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1" },
  });
  let out = "";
  const base = await new Promise((resolve, reject) => {
    const read = (d) => { out += d; const m = out.match(/http:\/\/127\.0\.0\.1:\d+/); if (m && /Не закрывайте окно/.test(out)) resolve(m[0]); };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", () => reject(Error("сервер не запустился: " + out.slice(-800))));
  });
  return { base, data, stop: async () => {
    child.removeAllListeners("exit");
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Pulse did not stop before fixture cleanup")), 5000);
        child.once("exit", () => { clearTimeout(timer); resolve(); });
        child.kill("SIGTERM");
      });
    }
    fs.rmSync(data, { recursive: true, force: true });
  } };
}

// A browser-like client: keeps cookies and can lose the connection.
function client(base) {
  const jar = new Map(), log = [];
  const net = { offline: false };
  async function request(url, options = {}) {
    if (net.offline) throw Error("offline");
    const headers = { ...(options.headers || {}), Origin: base };
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => k + "=" + v).join("; ");
    const response = await fetch(base + url, { method: options.method, headers, body: options.body });
    for (const c of response.headers.getSetCookie()) {
      const [pair] = c.split(";"), i = pair.indexOf("=");
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    log.push({ url, method: options.method || "GET", status: response.status, body: options.body && JSON.parse(options.body) });
    return response;
  }
  async function api(p, method = "GET", body) {
    const r = await request("/api/" + p, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const value = await r.json();
    if (!r.ok) throw Object.assign(Error(value.error), { status: r.status });
    return value;
  }
  return { request, api, log, net };
}

function pupilPage(bundle, browser, endpoint, initial) {
  let timers = [], id = 0;
  const events = {};
  const compiled = L.load(bundle), claim = L.find(compiled, "pulse-celebrated-");
  const kinds = compiled.code.slice(claim.start, claim.end).match(/([\w$]+)\.kindOf\b/)[1];
  const h = L.component(bundle, "Участник сменился. Снова войдите в работу.", {
    globals: {
      [kinds]: require("./frontend/kinds"),
      location: { hostname: "127.0.0.1" }, AbortSignal, Event,
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetch: browser.request,
      window: { addEventListener: (n, f) => { events[n] = f; }, removeEventListener() {}, scrollTo() {}, dispatchEvent() {} },
      document: { hidden: false, addEventListener() {}, removeEventListener() {} },
      setInterval(){return 1},clearInterval(){},
      setTimeout(fn, delay) { const t = { fn, delay, id: ++id }; timers.push(t); return t.id; },
      clearTimeout(x) { timers = timers.filter((t) => t.id !== x); },
    },
  });
  const args = [endpoint, initial, () => {}];
  let controls = h.render(...args);
  return {
    get view() { controls = h.render(...args); return controls.view; },
    change: (i, v) => controls.change(i, v),
    request: (a) => controls.request(a),
    // The request helper of the bundle also uses a timer-free AbortSignal, so one queued sync runs here.
    async sync() { assert.equal(timers.length, 1, "запланирована одна синхронизация"); await timers.shift().fn(); },
    done: () => h.unmount(),
  };
}

const bundles = ["pupil", "app"];
test("готовый интерфейс ученика работает с настоящим сервером", async (t) => {
  const server = await startServer();
  try {
    const teacher = client(server.base);
    const password = fs.readFileSync(path.join(server.data, "teacher.txt"), "utf8").trim();
    await teacher.api("teacher/login", "POST", { password });
    for (const bundle of bundles) {
      await t.test(bundle + ": сохранение, обрыв связи, пауза, разрешение, завершение и публикация", async () => {
        const work = await teacher.api("works", "POST", {
          title: "Demo " + bundle, status: "active", showResults: false,
          control: { mode: "exam", tabs: true, copy: true, paste: true, full: false, shuffle: false },
          questions: [
            { type: "short", prompt: "2+3", answer: "5", options: [], points: 1 },
            { type: "short", prompt: "3+3", answer: "6", options: [], points: 1 },
          ],
        });
        assert.equal(work.control.mode, "exam");
        const browser = client(server.base);
        const endpoint = "join/" + work.code;
        const joined = await browser.api(endpoint + "/login", "POST", { name: "Демо Ученик " + bundle, pin: "246810" });
        const page = pupilPage(bundle, browser, endpoint, joined);
        const onServer = async () => (await teacher.api("works/" + work.id)).students[0];
        const settle = async () => { await page.sync(); };
        await settle();

        page.change(0, "5");
        await settle();
        assert.deepEqual((await onServer()).answers, ["5", ""]);

        browser.net.offline = true;
        page.change(1, "6");
        await settle();
        assert.equal(page.view.answers[1], "6");
        assert.equal((await onServer()).answers[1], "");
        const revision = (await onServer()).revisionNumber;
        browser.net.offline = false;
        await settle();
        await settle();
        assert.deepEqual((await onServer()).answers, ["5", "6"]);
        assert.equal((await onServer()).revisionNumber, revision + 1, "ответы записаны один раз");

        // Three page exits pause the exam (the same request the pupil observer sends).
        let n = 0;
        const event = (kind) => browser.api(endpoint, "PATCH", { studentId: joined.student.id, homeworkAttempt: joined.student.homeworkAttempt, controlEvent: { kind, id: "demo-" + bundle + "-" + ++n } });
        for (let i = 0; i < 3; i++) { await event("hidden"); await event("back"); }
        await settle();
        assert.equal(page.view.work.controlState.paused, true);
        page.change(0, "55");
        await settle();
        assert.equal((await onServer()).answers[0], "5", "на паузе сервер ответ не получает");
        assert.equal(page.view.answers[0], "55");

        const monitor = (await teacher.api("works/" + work.id)).monitor[joined.student.id];
        assert.equal(monitor.paused, true);
        await teacher.api("works/" + work.id + "/resume", "POST", { id: joined.student.id, cycle: monitor.exits });
        await settle();
        await settle();
        assert.equal((await onServer()).answers[0], "55");

        const info = await teacher.api("works/" + work.id + "/finish");
        assert.equal(info.unfinished, 1);
        const result = await teacher.api("works/" + work.id + "/finish", "POST", { version: info.version, complete: true, publish: true, practice: true });
        assert.equal(result.completed, 1);
        await settle();
        assert.ok(page.view.student.submittedAt);
        assert.equal(page.view.student.finishedByTeacher, true);
        assert.equal(page.view.work.showResults, true);
        assert.deepEqual(L.json(page.view.student.grades), [0, 1]);
        page.change(0, "5");
        assert.equal(page.view.answers[0], "55", "после завершения ответ не меняется");
        assert.ok(browser.log.every((r) => r.status < 400 || r.status === 409), "сервер не отклонил ни одного запроса");
        page.done();
      });
    }
  } finally {
    await server.stop();
  }
});
