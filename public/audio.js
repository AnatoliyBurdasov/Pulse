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

  function row(work, has) {
    const box = el("section", "", "audio-row");
    box.append(el("h3", work.title), el("small", [work.group, states[work.status], has ? "запись прикреплена" : "без записи"].filter(Boolean).join(" · ")));
    const actions = el("div", "", "audio-actions");
    const input = el("input");
    input.type = "file";
    input.accept = ".mp3,.m4a,.wav,audio/*";
    input.setAttribute("aria-label", (has ? "Заменить запись: " : "Загрузить запись: ") + work.title);
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) { say("Запись больше 10 МБ."); input.value = ""; return; }
      input.disabled = true;
      say("Загружаю запись…");
      try {
        await request("audio/" + work.id, "POST", { data: await read(file) });
        say("Запись прикреплена к работе «" + work.title + "».");
        await draw();
      } catch (e) { say(e.message); input.disabled = false; }
    };
    actions.append(input);
    if (has) {
      const listen = el("button", "Прослушать", "btn secondary");
      listen.onclick = async () => {
        try {
          const player = el("audio");
          player.controls = true;
          player.src = URL.createObjectURL(await request("audio/" + work.id));
          listen.replaceWith();
          box.append(player);
        } catch (e) { say(e.message); }
      };
      const remove = el("button", "Убрать запись", "btn secondary");
      remove.onclick = async () => {
        if (!confirm("Убрать запись из работы «" + work.title + "»? Вопросы и ответы останутся.")) return;
        try { await request("audio/" + work.id, "DELETE"); say("Запись убрана."); await draw(); } catch (e) { say(e.message); }
      };
      actions.append(listen, remove);
    }
    box.append(actions);
    return box;
  }

  async function draw() {
    try {
      const [{ works }, { works: ready }] = await Promise.all([request("works"), request("audio")]);
      const mine = works.filter((w) => !w.demo);
      list.textContent = "";
      if (!mine.length) list.append(el("p", "Пока нет ни одной своей работы."));
      mine.sort((a, b) => ready.includes(b.id) - ready.includes(a.id));
      for (const work of mine) list.append(row(work, ready.includes(work.id)));
    } catch (e) { say(e.message); }
  }
  draw();
})();
