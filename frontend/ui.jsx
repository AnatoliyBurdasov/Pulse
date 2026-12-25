import { complete, ComplexAnswer, extraTypes } from "./formats"
import React, { useEffect, useState, useRef } from "react"
import {
  X,
  ChevronDown,
  LoaderCircle,
  Check,
  CircleAlert,
  Inbox,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
} from "lucide-react"
export const statuses = { active: "Активна", draft: "Черновик", closed: "Завершена" }
export const types = {
  choice: "Один вариант",
  short: "Короткий ответ",
  open: "Развёрнутый ответ",
  ...extraTypes,
}
export const colors = ["green", "purple", "blue", "orange", "pink", "teal"]
export const symbols = ["А", "Б", "В", "Г", "Д", "Е", "Ж", "З"]
export const newQuestion = (type = "choice") => ({
  type,
  prompt: "",
  options:
    type === "tf"
      ? ["True", "False"]
      : type === "multi"
        ? ["", "", "", ""]
        : type === "match"
          ? ["", "", ""]
          : type === "choice"
            ? ["", ""]
            : [],
  ...(type === "match"
    ? { key: [1, 2, 0], left: ["", "", ""] }
    : type === "multi"
      ? { key: [] }
      : type === "blank"
        ? { alternatives: [] }
        : {}),
  answer: "",
  points: 1,
  page: 0,
  ...globalThis.PulseAdvanced.fresh(type),
})
export const isNgrok = () => /\.ngrok-free\.(?:dev|app)$/.test(location.hostname)

