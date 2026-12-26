// Teacher-pupil messages during a test: the shared thread view and the pupil's button.
import React, { useEffect, useRef, useState } from "react"
import { MessageSquare, Send } from "lucide-react"
import { api, Modal, time } from "./ui"
import { VoiceRecorder, VoiceMessage } from "./voice.jsx"
import { beep, useSound } from "./alerts.jsx"

export function Thread({ messages, mine, send, sendVoice, voiceUrl, empty, markRead }) {
  const [text, setText] = useState("")
  const [emojis, setEmojis] = useState(false)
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
  useEffect(() => {
    if(!markRead)return
    let stopped=false,busy=false,retryAfter=0
    async function visible(){
      if(stopped||busy||Date.now()<retryAfter||document.hidden||!document.hasFocus()||!list.current)return
      const dialog=list.current.closest("dialog"),dialogs=[...document.querySelectorAll("dialog[open]")]
      if(dialogs.length&&dialogs.at(-1)!==dialog)return
      const box=list.current.getBoundingClientRect(),clip=dialog?.getBoundingClientRect()||box
      const top=Math.max(0,box.top,clip.top),bottom=Math.min(innerHeight,box.bottom,clip.bottom)
      const ids=[...list.current.querySelectorAll("[data-unread]")].filter(node=>{
        const r=node.getBoundingClientRect()
        return r.width>0&&Math.min(r.bottom,bottom)-Math.max(r.top,top)>=Math.min(24,r.height)
      }).map(node=>Number(node.dataset.messageId))
      if(!ids.length)return
      busy=true
      try{await markRead(ids)}catch{retryAfter=Date.now()+3000}finally{busy=false}
    }
    const timer=setInterval(visible,700)
    list.current?.addEventListener("scroll",visible)
    window.addEventListener("focus",visible);document.addEventListener("visibilitychange",visible)
    visible()
    return ()=>{stopped=true;clearInterval(timer);list.current?.removeEventListener("scroll",visible);window.removeEventListener("focus",visible);document.removeEventListener("visibilitychange",visible)}
  },[messages,markRead])
  function insertEmoji(emoji){
    const input=field.current,start=input?.selectionStart??text.length,end=input?.selectionEnd??start
    const next=text.slice(0,start)+emoji+text.slice(end)
    if(next.length>500)return
    setText(next);setEmojis(false)
    requestAnimationFrame(()=>{input?.focus();input?.setSelectionRange(start+emoji.length,start+emoji.length)})
  }
  async function submit(e) {
    e?.preventDefault()
    if (busy || !text.trim()) return
    setBusy(true)
    setError("")
    try {
      const sent=text
      await send(sent.trim())
      setText(current=>current===sent?"":current)
    } catch (x) {
      setError(x.message)
    }
    setBusy(false)
  }
  return (
    <div className={"chat"+(emojis?" chat-with-emojis":"")}>
      <ol className="chat-list" ref={list} aria-live="polite">
        {!messages.length && <li className="muted">{empty}</li>}
        {messages.map((m) => (
          <li key={m.id} data-message-id={m.id} data-unread={m.teacher!==mine&&!m.read ? "true" : undefined} className={m.teacher === mine ? "chat-mine" : "chat-theirs"}>
            {m.voice ? <VoiceMessage url={voiceUrl(m.id)} seconds={m.voice} /> : <p>{m.text}</p>}
            <small className="chat-message-meta"><time dateTime={m.at}>{time(m.at)}</time>
              {m.teacher===mine && <span className={"chat-receipt"+(m.read?" is-read":"")}>
                {m.read ? m.readAt ? <>✓✓ Прочитано, <time dateTime={m.readAt} title={new Date(m.readAt).toLocaleString("ru-RU")}>{time(m.readAt)}</time></> : "✓✓ Прочитано (время не записано)" : "✓ Отправлено"}
              </span>}
            </small>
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
          <div className="chat-compose-actions">
          <button type="button" className="btn secondary chat-emoji-toggle" aria-label="Выбрать эмодзи" aria-expanded={emojis} onMouseDown={e=>e.preventDefault()} onClick={()=>setEmojis(!emojis)}>🙂</button>
          <button className="btn primary" disabled={busy || !text.trim()}>
            <Send size={16} /> Отправить
          </button>
          </div>
          {emojis&&<div className="chat-emojis" role="group" aria-label="Эмодзи">{["🙂","😊","👍","👏","🎉","✅","❓","💡","📚","🎧","✍️","💪","❤️","😂","🤔","🙏"].map(emoji=><button key={emoji} type="button" aria-label={emoji} onMouseDown={e=>e.preventDefault()} onClick={()=>insertEmoji(emoji)}>{emoji}</button>)}</div>}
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
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState([])
  // The regular answer sync already carries the thread; an open window asks more often.
  const byId = new Map()
  for(const m of [...initial,...fresh]){const old=byId.get(m.id);byId.set(m.id,{...m,read:!!(m.read||old?.read),readAt:m.readAt||old?.readAt})}
  const messages = [...byId.values()].sort((a, b) => a.id - b.id)
  const unread = messages.filter((m) => m.teacher && !m.read).length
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
            markRead={async ids=>setFresh((await api(endpoint+"/chat","PATCH",{ids})).messages)}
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
