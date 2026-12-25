// Teacher-pupil messages during a test: the shared thread view and the pupil's button.
import React, { useEffect, useRef, useState } from "react"
import { MessageSquare, Send } from "lucide-react"
import { api, Modal, time } from "./ui"
import { VoiceRecorder, VoiceMessage } from "./voice.jsx"
import { beep, useSound } from "./alerts.jsx"

export function Thread({ messages, mine, send, sendVoice, voiceUrl, empty }) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const list = useRef(null)
  const field = useRef(null)
  // The dialog focuses its close button when it opens; move on to the message field.
  useEffect(() => {
    const timer = setTimeout(() => field.current?.focus(), 50)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages.length])
  async function submit(e) {
    e?.preventDefault()
    if (busy || !text.trim()) return
    setBusy(true)
    setError("")
    try {
      await send(text.trim())
      setText("")
    } catch (x) {
      setError(x.message)
    }
    setBusy(false)
  }
  return (
    <div className="chat">
      <ol className="chat-list" ref={list} aria-live="polite">
        {!messages.length && <li className="muted">{empty}</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.teacher === mine ? "chat-mine" : "chat-theirs"}>
            {m.voice ? <VoiceMessage url={voiceUrl(m.id)} seconds={m.voice} /> : <p>{m.text}</p>}
            <small>{time(m.at)}</small>
          </li>
        ))}
      </ol>
      {send && (
        <form onSubmit={submit}>
          <textarea
            ref={field}
            aria-label="Сообщение"
            placeholder="Напишите сообщение"
            rows={2}
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) submit(e)
            }}
          />
          <button className="btn primary" disabled={busy || !text.trim()}>
            <Send size={16} /> Отправить
          </button>
        </form>
      )}
      {send && sendVoice && <VoiceRecorder send={sendVoice} onError={setError} />}
      {error && (
        <p className="chat-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function PupilChat({ endpoint, studentId, initial }) {
  const key = "pulse-chat-" + studentId
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState([])
  const [seen, setSeen] = useState(() => {
    try {
      return Number(sessionStorage.getItem(key)) || 0
    } catch {
      return 0
    }
  })
  // The regular answer sync already carries the thread; an open window asks more often.
  const byId = new Map([...initial, ...fresh].map((m) => [m.id, m]))
  const messages = [...byId.values()].sort((a, b) => a.id - b.id)
  const last = messages.length ? messages[messages.length - 1].id : 0
  const unread = messages.filter((m) => m.teacher && m.id > seen).length
  useSound()
  const heard = useRef(null)
  const [quiet, setQuiet] = useState(0)
  const incoming = messages.reduce((id, m) => (m.teacher ? m.id : id), 0)
  useEffect(() => {
    if (heard.current !== null && incoming > heard.current) beep()
    heard.current = incoming
  }, [incoming])
  useEffect(() => {
    if (!open) return
    let stopped = false
    const load = () => {
      if (!document.hidden)
        api(endpoint + "/chat").then(
          (r) => !stopped && setFresh(r.messages),
          () => {},
        )
    }
    load()
    const timer = setInterval(load, 8000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [open, endpoint])
  useEffect(() => {
    if (!open || last <= seen) return
    setSeen(last)
    try {
      sessionStorage.setItem(key, String(last))
    } catch {
      /* Storage can be disabled by the browser. */
    }
  }, [open, last])
  return (
    <>
      {!open && unread > 0 && incoming > quiet && (
        <aside className="chat-alert surface pad stack" role="status">
          <b>💬 Новое сообщение от учителя</b>
          <div className="row">
            <button type="button" className="btn primary small" onClick={() => setOpen(true)}>Открыть</button>
            <button type="button" className="btn secondary small" onClick={() => setQuiet(incoming)}>Позже</button>
          </div>
        </aside>
      )}
      <button
        type="button"
        className={"btn chat-button " + (unread ? "primary" : "secondary")}
        onClick={() => setOpen(true)}
      >
        <MessageSquare size={18} />
        {unread ? "Новое от учителя: " + unread : "Написать учителю"}
      </button>
      {open && (
        <Modal title="Переписка с учителем" close={() => setOpen(false)}>
          <Thread
            messages={messages}
            mine={false}
            empty="Здесь можно задать вопрос учителю."
            send={async (text) => setFresh((await api(endpoint + "/chat", "POST", { text })).messages)}
            sendVoice={async (voice) => setFresh((await api(endpoint + "/chat/voice", "POST", { voice })).messages)}
            voiceUrl={(id) => "/api/" + endpoint + "/voice/" + id}
          />
        </Modal>
      )}
    </>
  )
}