export function go(path) {
  if (document.getElementById("pulse-teacher-header")) {
    location.assign(path)
    return
  }
  if (location.pathname + location.search !== path) {
    if (!window.dispatchEvent(new Event("pulse-leave", { cancelable: true }))) return
    history.pushState({}, "", path)
  }
  window.dispatchEvent(new Event("popstate"))
}
export function notify(message, bad = false) {
  window.dispatchEvent(new CustomEvent("notify", { detail: { message, bad } }))
}
export async function api(path, method = "GET", body) {
  let r
  try {
    r = await fetch("/api/" + path, {
      method,
      signal:
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(path === "generate" ? 45000 : 18000)
          : undefined,
      cache: "no-store",
      headers: { "Content-Type": "application/json",
        ...(path.startsWith("join/") && /\.ngrok-free\.(?:dev|app)$/.test(location.hostname) ? {"ngrok-skip-browser-warning": "1"} : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw Error("Нет связи с сервером. Проверьте подключение.")
  }
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) {
    let err = Error(data?.error || "Сервер недоступен. Попробуйте ещё раз.")
    err.status = r.status
    if (
      err.status === 401 &&
      (path.startsWith("works") || path.startsWith("tunnel") || path.startsWith("ai/"))
    )
      window.dispatchEvent(new Event("loggedout"))
    throw err
  }
  return data
}
export function useRequest(fetcher, delay, dep) {
  const [state, set] = useState({ loading: true })
  const [rev, rerun] = useState(0)
  useEffect(() => {
    let valid = true,
      timer
    async function refresh() {
      try {
        const d = await fetcher()
        if (valid) set({ data: d })
      } catch (err) {
        if (valid) set((s) => ({ ...s, loading: false, error: err.message }))
      }
      if (valid && delay) timer = setTimeout(refresh, delay)
    }
    refresh()
    return () => {
      valid = false
      clearTimeout(timer)
    }
  }, [dep, rev, delay])
  return { ...state, refresh: () => rerun((x) => x + 1) }
}
export const plural = (n, a, b, c) =>
  n + " " + (n % 100 >= 11 && n % 100 <= 14 ? c : n % 10 === 1 ? a : [2, 3, 4].includes(n % 10) ? b : c)
export const questionsN = (n) => plural(n, "вопрос", "вопроса", "вопросов")
export const studentsN = (n) => plural(n, "ученик", "ученика", "учеников")
export const pointsN = (n) => plural(n, "балл", "балла", "баллов")
export const total = (w) => w.questions.reduce((s, q) => s + Number(q.points), 0)
export const score = (s) => Number(s.grades.reduce((a, g) => a + (g || 0), 0).toFixed(2))
export const done = (s, w) => s.answers.filter((a, i) => complete(w?.questions?.[i], a)).length
export const submitted = (w) => w.students.filter((s) => s.submittedAt)
export const pending = (s) => s.submittedAt && s.grades.some((g) => g == null)
export const online = (s) => !s.demo && Date.now() - Date.parse(s.lastSeen) < (s.presenceTimeoutMs || 20000)
export const shortDate = (d) =>
  new Date(d).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }).replace(/\.$/, "")
export const time = (d) => new Date(d).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
export function label(w) {
  return [w.subject, w.group].filter(Boolean).join(" · ")
}
export function initials(s) {
  return (
    s
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((a) => a[0])
      .join("")
      .toUpperCase() || "У"
  )
}
export function Avatar({ name }) {
  return (
    <span
      className={"avatar " + colors[Array.from(name || "У").reduce((n, c) => n + c.charCodeAt(0), 0) % 6]}
    >
      {initials(name)}
    </span>
  )
}
export function Status({ work: w }) {
  return (
    <span className={"badge " + (w.trashedAt ? "closed" : w.status)}>
      <i />
      {w.trashedAt ? "В корзине" : statuses[w.status]}
    </span>
  )
}
export function Logo({ student = false }) {
  return (
    <a
      className="brand"
      href={student ? location.pathname : "/"}
      onClick={
        student
          ? (e) => e.preventDefault()
          : (e) => {
              e.preventDefault()
              go("/")
            }
      }
    >
      <img src="/pulse.svg" alt="" />
      <span className="brand-name">English with Antony</span>
    </a>
  )
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={30} />
      Загрузка…
    </div>
  )
}
export function ErrorLine({ error }) {
  return error ? (
    <div role="alert" className="error">
      <CircleAlert size={17} />
      {error}
    </div>
  ) : null
}
export function Empty({ title, children, icon: Icon = Inbox }) {
  return (
    <div className="empty surface">
      <Icon size={38} strokeWidth={1.65} />
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Back({ onClick = () => go("/"), children = "К работам" }) {
  return (
    <button className="back" onClick={onClick}>
      <ArrowLeft size={17} />
      {children}
    </button>
  )
}
export function Submit({ children, busy = false, disabled = false, cls = "primary", ...rest }) {
  return (
    <button className={"btn " + cls} disabled={disabled || busy} {...rest}>
      {busy && <LoaderCircle className="spin" size={16} />}
      {children}
    </button>
  )
}
export function Field({ label, children, extra }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {extra && <small>{extra}</small>}
    </label>
  )
}
export function Select({ children, ...p }) {
  return (
    <span className="select">
      <select {...p}>{children}</select>
      <ChevronDown size={16} />
    </span>
  )
}
export function Switch({ checked, onChange, children }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
      <div>{children}</div>
    </label>
  )
}
export function Popup({ button, children, cls = "", align = "right" }) {
  const [open, set] = useState(false),
    ref = useRef()
  const [flip, orient] = useState(false)
  useEffect(() => {
    if (!open) return
    function close(e) {
      if (!ref.current?.contains(e.target) || e.key === "Escape") set(false)
    }
    document.addEventListener("click", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("click", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  return (
    <div ref={ref} className={"pop " + cls}>
      {React.cloneElement(button, {
        "aria-expanded": open,
        onClick: () => {
          if (!open) {
            const r = ref.current.getBoundingClientRect()
            orient(r.top > 300 && innerHeight - r.bottom < 300)
          }
          set(!open)
        },
      })}
      {open && (
        <div className={"dropdown " + align + (flip ? " flip" : "")} onClick={() => set(false)}>
          {children}
        </div>
      )}
    </div>
  )
}
export function Modal({ title, close, children, cls = "" }) {
  const ref = useRef()
  useEffect(() => {
    const d = ref.current
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={cls}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
      aria-label={title}
    >
      <section>
        <header className="row spread">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Закрыть" onClick={close}>
            <X size={22} />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  )
}
export function Toast() {
  const [toast, set] = useState(null)
  useEffect(() => {
    let timer
    function show(e) {
      set(e.detail)
      clearTimeout(timer)
      timer = setTimeout(() => set(null), 3500)
    }
    window.addEventListener("notify", show)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("notify", show)
    }
  }, [])
  return toast ? (
    <div role="status" className="toast">
      {toast.bad ? <CircleAlert /> : <Check />}
      {toast.message}
    </div>
  ) : null
}
export function AnswerField({ q, value, onChange, disabled = false }) {
  if (["multi", "match","order","gaps","correction"].includes(q.type)) return <ComplexAnswer {...{ q, value, onChange, disabled }} />
  return ["choice", "tf"].includes(q.type) ? (
    <div className="answers">
      {q.options.map((o, i) => (
        <button
          key={i}
          className={"option " + (o === value ? "selected" : "")}
          disabled={disabled}
          type="button"
          aria-pressed={o === value}
          onClick={() => onChange(o)}
        >
          <b>{symbols[i]}</b>
          <span>{o}</span>
          {value === o && <Check size={18} />}
        </button>
      ))}
    </div>
  ) : ["short", "blank"].includes(q.type) ? (
    <input
      placeholder="Введите ответ"
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="none"
      spellCheck={false}
      aria-label="Короткий ответ"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      maxLength={500}
      disabled={disabled}
    />
  ) : (
    <textarea
      placeholder="Напишите развёрнутый ответ"
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="none"
      spellCheck={false}
      aria-label="Развёрнутый ответ"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      rows={6}
      maxLength={4000}
      disabled={disabled}
    />
  )
}
export function AnswerSheet({
  w,
  answers,
  onChange,
  index: i,
  setIndex,
  disabled = false,
  finish,
  label = "Сдать работу",
  busy = false,
  pinned = false,
  children,
}) {
  const sheet = useRef(null)
  const q = w.questions[i],
    n = w.questions.length,
    answered = answers.filter((a, j) => complete(w.questions[j], a)).length
  function jump(j) {
    setIndex(j)
    // With a pinned player the question itself must stay in view, not the top of the page.
    if (pinned) sheet.current?.scrollIntoView({ block: "start" })
    else window.scrollTo(0, 0)
  }
  return (
    <>
      <section data-pulse-task="" className={"surface pad" + (pinned ? " sheet pinned" : "")} ref={sheet}>
        <div className="spread row">
          <b>
            Вопрос {i + 1} из {n}
          </b>
          <span className="muted">{pointsN(q.points)}</span>
        </div>
        <div className="progress">
          <i style={{ width: (100 * answered) / n + "%" }} />
        </div>
        <div className="qnav">
          {w.questions.map((_, j) => (
            <button
              key={j}
              onClick={() => jump(j)}
              className={j === i ? "current" : complete(w.questions[j], answers[j]) ? "answered" : ""}
            >
              {j + 1}
            </button>
          ))}
        </div>
        {q.instruction && <p className="instruction">{q.instruction}</p>}
        {q.type !== "gaps" && <h2 className="prompt">{q.prompt}</h2>}
        <AnswerField q={q} value={answers[i] || ""} onChange={(v) => onChange(i, v)} disabled={disabled} />
        {children}
        <div className="row spread answer-bottom">
          <button className="btn secondary" onClick={() => jump(i - 1)} disabled={i === 0}>
            <ChevronLeft size={16} />
            Назад
          </button>
          {i === n - 1 || answered === n ? (
            <Submit busy={busy} onClick={finish} disabled={disabled}>
              {label}
            </Submit>
          ) : (
            <button className="btn primary" onClick={() => jump(i + 1)}>
              Далее
              <ChevronRight size={16} />
            </button>
          )}
        </div>
      </section>
    </>
  )
}
