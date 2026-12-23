import React, { useState, useEffect, useRef } from "react"
import { Globe, LoaderCircle, CircleStop, Check, Copy, RefreshCw, ExternalLink } from "lucide-react"
import QRCode from "qrcode"
import { api, Modal, ErrorLine, notify } from "./ui"
import { pulse251Usage } from "./usage"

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
            <RefreshCw size={16}/>Подключить ngrok
          </button>
          <button disabled={busy} className="btn secondary" onClick={() => update("start-cloudflare")}>
            <Globe size={16}/>Cloudflare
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
    {!compact && usage && pulse251Usage(usage, lesson)}
    </>
  )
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
