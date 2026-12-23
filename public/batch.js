"use strict";
// Several tests at once: each JSON becomes its own draft, recordings are paired with it by file name.
(() => {
  const SOUND = /\.(mp3|m4a|wav)$/i;
  const stem = (name) => name.replace(/\.[^.]+$/, "").normalize("NFC").trim().toLowerCase();
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });

  // For every recording: the index of its test, or -1. "pets.mp3" and "pets 2.mp3" both belong to "pets.json".
  function pair(tests, sounds) {
    const names = tests.map(stem);
    return sounds.map((sound) => {
      const full = stem(sound);
      const exact = names.indexOf(full);
      if (exact >= 0) return exact;
      const numbered = /^(.*?)(?:\s*[ _-]\s*\d{1,2}|\s*\(\d{1,2}\))$/.exec(full);
      return numbered ? names.indexOf(numbered[1].trim()) : -1;
    });
  }
  if (typeof module !== "undefined") module.exports = { pair };
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  const mb = (bytes) => (bytes / 1048576).toFixed(2).replace(".", ",") + " МБ";
  let tests = [], sounds = [], busy = false, done = false;

  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  async function api(path, body) {
    const r = await fetch("/api/" + path, {
      method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) throw Error(data?.error || "Нет ответа от сервера.");
    return data;
  }
  const base64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(Error("Не удалось прочитать файл."));
    reader.readAsDataURL(file);
  });
  const attached = (i) => sounds.filter((s) => s.test === i);
  const ready = () => tests.filter((t) => t.work);

  function draw() {
    const list = $("batch-tests");
    list.replaceChildren();
    tests.forEach((t, i) => {
      const box = el("div", undefined, "batch-row");
      box.append(el("strong", t.work ? t.work.title : t.file.name));
      if (t.error) box.append(el("span", "Не будет создан: " + t.error, "batch-bad"));
      else {
        const names = attached(i).map((s) => s.file.name);
        box.append(el("small", t.file.name + " · вопросов: " + t.work.questions.length));
        box.append(el("span", names.length ? "Записи: " + names.join(", ") : "Без записи", names.length ? "batch-good" : "batch-bad"));
        if (t.warnings.length) box.append(el("small", "Замечания: " + t.warnings.join(" ")));
      }
      if (t.status) box.append(el("span", t.status, t.failed ? "batch-bad" : "batch-good"));
      if (t.id) {
        const link = el("a", "Открыть в редакторе", "text-btn");
        link.href = "/edit/" + encodeURIComponent(t.id);
        link.target = "_blank";
        box.append(link);
      }
      list.append(box);
    });
    const files = $("batch-sounds");
    files.replaceChildren();
    for (const sound of sounds) {
      const label = el("label", undefined, "batch-sound");
      label.append(el("span", sound.file.name + " · " + mb(sound.file.size)));
      const select = el("select");
      select.append(new Option("Не добавлять", "-1"));
      tests.forEach((t, i) => { if (t.work) select.append(new Option(t.work.title + " (" + t.file.name + ")", String(i))); });
      select.value = String(sound.test);
      select.disabled = busy || done;
      select.onchange = () => { sound.test = Number(select.value); draw(); };
      label.append(select);
      files.append(label);
    }
    $("batch-plan").hidden = !tests.length && !sounds.length;
    $("batch-files").disabled = busy;
    $("batch-reviewed").disabled = busy || done;
    const count = ready().length;
    $("batch-create").disabled = busy || done || !count;
    $("batch-create").textContent = busy ? "Подождите…" : "Создать черновики: " + count;
  }

  async function choose(files) {
    if (busy) return;
    busy = true; done = false; tests = []; sounds = [];
    $("batch-reviewed").checked = false;
    const sorted = [...files].sort((a, b) => byName(a.name, b.name));
    const json = sorted.filter((f) => /\.json$/i.test(f.name));
    const audio = sorted.filter((f) => SOUND.test(f.name));
    const skipped = sorted.length - json.length - audio.length;
    $("batch-note").textContent = "Проверяю файлы…";
    draw();
    for (const file of json) {
      const test = { file, warnings: [] };
      try {
        if (file.size > 1024 * 1024) throw Error("JSON больше 1 МБ.");
        test.text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        const res = await api("works/import-preview", { text: test.text });
        test.work = res.work;
        test.warnings = res.warnings;
      } catch (e) { test.error = e.message; }
      tests.push(test);
    }
    const found = pair(json.map((f) => f.name), audio.map((f) => f.name));
    sounds = audio.map((file, i) => ({ file, test: tests[found[i]]?.work ? found[i] : -1 }));
    const lost = sounds.filter((s) => s.test < 0).length;
    $("batch-note").textContent = [
      "Тестов: " + ready().length + ", записей: " + sounds.length + ".",
      lost ? "Без пары: " + lost + ", выберите тест вручную." : "",
      skipped ? "Пропущено посторонних файлов: " + skipped + "." : "",
      json.length ? "" : "Добавьте файлы JSON вместе с записями.",
    ].filter(Boolean).join(" ");
    busy = false;
    draw();
  }

  async function create() {
    if (busy || done || !ready().length) return;
    busy = true; done = true; // never create the same drafts twice
    draw();
    const reviewed = $("batch-reviewed").checked;
    let made = 0, problems = 0;
    for (const [i, test] of tests.entries()) {
      if (!test.work) continue;
      try {
        $("batch-note").textContent = "Создаю «" + test.work.title + "»…";
        test.id = (await api("works/import", { text: test.text, reviewed })).id;
        made++;
      } catch (e) {
        test.status = "Тест не создан: " + e.message; test.failed = true; problems++;
        draw();
        continue;
      }
      const bad = [];
      let added = 0;
      for (const sound of attached(i)) {
        try {
          $("batch-note").textContent = "Загружаю " + sound.file.name + "…";
          if (sound.file.size > 10 * 1024 * 1024) throw Error("больше 10 МБ");
          await api("audio/" + test.id, { data: await base64(sound.file) });
          added++;
        } catch (e) { bad.push(sound.file.name + " (" + e.message + ")"); }
      }
      test.status = "Черновик создан. Записей добавлено: " + added + "." +
        (bad.length ? " Не загружены: " + bad.join("; ") + ". Добавьте их во вкладке «Аудирование»." : "");
      test.failed = !!bad.length;
      problems += bad.length;
      draw();
    }
    $("batch-note").textContent = "Готово. Черновиков создано: " + made + "." + (problems ? " Есть ошибки, они указаны у тестов." : "") +
      " Ученики увидят тест только после публикации.";
    busy = false;
    draw();
  }

  $("batch-files").addEventListener("change", (e) => choose(e.target.files));
  $("batch-create").addEventListener("click", create);
  window.addEventListener("beforeunload", (e) => { if (busy) { e.preventDefault(); e.returnValue = ""; } });
})();
