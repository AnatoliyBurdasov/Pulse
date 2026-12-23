"use strict";
(() => {
  const list = document.getElementById("list"), note = document.getElementById("note");
  const states = { active: "Активна", draft: "Черновик", closed: "Завершена" };
  const say = (text) => { note.textContent = text; };
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };

  async function request(path, method = "GET", body) {
    const r = await fetch("/api/" + path, {
      method, cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (r.status === 401) throw Error("Войдите в кабинет учителя на главной странице.");
    if (method === "GET" && r.ok && /^audio\//.test(r.headers.get("Content-Type") || "")) return r.blob();
    const data = await r.json();
    if (!r.ok) throw Error(data.error || "Не удалось выполнить действие.");
    return data;
  }

  const read = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(Error("Не удалось прочитать файл."));
    reader.readAsDataURL(file);
  });

  async function upload(work, input) {
    // "1, 2, 10" order, whatever order the system hands the files over in.
    const files = [...input.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (!files.length) return;
    input.disabled = true;
    const failed = [];
    let done = 0, before = 0, after = 0;
    const mb = (bytes) => (bytes / 1048576).toFixed(2).replace(".", ",") + " МБ";
    for (const file of files) {
      say("Загружаю " + (done + failed.length + 1) + " из " + files.length + ": " + file.name);
      try {
        if (file.size > 10 * 1024 * 1024) throw Error("больше 10 МБ");
        const saved = await request("audio/" + work.id, "POST", { data: await read(file) });
        before += saved.original;
        after += saved.size;
        done++;
      } catch (e) { failed.push(file.name + " (" + e.message + ")"); }
    }
    await draw();
    say("Добавлено записей: " + done + " в работу «" + work.title + "»." + (after < before ? " Сжато для учеников: с " + mb(before) + " до " + mb(after) + "." : "") + (failed.length ? " Не загружены: " + failed.join("; ") : ""));
  }

  function recording(work, number, index) {
    const line = el("div", "", "audio-actions");
    line.append(el("strong", "Запись " + (index + 1)));
    const listen = el("button", "Прослушать", "btn secondary");
    listen.onclick = async () => {
      try {
        const player = el("audio");
        player.controls = true;
        player.src = URL.createObjectURL(await request("audio/" + work.id + "/" + number));
        listen.replaceWith(player);
      } catch (e) { say(e.message); }
    };
    const remove = el("button", "Убрать", "btn secondary");
    remove.onclick = async () => {
      if (!confirm("Убрать запись " + (index + 1) + " из работы «" + work.title + "»?")) return;
      try { await request("audio/" + work.id + "/" + number, "DELETE"); await draw(); say("Запись убрана."); } catch (e) { say(e.message); }
    };
    line.append(listen, remove);
    return line;
  }

  function row(work, numbers) {
    const box = el("section", "", "audio-row");
    box.append(el("h3", work.title), el("small", [work.group, states[work.status], numbers.length ? "записей: " + numbers.length : "без записей"].filter(Boolean).join(" · ")));
    numbers.forEach((number, index) => box.append(recording(work, number, index)));
    const actions = el("div", "", "audio-actions");
    const input = el("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ".mp3,.m4a,.wav,audio/*";
    input.setAttribute("aria-label", "Добавить записи: " + work.title);
    input.onchange = () => upload(work, input);
    actions.append(el("span", "Добавить записи:"), input);
    box.append(actions);
    return box;
  }

  async function draw() {
    try {
      const [{ works }, { works: ready }] = await Promise.all([request("works"), request("audio")]);
      const mine = works.filter((w) => !w.demo);
      list.textContent = "";
      if (!mine.length) list.append(el("p", "Пока нет ни одной своей работы."));
      mine.sort((a, b) => Boolean(ready[b.id]) - Boolean(ready[a.id]));
      for (const work of mine) list.append(row(work, ready[work.id] || []));
    } catch (e) { say(e.message); }
  }
  draw();
})();
