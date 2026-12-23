import React, { useState, useEffect, useRef } from "react"
import { Globe, LoaderCircle, CircleStop, Check, Copy, RefreshCw, ExternalLink } from "lucide-react"
import QRCode from "qrcode"
import { api, Modal, ErrorLine, notify } from "./ui"

export function useLesson(enabled) {
  const [status, set] = useState({ state: "starting" })
  const [busy, wait] = useState(false)
  const seq = useRef(0)
  async function update(action) {
    if (action) wait(true)
    const id = ++seq.current
    try {
      const next = await (action ? api("tunnel/" + action, "POST", {}) : api("tunnel"))
      if (id === seq.current) set(next)
      if (action === "stop") notify("Урок завершён. Удалённый доступ закрыт.")
    } catch (e) {
      if (id === seq.current)
        set({
          state: "unknown",
          message:
            "Нет связи с локальным сервером. Закрытие туннеля не подтверждено. Проверьте окно Start.command.",
        })
      if (e.status === 401) window.dispatchEvent(new Event("loggedout"))
    } finally {
      if (action) wait(false)
    }
  }
  useEffect(() => {
    if (!enabled || busy) return
    update()
    const t = setInterval(() => update(), 2500)
    return () => clearInterval(t)
  }, [enabled, busy])
  return { status, busy, update }
}
export function LessonBar({ lesson, compact = false }) {
  const { status: { state, message, origin, provider, usage }, busy, update } = lesson
  const waiting = state === "starting" || state === "reconnecting"
  const stopped = state === "off" || state === "error"
  const ready = state === "ready"
  const label = provider === "ngrok" ? "ngrok" : "Cloudflare"
  const titles = {
    off: "Удалённый доступ выключен",
    ready: "Удалённый урок · " + label,
    starting: "Подключаем " + label,
    reconnecting: "Восстанавливаем связь · " + label,
    error: "Не удалось подключиться · " + label,
    unknown: "Проверьте соединение",
  }
  return (
    <>
    <section className={"lesson-bar " + state} aria-live="polite">
      <div className="row">
        {waiting ? <LoaderCircle size={19} className="spin" /> : <Globe size={19} />}
        <div>
          <strong>{titles[state]}</strong>
          <small>{message || (ready
            ? compact ? "Соединение проверено" : new URL(origin).host + " · Ссылки доступны в активных работах"
            : waiting ? "Проверяем доступность ссылки через HTTPS…"
            : "Выберите способ подключения. Ответы сохранены на компьютере.")}</small>
        </div>
      </div>
      {stopped ? (
        <div className="remote-provider-actions">
          <button disabled={busy} className="btn primary" onClick={() => update("start-ngrok")}>
            <RefreshCw size={16}/> Подключить ngrok
          </button>
          <button disabled={busy} className="btn secondary" onClick={() => update("start-cloudflare")}>
            <Globe size={16}/> Cloudflare
          </button>
        </div>
      ) : (
        !compact && (
          <button className="btn secondary red" disabled={busy} onClick={() => {
            if (confirm("Закрыть доступ ко всем работам по ссылкам этого урока? Сохранённые ответы останутся на компьютере. Убедитесь, что ученики закончили работу.")) update("stop")
          }}>
            <CircleStop size={17}/>{busy ? "Закрываем…" : "Завершить урок"}
          </button>
        )
      )}
    </section>
    {!compact && usage && (provider === "ngrok" || usage.requests > 0) && <NgrokUsage usage={usage} />}
    </>
  )
}
function NgrokUsage({ usage }) {
  const { month, requests, bodyBytes, requestLimit, byteLimit, incomplete } = usage
  const mb = (n) => (n / 1000000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })
  const pct = (n, limit) => Math.min(100, Math.max(0, n / limit * 100))
  return <section className="usage-meter" aria-label="Расход ngrok">
    <div className="usage-head">
      <strong>Расход ngrok · {month} (UTC)</strong>
      <a href="https://dashboard.ngrok.com/" target="_blank" rel="noreferrer" className="text-btn">Личный кабинет ngrok</a>
    </div>
    {requests == null || bodyBytes == null ? <small>Локальный счётчик временно недоступен.</small> : <div className="usage-grid">
      <div>
        <div className="usage-line"><span>Запросы</span><b>{requests.toLocaleString("ru-RU")} / {requestLimit.toLocaleString("ru-RU")}</b></div>
        <div className="usage-track"><div className={pct(requests,requestLimit)>=80?"usage-warn":""} style={{width:pct(requests,requestLimit)+"%"}} /></div>
      </div>
      <div>
        <div className="usage-line"><span>Ответы сервера</span><b>{mb(bodyBytes)} / {mb(byteLimit)} МБ</b></div>
        <div className="usage-track"><div className={pct(bodyBytes,byteLimit)>=80?"usage-warn":""} style={{width:pct(bodyBytes,byteLimit)+"%"}} /></div>
      </div>
    </div>}
    <small>Приблизительно, только запросы этой копии English with Antony с версии 2.5.1. Не учитываются заголовки, другие туннели и запросы, остановленные ngrok. Точные лимиты и остаток — в личном кабинете.{incomplete ? " Некоторые данные счётчика могли не сохраниться." : ""}</small>
  </section>
}
export function RemoteInvite({ lesson, w, close }) {
  const { state, origin, provider } = lesson.status
  const [link, set] = useState(null),
    [error, fail] = useState(""),
    [copied, mark] = useState(false),
    [rev, retry] = useState(0)
  const ref = useRef()
  useEffect(() => {
    let live = true
    set(null)
    fail("")
    mark(false)
    if (state === "ready") {
      api("tunnel/share", "POST", { id: w.id, origin })
        .then(async ({ url }) => {
          const qr = await QRCode.toDataURL(url, { margin: 3, width: 384, color: { dark: "#152549" } })
          if (live) set({ url, qr, origin })
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    }
    return () => {
      live = false
    }
  }, [w.id, state, origin, rev])
  async function copy() {
    try {
      await navigator.clipboard.writeText(link.url)
    } catch {
      if (!ref.current) return
      ref.current.focus()
      ref.current.select()
      if (!document.execCommand("copy"))
        return fail("Выделенная ссылка готова. Нажмите ⌘C для копирования.")
    }
    mark(true)
    setTimeout(() => mark(false), 2200)
  }
  return (
    <Modal title="Пригласить учеников" close={close}>
      <div className="stack invite">
        <b className="center">{w.title}</b>
        {state !== "ready" ? (
          <LessonBar lesson={lesson} compact />
        ) : link && link.origin === origin ? (
          <>
            <div className="center">
              <img src={link.qr} alt="QR-код работы" />
            </div>
            <p className="notice">
              Ученикам нужен браузер. Доступ открыт до завершения урока.
              {provider === "ngrok" && " При первом входе возможна страница ngrok с кнопкой Visit Site. При предупреждении о сертификате не продолжайте."}
            </p>
            <input
              readOnly
              aria-label="Ссылка для учеников"
              ref={ref}
              value={link.url}
              onClick={(e) => e.target.select()}
            />
            <button className="btn primary" onClick={copy}>
              {copied ? <Check size={17} /> : <Copy size={17} />}
              {copied ? "Ссылка скопирована" : "Скопировать ссылку для учеников"}
            </button>
            <a target="_blank" className="row text-btn center" href={link.url} rel="noreferrer">
              Проверить вход ученика
              <ExternalLink size={15} />
            </a>
          </>
        ) : (
          !error && <div className="center">Готовим ссылку…</div>
        )}
        {error && (
          <>
            <ErrorLine error={error} />
            <button className="text-btn" onClick={() => retry(rev + 1)}>
              Получить ссылку снова
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
