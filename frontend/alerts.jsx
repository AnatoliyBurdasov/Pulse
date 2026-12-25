// Sound and notices about new chat messages.
import React, { useEffect, useRef, useState } from "react"
import { MessageSquare, X } from "lucide-react"
import { api } from "./ui"

let audio = null
// Browsers play sound only after the person has touched the page once.
function unlock() {
  const Context = window.AudioContext || window.webkitAudioContext
  if (!Context) return
  audio ||= new Context()
  if (audio.state === "suspended") audio.resume().catch(() => {})
}
export function useSound() {
  useEffect(() => {
    document.addEventListener("pointerdown", unlock)
    document.addEventListener("keydown", unlock)
    return () => {
      document.removeEventListener("pointerdown", unlock)
      document.removeEventListener("keydown", unlock)
    }
  }, [])
}
export function beep() {
  if (!audio || audio.state !== "running") return
  ;[0, 0.18].forEach((delay, i) => {
    const tone = audio.createOscillator()
    const volume = audio.createGain()
    const at = audio.currentTime + delay
    tone.frequency.value = i ? 1175 : 880
    volume.gain.setValueAtTime(0.2, at)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.16)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.17)
  })
}

// The teacher's notice, on every page with the Pulse header.
export function TeacherAlerts() {
  const [items, setItems] = useState([])
  const [hidden, setHidden] = useState(0)
  const seen = useRef(0)
  useSound()
  useEffect(() => {
    let stopped = false
    const load = () =>
      api("chat/unread").then(
        (r) => {
          if (stopped) return
          // The thread open on screen is being read right now.
          const list = r.items.filter((x) => x.student !== window.pulseOpenThread)
          const last = Math.max(0, ...list.map((x) => x.last))
          if (last > seen.current) beep()
          seen.current = Math.max(seen.current, last)
          setItems(list)
        },
        () => {},
      )
    load()
    const timer = setInterval(load, 5000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [])
  const count = items.reduce((sum, x) => sum + x.count, 0)
  // Pages set their own titles; keep the counter in front of whichever is current.
  useEffect(() => {
    const paint = () => {
      const base = document.title.replace(/^\(\d+\) /, "")
      const next = (count ? "(" + count + ") " : "") + base
      if (document.title !== next) document.title = next
    }
    paint()
    const timer = setInterval(paint, 1000)
    return () => clearInterval(timer)
  }, [count])
  const newest = Math.max(0, ...items.map((x) => x.last))
  if (!count || newest <= hidden) return null
  return (
    <aside className="chat-alert surface pad stack" role="status">
      <div className="row spread">
        <b><MessageSquare size={17} /> Новые сообщения: {count}</b>
        <button type="button" className="icon-btn" aria-label="Скрыть" onClick={() => setHidden(newest)}>
          <X size={18} />
        </button>
      </div>
      {items.map((x) => (
        <a key={x.student} href={"/work/" + x.work + "?talk=" + x.student}>
          <b>{x.name}</b> · {x.title} ({x.count})
        </a>
      ))}
    </aside>
  )
}
