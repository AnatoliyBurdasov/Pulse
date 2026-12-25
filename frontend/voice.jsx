// Voice messages in the teacher-pupil chat: recording, sending and playing.
import React, { useEffect, useRef, useState } from "react"
import { Mic, Play, Send, Square, Trash2 } from "lucide-react"

const RATE = 16000
const SECONDS = 60
const clock = (s) => Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0")

// Every browser records in its own format. All of them are turned into the same mono WAV,
// which the server can check and compress, and which every phone can play.
async function toWav(blob) {
  const Context = window.AudioContext || window.webkitAudioContext
  const context = new Context()
  let decoded
  try {
    const bytes = await blob.arrayBuffer()
    decoded = await new Promise((ok, fail) => context.decodeAudioData(bytes, ok, fail))
  } finally {
    context.close()
  }
  const length = Math.min(SECONDS * RATE, Math.ceil(decoded.duration * RATE))
  const offline = new OfflineAudioContext(1, length, RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  const samples = (await offline.startRendering()).getChannelData(0)
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const word = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  word(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  word(8, "WAVE")
  word(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  word(36, "data")
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true))
  return new Blob([view], { type: "audio/wav" })
}

const toBase64 = (blob) =>
  new Promise((ok, fail) => {
    const reader = new FileReader()
    reader.onload = () => ok(String(reader.result).split(",")[1])
    reader.onerror = fail
    reader.readAsDataURL(blob)
  })

// The browser's permission question takes the focus: exam mode must not count that as leaving.
async function microphone() {
  const flag = document.documentElement.dataset
  flag.micPrompt = "1"
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true })
  } finally {
    setTimeout(() => delete flag.micPrompt, 1500)
  }
}

export function VoiceRecorder({ send, onError }) {
  const [state, setState] = useState("idle") // idle, asking, recording, preparing, ready, sending
  const [elapsed, setElapsed] = useState(0)
  const [clip, setClip] = useState(null)
  const recorder = useRef(null)
  const alive = useRef(true)
  function release() {
    const current = recorder.current
    recorder.current = null
    if (!current) return
    clearInterval(current.timer)
    current.media.onstop = null
    if (current.media.state !== "inactive") current.media.stop()
    current.stream.getTracks().forEach((t) => t.stop())
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      release()
    }
  }, [])
  useEffect(() => () => clip && URL.revokeObjectURL(clip.url), [clip])

  async function start() {
    onError("")
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
      return onError("Здесь нельзя записать голос. Откройте ссылку в Safari или Chrome.")
    setState("asking")
    let stream
    try {
      stream = await microphone()
      if (!alive.current) return stream.getTracks().forEach((t) => t.stop())
      const media = new MediaRecorder(stream)
      const parts = []
      media.ondataavailable = (e) => e.data.size && parts.push(e.data)
      media.onstop = async () => {
        clearInterval(recorder.current?.timer)
        stream.getTracks().forEach((t) => t.stop())
        recorder.current = null
        setState("preparing")
        try {
          const blob = await toWav(new Blob(parts, { type: media.mimeType }))
          if (!alive.current) return
          setClip({ blob, url: URL.createObjectURL(blob) })
          setState("ready")
        } catch {
          if (!alive.current) return
          setState("idle")
          onError("Не получилось обработать запись. Попробуйте ещё раз.")
        }
      }
      const began = Date.now()
      const timer = setInterval(() => {
        const passed = Math.floor((Date.now() - began) / 1000)
        setElapsed(Math.min(passed, SECONDS))
        if (passed >= SECONDS && media.state === "recording") media.stop()
      }, 250)
      recorder.current = { media, stream, timer }
      setElapsed(0)
      media.start()
      setState("recording")
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop())
      if (!alive.current) return
      setState("idle")
      onError(
        e?.name === "NotAllowedError"
          ? "Нет доступа к микрофону. Разрешите его для этого сайта в настройках браузера."
          : "Микрофон не найден или занят другим приложением.",
      )
    }
  }
  function discard() {
    release()
    setClip(null)
    setState("idle")
  }
  async function submit() {
    setState("sending")
    onError("")
    try {
      await send(await toBase64(clip.blob))
      if (!alive.current) return
      discard()
    } catch (x) {
      if (!alive.current) return
      setState("ready")
      onError(x.message)
    }
  }
  if (state === "recording")
    return (
      <div className="voice-box" role="group" aria-label="Запись голосового сообщения">
        <span className="voice-live" role="status">● Идёт запись {clock(elapsed)} из {clock(SECONDS)}</span>
        <button type="button" className="btn primary" onClick={() => recorder.current?.media.stop()}>
          <Square size={16} /> Готово
        </button>
        <button type="button" className="btn secondary" onClick={discard}>Отмена</button>
      </div>
    )
  if (clip)
    return (
      <div className="voice-box" role="group" aria-label="Прослушать перед отправкой">
        <audio controls src={clip.url} />
        <button type="button" className="btn primary" disabled={state === "sending"} onClick={submit}>
          <Send size={16} /> {state === "sending" ? "Отправляю…" : "Отправить голосовое"}
        </button>
        <button type="button" className="btn secondary" disabled={state === "sending"} onClick={discard}>
          <Trash2 size={16} /> Удалить
        </button>
      </div>
    )
  return (
    <button type="button" className="btn secondary voice-start" disabled={state !== "idle"} onClick={start}>
      <Mic size={16} /> {state === "asking" ? "Разрешите микрофон…" : state === "preparing" ? "Готовлю запись…" : "Голосовое"}
    </button>
  )
}

// Downloaded only on demand, as a whole file: phones cannot stream it from a plain link.
export function VoiceMessage({ url, seconds }) {
  const [src, setSrc] = useState("")
  const [state, setState] = useState("")
  const player = useRef(null)
  useEffect(() => () => src && URL.revokeObjectURL(src), [src])
  useEffect(() => {
    // Safari may refuse to start by itself; the controls stay visible then.
    if (src) player.current?.play().catch(() => {})
  }, [src])
  async function load() {
    setState("load")
    try {
      const ngrok = /\.ngrok-free\.(?:dev|app)$/.test(location.hostname)
      const r = await fetch(url, { cache: "no-store", headers: ngrok ? { "ngrok-skip-browser-warning": "1" } : {} })
      if (!r.ok) throw Error()
      setSrc(URL.createObjectURL(await r.blob()))
      setState("")
    } catch {
      setState("error")
    }
  }
  if (src) return <audio ref={player} className="voice-player" controls src={src} />
  return (
    <>
      <button type="button" className="btn secondary small" disabled={state === "load"} onClick={load}>
        <Play size={15} /> {state === "load" ? "Загружаю…" : "Голосовое " + clock(seconds)}
      </button>
      {state === "error" && <p className="chat-error">Не загрузилось. Нажмите ещё раз.</p>}
    </>
  )
}
