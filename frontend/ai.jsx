import { TopicMap, QualityReport } from "./quality"
import React, { useEffect, useState, useRef } from "react"
import {
  Sparkles,
  Check,
  UploadCloud,
  RefreshCw,
  Cpu,
  Download,
  ArrowRight,
  FileText,
  ScanText,
  Text,
  BookOpen,
  SlidersHorizontal,
  ShieldCheck,
} from "lucide-react"
import { api, Field, ErrorLine, Select, Modal, questionsN, useRequest } from "./ui"
import { Generate, read } from "./editor"

const labels = {
  choice: "Multiple Choice",
  multi: "Multiple Select",
  blank: "Fill in the Blanks",
  tf: "True / False",
  match: "Matching",
}
const levels = {
  A1: "Beginner",
  "A1–A2": "Elementary",
  "A2–B1": "Pre-Intermediate",
  B1: "Intermediate",
  B2: "Upper-Intermediate",
  C1: "Advanced",
}
const ages = { "7–9": "7–9 лет", "10–12": "10–12 лет", "13–17": "13–17 лет", Adults: "Взрослые" }
const init = {
  level: "A2–B1",
  age: "13–17",
  difficulty: "Mixed",
  language: "Russian",
  explanationLanguage: "Russian",
  translation: false,
  count: 10,
  formats: Object.keys(labels),
  notes: "",
}
const gb = (n) =>
  (n / 1e9).toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " ГБ"
