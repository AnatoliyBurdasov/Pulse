import {sameControl,controlConfirmation} from "./control-policy"
import { Review } from "./quality"
import { FormatEditor, extraTypes, metaError } from "./formats"
import { PulseReviewAll } from "./review"
import { pulseSettings as ControlSettings } from "./control"
import React, { useState, useRef, useEffect } from "react"
import {
  Plus,
  FileText,
  UploadCloud,
  FilePlus2,
  Check,
  Copy,
  Trash2,
  X,
  ArrowUp,
  ArrowDown,
  Eye,
  Send,
  ChevronDown,
  BookOpen,
  Lock,
  GripVertical,
} from "lucide-react"
import {
  api,
  go,
  notify,
  Loading,
  ErrorLine,
  Field,
  Switch,
  Select,
  Modal,
  Submit,
  Back,
  useRequest,
  newQuestion,
  questionsN,
  pointsN,
  total,
  colors,
  symbols,
  types,
} from "./ui"
import { Subject, kindNames } from "./home"
const coverNames = ["Биология", "Математика", "Астрономия", "География", "Литература", "Физика"]
export function read(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result.split(",")[1])
    r.onerror = () => reject(Error("Не удалось прочитать файл."))
    r.readAsDataURL(file)
  })
}
export function Generate({ apply, close, initial = {} }) {
  const [file, F] = useState(initial.file),
    [text, T] = useState(initial.text || ""),
    [src, S] = useState(initial.src || "pdf"),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [drag, D] = useState(false)
  const [count, C] = useState(8),
    [mode, M] = useState("mixed"),
    [progress, P] = useState("")
  const job = useRef(null)
  useEffect(() => () => job.current?.abort(), [])
  const scan = src === "scan",
    fromFile = src !== "text"
  function cancel() {
    job.current?.abort()
    job.current = null
    B(false)
    P("")
  }
  function load(f) {
    if (!f) return
    if (!f.name.toLowerCase().endsWith(".pdf") || f.size > 15 * 1024 ** 2 || !f.size) {
      E("Выберите непустой PDF до 15 МБ.")
      F(null)
      return
    }
    E("")
    F(f)
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    B(true)
    E("")
    const ctrl = new AbortController()
    job.current = ctrl
    try {
      let input = { text }
      if (scan) {
        P("Подготовка к распознаванию…")
        const path = "/ocr/start.js"
        const { recognize } = await import(path)
        if (ctrl.signal.aborted) return
        input = {
          text: await recognize(
            file,
            (msg) => {
              if (!ctrl.signal.aborted) P(msg)
            },
            ctrl.signal,
          ),
        }
        if (!input.text?.trim())
          throw Error("Не удалось распознать текст. Выберите более чёткий скан или вставьте текст.")
      } else if (fromFile) input = { pdf: await read(file) }
      if (ctrl.signal.aborted) return
      P("Создаём вопросы…")
      const { questions, warning } = await api("generate", "POST", { ...input, count: Number(count), mode })
      if (ctrl.signal.aborted) return
      if (!questions?.length) throw Error(warning || "Вопросов нет. Попробуйте другой материал.")
      apply({
        title: fromFile
          ? file.name
              .replace(/\.pdf$/i, "")
              .replace(/_/g, " ")
              .slice(0, 160)
          : "",
        questions,
        warning: scan
          ? "Распознаны первые страницы скана (до 5). Проверьте текст, числа и ответы. " + (warning || "")
          : warning,
        generated: true,
      })
    } catch (err) {
      if (ctrl.signal.aborted) return
      E(
        scan && !/[а-яё]/i.test(err.message)
          ? "Распознавание не удалось. Откройте сайт в свежей версии Chrome, Edge или Firefox либо вставьте текст."
          : err.message,
      )
      B(false)
      P("")
    }
  }
  return (
    <Modal
      title="Создать вопросы"
      close={() => {
        cancel()
        close()
      }}
    >
      <form onSubmit={submit} className="stack generate">
        <div className="tabs">
          {[
            ["pdf", "PDF с текстом"],
            ["scan", "Скан PDF"],
            ["text", "Вставить текст"],
          ].map(([k, l]) => (
            <button
              type="button"
              disabled={busy}
              className={k === src ? "on" : ""}
              key={k}
              onClick={() => {
                S(k)
                E("")
              }}
            >
              {l}
            </button>
          ))}
        </div>
        {fromFile ? (
          <label
            className={"drop " + (drag ? "drag " : "") + (file ? "loaded" : "")}
            onDragOver={(e) => {
              e.preventDefault()
              D(true)
            }}
            onDragLeave={() => D(false)}
            onDrop={(e) => {
              e.preventDefault()
              D(false)
              if (!busy) load(e.dataTransfer.files[0])
            }}
          >
            <input
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => load(e.target.files[0])}
              disabled={busy}
            />
            {file ? <FileText size={34} /> : <UploadCloud size={34} />}
            <strong>{file ? file.name : "Выберите или перетащите PDF"}</strong>
            <small>
              {file
                ? "Заменить файл"
                : scan
                  ? "До 15 МБ, первые 5 страниц"
                  : "До 15 МБ, первые 100 страниц с текстом"}
            </small>
          </label>
        ) : (
          <textarea
            disabled={busy}
            rows={7}
            maxLength={300000}
            placeholder="Вставьте текст параграфа или задания…"
            aria-label="Текст материала"
            value={text}
            onChange={(e) => T(e.target.value)}
          />
        )}
        <div className="pair modes">
          <Field label="Вопросов">
            <input
              type="number"
              disabled={busy}
              min={1}
              max={30}
              required
              value={count}
              onChange={(e) => C(e.target.value)}
            />
          </Field>
          <Field label="Тип вопросов">
            <Select disabled={busy} value={mode} onChange={(e) => M(e.target.value)}>
              <option value="mixed">Разные типы</option>
              {Object.entries(types)
                .filter(([k]) => !extraTypes[k])
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <p className="muted">
          {scan
            ? "Распознаём печатный текст на русском и английском на первых пяти страницах. Это может занять несколько минут."
            : "Проверьте и при необходимости измените вопросы перед публикацией."}
        </p>
        <ErrorLine error={error} />
        <Submit disabled={fromFile ? !file : !text.trim()} busy={busy}>
          {busy ? progress || "Создаём вопросы…" : "Создать вопросы"}
        </Submit>
        {busy && (
          <button type="button" className="text-btn" onClick={cancel}>
            Отменить
          </button>
        )}
      </form>
    </Modal>
  )
}
function Question({ q, n, size, patch, remove, clone, move, locked }) {
  const correct = q.options.indexOf(q.answer)
  function setOption(j, v) {
    const list = q.options.slice()
    list[j] = v
    patch({ options: list, ...(q.answer && correct === j ? { answer: v } : {}) })
  }
  return (
    <section className="surface question-card pad stack" id={"q" + n}>
      <div className="row spread q-head">
        <h3>Вопрос {n + 1}</h3>
        {q.page > 0 && <span className="hint">Стр. {q.page}</span>}
        {!locked && (
          <div className="row">
            {[
              [ArrowUp, "Выше", () => move(-1), n === 0],
              [ArrowDown, "Ниже", () => move(1), n === size - 1],
              [Copy, "Создать копию", clone, size >= 100],
              [Trash2, "Удалить", remove, false],
            ].map(([I, name, fn, d]) => (
              <button
                key={name}
                className="icon-btn"
                type="button"
                title={name}
                aria-label={name + " вопрос " + (n + 1)}
                onClick={fn}
                disabled={d}
              >
                <I size={17} />
              </button>
            ))}
          </div>
        )}
      </div>
      <Review {...{ q, locked, patch }} />
      {(q.instruction != null || extraTypes[q.type]) && (
        <Field label="Инструкция">
          <input
            value={q.instruction || ""}
            disabled={locked}
            maxLength={500}
            onChange={(e) => patch({ instruction: e.target.value })}
          />
        </Field>
      )}
      <textarea
        rows={Math.max(2, Math.ceil(q.prompt.length / 65))}
        disabled={locked}
        maxLength={4000}
        aria-label={"Вопрос " + (n + 1)}
        placeholder="Введите вопрос"
        value={q.prompt}
        onChange={(e) => patch({ prompt: e.target.value })}
      />
      <div className="row q-type">
        <Select
          aria-label="Тип вопроса"
          disabled={locked}
          value={q.type}
          onChange={(e) =>
            patch({
              key: undefined,
              left: undefined,
              alternatives: undefined,
              grading: undefined,
              gaps: undefined,
              partialCredit: undefined,
              instruction: "",
              explanation: "",
              ...newQuestion(e.target.value),
              points: q.points,
              prompt: q.prompt,
              page: q.page,
            })
          }
        >
          {Object.entries(types).map(([t, n]) => (
            <option key={t} value={t}>
              {n}
            </option>
          ))}
        </Select>
        <label className="row">
          Баллы{" "}
          <input
            type="number"
            min={1}
            max={100}
            disabled={locked}
            value={q.points}
            onChange={(e) => patch({ points: e.target.value === "" ? "" : +e.target.value })}
          />
        </label>
      </div>
      {extraTypes[q.type] ? (
        <FormatEditor {...{ q, patch, locked }} />
      ) : q.type === "choice" ? (
        <div className="choices stack">
          <div className="hint">Отметьте правильный вариант</div>
          {q.options.map((o, i) => (
            <div className="row" key={i}>
              <button
                type="button"
                className={"radio " + (o && i === correct ? "selected" : "")}
                aria-label={"Правильный ответ " + symbols[i]}
                aria-pressed={!!o && i === correct}
                disabled={locked || !o.trim()}
                onClick={() => patch({ answer: o })}
              >
                {o && i === correct && <Check size={14} />}
              </button>
              <input
                value={o}
                disabled={locked}
                placeholder={"Вариант " + symbols[i]}
                aria-label={"Вариант " + symbols[i]}
                maxLength={500}
                onChange={(e) => setOption(i, e.target.value)}
              />
              {!locked && (
                <button
                  className="icon-btn"
                  type="button"
                  aria-label="Удалить вариант"
                  disabled={q.options.length <= 2}
                  onClick={() =>
                    patch({
                      options: q.options.filter((_, j) => j !== i),
                      answer: i === correct ? "" : q.answer,
                    })
                  }
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
          {!locked && q.options.length < 8 && (
            <button
              type="button"
              className="row text-btn"
              onClick={() => patch({ options: [...q.options, ""] })}
            >
              <Plus size={16} />
              Добавить вариант
            </button>
          )}
        </div>
      ) : q.type === "short" ? (
        <Field
          label="Правильный ответ"
          extra="Режим проверки и допустимые варианты настраиваются в разделе «Письменные ответы»."
        >
          <input
            disabled={locked}
            value={q.answer}
            maxLength={500}
            placeholder="Введите точный ответ"
            onChange={(e) => patch({ answer: e.target.value })}
          />
        </Field>
      ) : (
        <Field label="Образец ответа" extra="Необязательно. Баллы за развёрнутый ответ выставляет учитель.">
          <textarea
            disabled={locked}
            rows={2}
            maxLength={2000}
            value={q.answer}
            onChange={(e) => patch({ answer: e.target.value })}
          />
        </Field>
      )}
      {(q.topic || q.explanation || q.source || q.difficulty) && (
        <div className="ai-notes stack">
          <div className="pair">
            <Field label="Тема">
              <input
                value={q.topic || ""}
                maxLength={240}
                disabled={locked}
                onChange={(e) => patch({ topic: e.target.value })}
              />
            </Field>
            <Field label="Сложность">
              <Select
                disabled={locked}
                value={q.difficulty || ""}
                onChange={(e) => patch({ difficulty: e.target.value })}
              >
                {["Easy", "Medium", "Hard"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Объяснение для преподавателя">
            <textarea
              rows="2"
              disabled={locked}
              maxLength={1400}
              value={q.explanation || ""}
              onChange={(e) => patch({ explanation: e.target.value })}
            />
          </Field>
          {q.source && (
            <details>
              <summary>Фрагмент источника {q.page ? "· стр. " + q.page : ""}</summary>
              <blockquote>{q.source}</blockquote>
            </details>
          )}
        </div>
      )}
      <Field label="Объяснение для ученика">
        <textarea
          aria-label="Объяснение для ученика"
          rows="3"
          maxLength={1400}
          value={q.studentTip ?? (q.explanation?.trim().startsWith("Для ученика:") ? q.explanation.trim().split("\n")[0].slice("Для ученика:".length).trim() : "")}
          placeholder="Объясните правило и почему правильный ответ подходит. Например: после -ch во множественном числе добавляется -es: match → matches."
          onChange={(e) => patch({ studentTip: e.target.value })}
        />
        <small>Видно ученику только после открытия результатов. Можно дополнить и после сдачи, не меняя вопросы, ключи и баллы. Заметки преподавателя автоматически не публикуются.</small>
        {q.explanation && !q.explanation.trim().startsWith("Для ученика:") && (
          <button type="button" className="text-btn" onClick={() => patch({ studentTip: q.explanation })}>
            Вставить из объяснения преподавателю
          </button>
        )}
      </Field>
    </section>
  )
}
function Form({ original, seed, act }) {
  const [w, set] = useState(() => ({
    title: "",
    subject: "",
    group: "",
    color: "blue",
    showResults: true,
    questions: [newQuestion()],
    status: "draft",
    ...(original || seed),
  }))
  const [error, fail] = useState(""),
    [busy, wait] = useState(""),
    [generate, g] = useState(false),
    [removed, R] = useState(null)
  const locked = !!w.students?.length,
    draft = w.status === "draft",
    size = w.questions.length
  const dirty = useRef(!!seed)
  useEffect(() => {
    function stop(e) {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = ""
      }
    }
    function leave(e) {
      if (dirty.current && !confirm("Выйти без сохранения изменений?")) e.preventDefault()
      else dirty.current = false
    }
    window.addEventListener("beforeunload", stop)
    window.addEventListener("pulse-leave", leave)
    return () => {
      window.removeEventListener("beforeunload", stop)
      window.removeEventListener("pulse-leave", leave)
    }
  }, [])
  function change(p) {
    dirty.current = true
    set((prev) => ({ ...prev, ...p }))
    fail("")
  }
  function insert(q = newQuestion(), pos = size) {
    const a = w.questions.slice()
    a.splice(pos, 0, q)
    change({ questions: a })
    requestAnimationFrame(() => document.getElementById("q" + pos)?.scrollIntoView({ block: "center" }))
  }
  function validate(draftSave = false) {
    if (!size && !draftSave) return "Добавьте хотя бы один вопрос."
    for (const [i, q] of w.questions.entries()) {
      let msg = metaError(q)
      if (!q.prompt.trim()) msg = "введите текст вопроса."
      else if (!Number.isInteger(q.points) || q.points < 1 || q.points > 100)
        msg = "укажите от 1 до 100 баллов."
      else if (q.type === "short" && !q.answer.trim()) msg = "введите правильный ответ."
      else if (q.type === "choice") {
        const choices = q.options.map((o) => o.trim().toLowerCase())
        if (choices.some((o) => !o)) msg = "заполните варианты ответа."
        else if (new Set(choices).size !== choices.length) msg = "замените повторяющиеся варианты."
        else if (!q.options.includes(q.answer)) msg = "отметьте правильный вариант."
      }
      if (msg) {
        document.getElementById("q" + i)?.scrollIntoView({ block: "center" })
        return "Вопрос " + (i + 1) + " — " + msg
      }
    }
  }
  async function save(status, preview = false) {
    if (!preview && !w.title.trim()) {
      fail("Введите название работы.")
      document.getElementById("work-title")?.focus()
      return
    }
    const pending = w.questions.findIndex((q) => q.review?.state === "manual")
    if (!preview && status === "active" && pending !== -1) {
      document.getElementById("q" + pending)?.scrollIntoView({ block: "center" })
      fail(
        "Вопрос " +
          (pending + 1) +
          " требует ручной проверки. Проверьте ключ и подтвердите это в карточке.",
      )
      return
    }
    const message = validate(status === "draft" && !preview)
    if (message) {
      fail(message)
      return
    }
    if (preview) return act("preview", w)
    wait(status)
    fail("")
    try {
      const { title, group, subject, color, showResults, control, kind = "" } = w
      const questions = w.questions.map((q) =>
        q.type === "blank"
          ? { ...q, alternatives: q.alternatives.map((x) => x.trim()).filter(Boolean) }
          : globalThis.PulseAdvanced.clean(q),
      )
      let policy={control}
      if(w.id){
        if(sameControl(control,original?.control))policy={}
        else {
          const latest=await api("works/"+w.id)
          const confirmation=controlConfirmation(latest)
          if(!confirmation){wait("");return}
          policy={control,...confirmation}
        }
      }
      const res = await api("works" + (w.id ? "/" + w.id : ""), w.id ? "PATCH" : "POST", {
        title,
        group,
        subject,
        color,
        questions,
        showResults,
        status,
        ...policy,
        kind,
        ...(!w.id && w.audioScripts ? { audioScripts: w.audioScripts } : {}),
      })
      dirty.current = false
      go(status === "draft" ? "/" : "/work/" + res.id)
      if (draft && status === "active") act("share", res)
      else notify(status === "draft" ? "Черновик сохранён" : "Изменения сохранены")
    } catch (err) {
      wait("")
      fail(err.message)
    }
  }
  function paste(seed) {
    const base = size === 1 && !w.questions[0].prompt.trim() ? [] : w.questions
    const list = [...base, ...seed.questions]
    change({
      ...seed,
      title: w.title || seed.title,
      questions: list.slice(0, 100),
      warning: list.length > 100 ? "Оставлены первые 100 вопросов." : seed.warning,
    })
    g(false)
  }
  return (
    <div className="editor">
      <Back />
      <div className="row spread titlebar">
        <h1>{w.id ? "Редактор работы" : "Новая работа"}</h1>
        <button className="btn secondary" onClick={() => save("", true)}>
          <Eye size={17} />
          Просмотр
        </button>
      </div>
      {w.audioScripts?.length > 0 && <p className="notice">Скриптов добавлено: {w.audioScripts.length}. <a href="/audio.html">Открыть аудирование</a></p>}
      <div className="edit-layout">
        <aside className="surface pad stack edit-aside">
          <h3>Параметры работы</h3>
          <Field label="Название">
            <input
              id="work-title"
              value={w.title}
              maxLength={160}
              placeholder="Название работы"
              onChange={(e) => change({ title: e.target.value })}
            />
          </Field>
          <Field label="Тип работы">
            <select value={w.kind || ""} onChange={(e) => change({ kind: e.target.value })}>
              <option value="">Определить автоматически</option>
              {Object.entries(kindNames).map(([v, name]) => (
                <option key={v} value={v}>{name}</option>
              ))}
            </select>
          </Field>
          <div className="pair">
            <Field label="Предмет">
              <input
                maxLength={80}
                value={w.subject}
                placeholder="Биология"
                onChange={(e) => change({ subject: e.target.value })}
              />
            </Field>
            <Field label="Класс">
              <input
                maxLength={60}
                value={w.group}
                placeholder="7 «А»"
                onChange={(e) => change({ group: e.target.value })}
              />
            </Field>
          </div>
          <div className="field">
            <span>Значок</span>
            <div className="row covers">
              {colors.map((c, i) => (
                <button
                  className={w.color === c ? "chosen" : ""}
                  key={c}
                  title={coverNames[i]}
                  aria-label={coverNames[i]}
                  onClick={() => change({ color: c })}
                >
                  <Subject color={c} />
                </button>
              ))}
            </div>
          </div>
          <ControlSettings r={React} config={w.control} change={(control) => change({ control })} />
          {(!w.control || w.control.mode === "free") && (
            <Switch checked={w.showResults} onChange={(showResults) => change({ showResults })}>
              Показать ученикам баллы, ключи и комментарии после сдачи
            </Switch>
          )}
          <div className="hint">
            {questionsN(size)} · {pointsN(total(w))}
          </div>
          {!locked && <PulseReviewAll questions={w.questions} change={change} disabled={!!busy} />}
          <div className="stack edit-actions">
            <Submit
              busy={busy === (draft ? "active" : w.status)}
              disabled={!!busy}
              onClick={() => save(draft ? "active" : w.status)}
            >
              {draft ? (
                <>
                  <Send size={17} />
                  Опубликовать
                </>
              ) : (
                "Сохранить изменения"
              )}
            </Submit>
            {draft && (
              <Submit
                cls="secondary"
                busy={busy === "draft"}
                disabled={!!busy}
                onClick={() => save("draft")}
              >
                Сохранить черновик
              </Submit>
            )}
          </div>
        </aside>
        <div className="stack edit-questions">
          {w.generated && (
            <div className={"notice " + (w.warning ? "warn" : "")}>
              {w.warning || "Проверьте вопросы и правильные ответы перед публикацией."}
            </div>
          )}
          {locked ? (
            <div className="notice">
              <Lock size={17} />
              <div>
                Уже есть участники. Чтобы изменить вопросы,{" "}
                <button className="text-btn" onClick={() => act("copy", w)}>
                  создайте копию
                </button>
                .
              </div>
            </div>
          ) : (
            <div className="row spread addline">
              <h2>Вопросы</h2>
              <button className="text-btn row" disabled={size >= 100} onClick={() => g(true)}>
                <FilePlus2 size={17} />
                Добавить из PDF
              </button>
            </div>
          )}
          {w.questions.map((q, i) => (
            <Question
              key={i}
              {...{ q, n: i, size, locked }}
              patch={(p) =>
                change({
                  questions: w.questions.map((a, j) =>
                    i === j
                      ? {
                          ...a,
                          ...p,
                          ...(a.review && !p.review && Object.keys(p).some((k) => k !== "points" && k !== "studentTip")
                            ? {
                                review: {
                                  ...a.review,
                                  state: "manual",
                                  notes: ["Вопрос изменён после проверки. Сверьте ключ и объяснение."],
                                },
                              }
                            : {}),
                          ...(p.type ? { key: p.key, left: p.left, alternatives: p.alternatives, gaps:p.gaps, partialCredit:p.partialCredit } : {}),
                        }
                      : a,
                  ),
                })
              }
              remove={() => {
                R({ q, i })
                change({ questions: w.questions.filter((a, j) => i !== j) })
              }}
              clone={() => insert(q, i + 1)}
              move={(d) => {
                const a = w.questions.slice()
                ;[a[i], a[i + d]] = [a[i + d], a[i]]
                change({ questions: a })
                requestAnimationFrame(() =>
                  document.getElementById("q" + (i + d))?.scrollIntoView({ block: "center" }),
                )
              }}
            />
          ))}
          {!locked && size < 100 && (
            <button className="btn secondary" onClick={() => insert()}>
              <Plus size={18} />
              Добавить вопрос
            </button>
          )}
        </div>
      </div>
      {removed && size < 100 && (
        <div className="undo row">
          Вопрос удалён{" "}
          <button
            className="text-btn"
            onClick={() => {
              insert(removed.q, Math.min(removed.i, size))
              R(null)
            }}
          >
            Отменить
          </button>
          <button aria-label="Закрыть" className="icon-btn" onClick={() => R(null)}>
            <X size={16} />
          </button>
        </div>
      )}
      {error && (
        <div className="edit-error">
          <ErrorLine error={error} />
          <button className="icon-btn" aria-label="Закрыть" onClick={() => fail("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {generate && <Generate apply={paste} close={() => g(false)} />}
    </div>
  )
}
export default function Editor({ id, seed, act }) {
  const { data, loading, error } = useRequest(() => (id ? api("works/" + id) : null), 0, id)
  if (id && loading) return <Loading />
  if (error)
    return (
      <>
        <Back />
        <ErrorLine error={error} />
      </>
    )
  return <Form original={data} {...{ seed, act }} />
}
