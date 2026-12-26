"use strict";
// Several tests at once: each JSON becomes its own draft, recordings are paired with it by file name.
(() => {
  const SOUND = /\.(mp3|m4a|wav)$/i;
  const stem = (name) => name.replace(/\.[^.]+$/, "").normalize("NFC").trim().toLowerCase();
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });

  // For every recording: the index of its test, or -1. "pets.mp3" and "pets 2.mp3" both belong to "pets.json".
  function pair(tests, sounds) {
    const names = tests.map(stem);
    // A second download adds "(1)" to a JSON name; it still belongs to the same recording.
    const plain = names.map((name) => name.replace(/\s*\(\d{1,2}\)$/, ""));
    const find = (name) => {
      const exact = names.indexOf(name);
      if (exact >= 0) return exact;
      // Two copies of one test: the teacher chooses, we do not guess.
      const first = plain.indexOf(name);
      return first === plain.lastIndexOf(name) ? first : -1;
    };
    return sounds.map((sound) => {
      const full = stem(sound);
      const whole = find(full);
      if (whole >= 0) return whole;
      const numbered = /^(.*?)(?:\s*[ _-]\s*\d{1,2}|\s*\(\d{1,2}\))$/.exec(full);
      return numbered ? find(numbered[1].trim()) : -1;
    });
  }
  // One test out of several. counts[i] is how many recordings part i has; the instructions say which to play.
  function combine(docs, counts, title) {
    let next = 1;
    const scripts = [];
    const hasAudio = counts.some(n => n > 0);
    const questions = docs.flatMap((doc, i) => {
      const entries = doc.audioScripts || [];
      const required = Math.max(0, ...entries.map(s => s.number));
      if (hasAudio && required > counts[i]) throw Error("Для объединения добавьте все записи, указанные в скриптах, или импортируйте JSON без аудио и загрузите записи позже.");
      const n = Math.max(counts[i], required), offset = next - 1;
      scripts.push(...entries.map(s => ({ ...s, number: s.number + offset })));
      const label = !n ? "" : n === 1 ? "Recording " + next + "." : "Recordings " + next + "\u2013" + (next + n - 1) + ".";
      next += n;
      return doc.questions.map((q) => ({ ...q, ...(label ? { instruction: (label + " " + (q.instruction || "")).trim() } : {}), ...(q.evidence ? { evidence: { ...q.evidence, audioScriptNumber: q.evidence.audioScriptNumber + offset } } : {}) }));
    });
    return { ...docs[0], title, showResults: docs.every((d) => d.showResults !== false), questions,
      ...(scripts.length ? { audioScripts: scripts } : {}) };
  }

  function combinedTitle(docs, current, edited = false) {
    if (edited) return current;
    const title = docs[0]?.title;
    return docs.length >= 2 && typeof title === "string" && title.trim() && docs.every(doc => doc?.title === title)
      ? title : "Аудирование: общий тест";
  }

  if (typeof module !== "undefined") module.exports = { pair, combine, combinedTitle };
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  const mb = (bytes) => (bytes / 1048576).toFixed(2).replace(".", ",") + " МБ";
  let tests = [], sounds = [], busy = false, done = false;
  let titleEdited = false;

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
  const combined = () => $("batch-combine").checked;
  // Recordings of the combined test, in the order they will be numbered.
  const playlist = () => tests.flatMap((t, i) => (t.work ? attached(i) : []));

  function obstacle() {
    if (tests.some((t) => !t.work)) return "Один из файлов JSON не принят: исправьте его или выберите файлы без него.";
    if (ready().length < 2) return "Для объединения нужно хотя бы два файла JSON.";
    const questions = ready().reduce((n, t) => n + t.work.questions.length, 0);
    if (questions > 100) return "Вопросов " + questions + ", а в одном тесте может быть не больше 100.";
    if (playlist().length > 20) return "Записей " + playlist().length + ", а в одном тесте может быть не больше 20.";
    const counts = tests.map((t,i) => attached(i).length);
    if (counts.some(n => n > 0) && tests.some((t,i) => (t.work?.audioScripts || []).some(s => s.number > counts[i])))
      return "Для объединения добавьте все записи из скриптов или импортируйте JSON без аудио.";
    const big = playlist().find((s) => s.file.size > 10 * 1024 * 1024);
    if (big) return "Запись " + big.file.name + " больше 10 МБ.";
    if (!$("batch-name").value.trim()) return "Введите название общего теста.";
    return "";
  }

  function move(i, step) {
    const order = [...tests];
    [order[i], order[i + step]] = [order[i + step], order[i]];
    const owners = sounds.map((s) => tests[s.test]);
    tests = order;
    sounds.forEach((s, k) => { s.test = tests.indexOf(owners[k]); });
    draw();
  }

  function draw() {
    $("batch-name").value = combinedTitle(tests.map(t => t.work), $("batch-name").value, titleEdited);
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
      if (combined() && t.work) {
        const numbers = attached(i).map((s) => "Запись " + (playlist().indexOf(s) + 1) + " — " + s.file.name);
        if (numbers.length) box.append(el("small", numbers.join("; ")));
        const arrows = el("div", undefined, "batch-move");
        [[-1, "Выше"], [1, "Ниже"]].forEach(([step, text]) => {
          const button = el("button", text, "btn secondary");
          button.type = "button";
          button.disabled = busy || done || !tests[i + step];
          button.setAttribute("aria-label", text + ": " + t.work.title);
          button.onclick = () => move(i, step);
          arrows.append(button);
        });
        box.append(arrows);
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
    const problem = combined() && tests.length ? obstacle() : "";
    $("batch-combine").disabled = busy || done;
    $("batch-name-field").hidden = !combined();
    $("batch-name").disabled = busy || done;
    $("batch-problem").textContent = problem;
    $("batch-problem").hidden = !problem;
    $("batch-create").disabled = busy || done || !count || !!problem;
    $("batch-create").textContent = busy ? "Подождите…" : combined() ? "Создать один общий черновик" : "Создать черновики: " + count;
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
        if (file.size > 2 * 1024 * 1024) throw Error("JSON больше 2 МБ.");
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
        } catch (e) { bad.push(sound.file.name + " (" + e.message + ") и следующие записи"); break; }
      }
      test.status = "Черновик создан. Скриптов добавлено: " + (test.work.audioScripts?.length || 0) + ". Записей добавлено: " + added + "." +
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

  async function createOne() {
    if (busy || done || obstacle()) return;
    busy = true; done = true;
    draw();
    const recordings = playlist();
    try {
      $("batch-note").textContent = "Создаю общий тест…";
      const doc = combine(tests.map((t) => JSON.parse(t.text.replace(/^\uFEFF/, ""))),
        tests.map((t, i) => attached(i).length), $("batch-name").value.trim());
      const text = JSON.stringify(doc);
      const id = (await api("works/import", { text, reviewed: $("batch-reviewed").checked })).id;
      let added = 0, failure = "";
      for (const sound of recordings) {
        try {
          $("batch-note").textContent = "Загружаю " + sound.file.name + "…";
          await api("audio/" + id, { data: await base64(sound.file) });
          added++;
        } catch (e) {
          // Going on would shift the numbers the instructions refer to.
          failure = " Не загружена " + sound.file.name + " (" + e.message + "). Добавьте её и следующие записи по порядку во вкладке «Аудирование».";
          break;
        }
      }
      const link = el("a", "Открыть в редакторе", "text-btn");
      link.href = "/edit/" + encodeURIComponent(id);
      link.target = "_blank";
      $("batch-note").replaceChildren("Готово. Создан общий черновик, вопросов: " + doc.questions.length +
        ", скриптов добавлено: " + (doc.audioScripts?.length || 0) + ", записей: " + added + "." + failure + " ", link);
    } catch (e) {
      done = false; // nothing was created, it is safe to try again
      $("batch-note").textContent = "Общий тест не создан: " + e.message;
    }
    busy = false;
    draw();
  }

  $("batch-combine").addEventListener("change", draw);
  $("batch-name").addEventListener("input", () => { titleEdited = true; draw(); });
  $("batch-files").addEventListener("change", (e) => choose(e.target.files));
  $("batch-create").addEventListener("click", () => (combined() ? createOne() : create()));
  window.addEventListener("beforeunload", (e) => { if (busy) { e.preventDefault(); e.returnValue = ""; } });
})();