const timer = (s) => Math.floor(s / 60) + " мин " + Math.floor(s % 60) + " с"
export default function AI({ apply, preview }) {
  const [ignored, ignore] = useState(null),
    [priorities, prioritize] = useState([])
  const [prefs, edit] = useState(init),
    [src, source] = useState("pdf"),
    [file, pick] = useState(),
    [text, type] = useState(""),
    [drag, D] = useState(false),
    [fallback, F] = useState(false)
  const [model, choose] = useState(() => {
      try {
        return localStorage.getItem("pulse-model") || "qwen3:4b"
      } catch {
        return "qwen3:4b"
      }
    }),
    [custom, C] = useState(false)
  const [busy, B] = useState(""),
    [error, fail] = useState(""),
    [ask, A] = useState(false)
  const info = useRequest(() => (preview ? {} : api("ai/models")), 0, "models")
  const [job, J] = useState({ phase: "idle" }),
    [jobError, JE] = useState("")
  const poll = useRef(0),
    abort = useRef(null)
  useEffect(() => {
    if (preview) return
    let live = true,
      delay
    async function refresh() {
      const r = poll.current
      try {
        let data = await api("ai/job")
        if (live && r === poll.current) {
          J(data)
          JE("")
        }
      } catch (e) {
        if (live) JE(e.message)
      }
      if (live) delay = setTimeout(refresh, 1200)
    }
    refresh()
    return () => {
      live = false
      clearTimeout(delay)
      abort.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (job.kind === "pull" && job.phase === "done") info.refresh()
  }, [job.id, job.phase])
  const local = info.data?.local || [],
    catalog = info.data?.catalog || { "qwen3:4b": 2497300000, "qwen2.5:3b": 1929920000 }
  const installed = local.find((m) => m.name === model),
    ready = !info.error && info.data?.ready,
    download = catalog[model]
  const working = useRef(null)
  useEffect(() => {
    if (job.phase === "running") working.current = job.id
    else if (working.current === job.id && job.id && job.kind !== "pull") {
      working.current = null
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }, [job.id, job.phase])
  const running = job.phase === "running",
    locked = !!busy || running
  const result = job.questions?.length ? job : job.previous || job
  const mapped = !!job.activeMap && job.activeMap === job.mapId && ignored !== job.activeMap
  const invalidate = () => {
    ignore(job.activeMap)
    prioritize([])
  }
  const selected = priorities.filter((p) => job.topics?.some((t) => t.id === p)).slice(0, +prefs.count || 0)
  const patch = (p) => edit((o) => ({ ...o, ...p }))
  function select(key, label, entries) {
    return (
      <Field label={label}>
        <Select value={prefs[key]} onChange={(e) => patch({ [key]: e.target.value })}>
          {Object.entries(entries).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </Field>
    )
  }
  function load(f) {
    if (!f) return
    invalidate()
    fail("")
    if (!f.size || f.size > 15 * 1024 ** 2 || !f.name.toLowerCase().endsWith(".pdf")) {
      pick(null)
      fail("Выберите PDF размером до 15 МБ.")
    } else pick(f)
  }
  async function launch(kind) {
    A(false)
    fail("")
    B("Подготовка…")
    let ctrl = new AbortController()
    abort.current = ctrl
    try {
      let data = { model, confirmedBytes: download }
      if (kind === "generate" || kind === "analyze") {
        if (
          prefs.formats.length < 1 ||
          prefs.count < prefs.formats.length ||
          prefs.count > 60 ||
          !Number.isInteger(prefs.count)
        )
          throw Error(
            "Выберите форматы и укажите целое число вопросов от " +
              Math.max(1, prefs.formats.length) +
              " до 60.",
          )
        if (kind === "generate") {
          data = { ...prefs, model, mapId: job.mapId, priorities: selected }
        } else {
          const input = {}
          if (src === "text") input.text = text
          else if (src === "scan") {
            const path = "/ocr/start.js"
            const { recognize } = await import(path)
            input.text = await recognize(file, B, ctrl.signal, input)
            input.ocr = true
          } else input.pdf = await read(file)
          if (ctrl.signal.aborted) return
          data = {
            ...prefs,
            model,
            ...input,
            title:
              src === "text"
                ? "Английский · " + prefs.level
                : file.name.replace(/\.pdf$/i, "").slice(0, 160),
          }
        }
      }
      B("Запускаем…")
      const next = await api("ai/" + kind, "POST", data)
      poll.current++
      if (kind === "analyze") {
        ignore(null)
        prioritize([])
      }
      J(next)
    } catch (e) {
      if (!ctrl.signal.aborted) fail(e.message)
    } finally {
      B("")
      abort.current = null
    }
  }
  async function cancel() {
    abort.current?.abort()
    if (running) {
      try {
        let v = await api("ai/cancel", "POST", { id: job.id })
        poll.current++
        J(v)
      } catch (e) {
        fail(e.message)
      }
    }
  }
  const canRun =
    !preview && installed && ready && !locked && (mapped || !!(src === "text" ? text.trim() : file))
  const formatChoices = prefs.formats
  const has = !!result?.questions?.length
  const openEditor = () =>
    apply({
      title: result.title,
      subject: "Английский язык",
      color: "pink",
      showResults: false,
      questions: result.questions,
      generated: true,
      warning: result.warnings.join(" "),
    })

  return (
    <div className="ai-page">
      <div className="ai-heading row">
        <span>
          <Sparkles size={25} />
        </span>
        <div>
          <h1>AI Test Generator</h1>
          <p className="muted">Тест по английскому языку на основе вашего материала</p>
        </div>
      </div>
      <div className="import-ai-link"><a className="btn secondary" href="/import.html">Импорт готового теста</a></div>
      <div className="ai-layout">
        <div className="stack">
          {!running && job.report && <QualityReport job={job} open={openEditor} />}
          <section className="surface stack pad">
            <h3 className="row">
              <BookOpen size={20} />
              Учебный материал
            </h3>
            {mapped ? (
              <div className="mapped-source row spread">
                <span>{job.title}</span>
                <button className="text-btn" disabled={locked} onClick={invalidate}>
                  Сменить материал
                </button>
              </div>
            ) : (
              <>
                <div className="ai-tabs">
                  {[
                    ["pdf", "PDF", FileText],
                    ["scan", "Скан PDF", ScanText],
                    ["text", "Текст", Text],
                  ].map(([key, l, I]) => (
                    <button
                      disabled={locked}
                      key={key}
                      aria-pressed={src === key}
                      onClick={() => {
                        if (key !== src) invalidate()
                        source(key)
                        fail("")
                      }}
                    >
                      <I size={16} />
                      {l}
                    </button>
                  ))}
                </div>
                {src === "text" ? (
                  <textarea
                    rows={7}
                    disabled={locked}
                    placeholder="Вставьте правило, примеры или текст урока…"
                    aria-label="Учебный текст"
                    maxLength={300000}
                    value={text}
                    onChange={(e) => {
                      invalidate()
                      type(e.target.value)
                    }}
                  />
                ) : (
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
                      if (!locked) load(e.dataTransfer.files[0])
                    }}
                  >
                    <input
                      type="file"
                      disabled={locked}
                      accept=".pdf,application/pdf"
                      onChange={(e) => load(e.target.files[0])}
                    />
                    <UploadCloud size={32} />
                    <strong>{file?.name || "Выберите или перетащите PDF"}</strong>
                    <small>
                      {src === "pdf"
                        ? "До 15 МБ · первые 100 страниц с текстом"
                        : "Печатный текст · первые 5 страниц · до 15 МБ"}
                    </small>
                  </label>
                )}
              </>
            )}
            {!mapped && (
              <p className="hint">
                Сначала разберём все доступные фрагменты и составим карту тем. Затем вы сможете выбрать
                приоритеты.
              </p>
            )}
          </section>
          {mapped && (
            <TopicMap {...{ job, locked }} priorities={selected} choose={prioritize} count={prefs.count} />
          )}
          <section className="surface pad stack">
            <h3 className="row">
              <SlidersHorizontal size={19} />
              Настройки теста
            </h3>
            <fieldset className="stack" disabled={locked}>
              <div className="pair">
                {select(
                  "level",
                  "Уровень CEFR",
                  Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, v + " · " + k])),
                )}
                {select("age", "Возраст", ages)}
              </div>
              <div className="pair">
                {select("difficulty", "Сложность", {
                  Easy: "Easy",
                  Medium: "Medium",
                  Hard: "Hard",
                  Mixed: "Mixed",
                })}
                {select("language", "Язык инструкций", { Russian: "Русский", English: "Английский" })}
              </div>
              <div className="pair">
                {select("explanationLanguage", "Язык объяснений для преподавателя и ученика", {
                  Russian: "Русский",
                  English: "Английский",
                })}
                <div className="field">
                  <span>Язык упражнений</span>
                  <label className="row translate">
                    <input
                      type="checkbox"
                      checked={prefs.translation}
                      onChange={(e) => patch({ translation: e.target.checked })}
                    />
                    Задания на перевод
                  </label>
                </div>
              </div>
              <div className="field">
                <span>Количество вопросов</span>
                <div className="counts row">
                  {[10, 15, 20, 30, 40].map((n) => (
                    <button
                      aria-pressed={!custom && prefs.count === n}
                      key={n}
                      onClick={() => {
                        C(false)
                        patch({ count: n })
                      }}
                    >
                      {n}
                    </button>
                  ))}
                  <input
                    aria-label="Своё количество"
                    type="number"
                    min={1}
                    max={60}
                    value={custom ? prefs.count : ""}
                    placeholder="Своё · до 60"
                    onChange={(e) => {
                      C(true)
                      patch({ count: e.target.value === "" ? "" : +e.target.value })
                    }}
                  />
                </div>
              </div>
              <div className="field">
                <span>Типы заданий</span>
                <div className="format-select">
                  {Object.entries(labels).map(([k, l]) => {
                    const on = formatChoices.includes(k)
                    return (
                      <button
                        key={k}
                        aria-pressed={on}
                        onClick={() =>
                          patch({
                            formats: on ? formatChoices.filter((f) => f !== k) : [...formatChoices, k],
                          })
                        }
                      >
                        <i>{on && <Check size={13} />}</i>
                        {l}
                      </button>
                    )
                  })}
                </div>
              </div>
              <Field label="Дополнительные инструкции">
                <textarea
                  value={prefs.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                  maxLength={600}
                  rows={3}
                  placeholder="Например, проверьте вопросы с any и отрицания с no. Используйте ситуации из школьной жизни."
                />
              </Field>
            </fieldset>
          </section>
        </div>
        <aside className="stack">
          <section className="surface pad stack">
            <div className="row spread">
              <h3 className="row">
                <Cpu size={20} />
                Ollama
              </h3>
              {!preview && (
                <button
                  className="icon-btn"
                  onClick={info.refresh}
                  title="Проверить Ollama"
                  aria-label="Проверить Ollama"
                >
                  <RefreshCw size={17} />
                </button>
              )}
            </div>
            {preview ? (
              <div className="notice">
                В личном предпросмотре можно изучить настройки. Для генерации скачайте «English with Antony» и запустите
                Start.command на Mac.
              </div>
            ) : info.loading ? (
              <small>Ищем локальную Ollama…</small>
            ) : !ready ? (
              <ErrorLine error={info.error || info.data?.error} />
            ) : (
              <span className="ai-state">
                <i />
                Ollama подключена
              </span>
            )}
            <Field label="Локальная модель">
              <Select
                value={model}
                disabled={locked}
                onChange={(e) => {
                  choose(e.target.value)
                  try {
                    localStorage.setItem("pulse-model", e.target.value)
                  } catch {}
                  fail("")
                }}
              >
                {[...new Set([...Object.keys(catalog), ...local.map((m) => m.name), model])].map((m) => (
                  <option key={m} value={m}>
                    {m}
                    {m === "qwen3:4b" ? " · рекомендована" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            {installed ? (
              <small>Установлена · {gb(installed.size)} на диске</small>
            ) : download ? (
              <button disabled={!ready || locked} className="btn secondary" onClick={() => A(true)}>
                <Download size={15} />
                Загрузить · ≈ {gb(download)}
              </button>
            ) : (
              <ErrorLine error="Выбранная модель не найдена." />
            )}
            {!preview && ready && !installed && download && (
              <small>Модель не установлена. Загрузка начнётся после подтверждения.</small>
            )}
            <details>
              <summary>Как настроить на Mac</summary>
              <p className="hint">
                Установите{" "}
                <a
                  className="text-btn"
                  target="_blank"
                  rel="noreferrer"
                  href="https://ollama.com/download/mac"
                >
                  Ollama для macOS
                </a>
                , откройте приложение и нажмите «Проверить Ollama». Выберите модель и подтвердите размер.
                Для Mac mini M4 с 16 ГБ рекомендуем Qwen3 4B. При нехватке памяти попробуйте Qwen2.5 3B.
              </p>
            </details>
            <div className="row hint">
              <ShieldCheck size={18} />
              Материал обрабатывается на компьютере преподавателя.
            </div>
            <ErrorLine error={error || jobError} />
            {locked ? (
              <div aria-live="polite" className="stack ai-progress">
                <b>{busy || job.message}</b>
                <div className="progress">
                  <i style={{ width: (busy ? 5 : job.progress) + "%" }} />
                </div>
                {running && (
                  <small>
                    {job.kind === "pull"
                      ? job.progress + "%"
                      : job.kind === "analyze"
                        ? "Анализ материала"
                        : job.questions.length + " из " + job.count}{" "}
                    · {timer(job.seconds)}
                  </small>
                )}
                <button className="btn secondary" disabled={busy === "Запускаем…"} onClick={cancel}>
                  Отменить
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn primary"
                disabled={!canRun}
                onClick={() => launch(mapped ? "generate" : "analyze")}
              >
                <Sparkles size={17} />
                {mapped ? "Создать и проверить тест" : "Анализировать материал"}
              </button>
            )}
            {mapped && !locked && (
              <small>
                В плане {questionsN(+prefs.count || 0)} · Тем{" "}
                {Math.min(+prefs.count || 0, job.topics.length)} из {job.topics.length}
              </small>
            )}
            {!locked && job.message && (
              <div className={job.phase === "error" ? "notice warn" : "hint"}>
                {job.message} · {timer(job.seconds)}
              </div>
            )}
            {job.warnings?.map((w, i) => (
              <small key={i}>{w}</small>
            ))}
            {has && !running && (
              <div className="stack ai-results">
                <div>
                  {result !== job && <p>Предыдущий результат</p>}
                  {result.report && <p>Нужна проверка · {result.report.manual}</p>}
                  <b>{questionsN(result.questions.length)}</b>
                  <br />
                  <small>
                    {result.title} · {result.model}
                  </small>
                </div>
                <button className="btn primary" onClick={openEditor}>
                  Проверить в редакторе
                  <ArrowRight size={16} />
                </button>
                <small>Публикация только вручную. Сохраните черновик перед новой генерацией.</small>
              </div>
            )}
            <button className="text-btn" disabled={locked} onClick={() => F(true)}>
              Генератор без ИИ
            </button>
          </section>
        </aside>
      </div>
      {ask && (
        <Modal title="Загрузить модель?" close={() => A(false)}>
          <div className="stack">
            <p>
              Ollama загрузит {model} на этот компьютер. Размер загрузки около {gb(download)}. Понадобятся
              интернет и место на диске.
            </p>
            <div className="row end">
              <button className="btn secondary" onClick={() => A(false)}>
                Отмена
              </button>
              <button className="btn primary" onClick={() => launch("pull")}>
                Подтвердить загрузку
              </button>
            </div>
          </div>
        </Modal>
      )}
      {fallback && <Generate {...{ apply, initial: { src, text, file } }} close={() => F(false)} />}
    </div>
  )
}
