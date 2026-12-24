import React, { useEffect, useRef, useState } from "react"
import { kindOf } from "./kinds"

export function claimCelebration({ work, student }, seen) {
  const key = "pulse-celebrated-" + student.id + "-" + (student.homeworkAttempt || 0) + "-" + (student.startedAt || "")
  if (seen.has(key)) return null
  seen.add(key)
  // Read both stores before writing. Local storage covers other tabs; session
  // storage and the hook's Set still work when persistent storage is unavailable.
  try { if (window.localStorage.getItem(key)) return null } catch {}
  try { if (sessionStorage.getItem(key)) return null } catch {}
  try { window.localStorage.setItem(key, "1") } catch {}
  try { sessionStorage.setItem(key, "1") } catch {}
  const name = String(student.name || "").trim() || "друг"
  const messages = [
    `Миссия выполнена, ${name}! 🎉 Английский побеждён!`,
    `Level up, ${name}! 🚀 +100 к английскому`,
    `Well done, ${name}! ⭐ Можно выдохнуть и налить чаю ☕`,
  ]
  const message = student.homeworkAttempt || kindOf(work) === "homework"
    ? `Домашка сдана, ${name}! 📚 Свобода!`
    : messages[Math.floor(Math.random() * messages.length)]
  return { key, message }
}

export default function Celebration({ message, close }) {
  const dialog = useRef(null)
  const [falling, setFalling] = useState(true)
  const [motion, setMotion] = useState(() => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  const [pieces] = useState(() => Array.from({ length: 44 }, (_, i) => ({
    left: (i + Math.random()) * 100 / 44 + "%",
    background: ["#315be2", "#e9ae35", "#e96d83", "#44a78b", "#9674d4"][i % 5],
    "--drift": (Math.random() - .5) * 140 + "px",
    "--spin": (Math.random() - .5) * 1000 + "deg",
    animationDuration: 1.9 + Math.random() * .45 + "s",
    animationDelay: Math.random() * .2 + "s",
    borderRadius: i % 3 === 0 ? "50%" : "2px",
  })))
  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement
    element.showModal()
    const timer = setTimeout(() => setFalling(false), 2600)
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)")
    const change = () => setMotion(!preference.matches)
    preference?.addEventListener?.("change", change)
    return () => {
      clearTimeout(timer)
      preference?.removeEventListener?.("change", change)
      element.close()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog className="celebration-dialog" ref={dialog} aria-label={message}
      onCancel={(e) => { e.preventDefault(); close() }}>
      <style>{`
        dialog.celebration-dialog{position:fixed;inset:0;margin:0;width:100%;max-width:none;height:100dvh;max-height:none;border-radius:0;background:transparent;box-shadow:none;overflow:hidden}
        .celebration-dialog::backdrop{background:#13254780;backdrop-filter:blur(4px)}
        .celebration-dialog>.celebration-frame{box-sizing:border-box;display:grid;place-items:center;width:100%;height:100%;padding:24px 16px;overflow:auto}
        .celebration-card{position:relative;z-index:1;box-sizing:border-box;width:min(440px,100%);padding:clamp(24px,6vw,36px);border-radius:24px;background:#fff;color:#172449;text-align:center;box-shadow:0 22px 90px #10234640}
        .celebration-card h2{margin:0 0 26px;font-size:clamp(23px,5.5vw,30px);line-height:1.35;overflow-wrap:anywhere;text-wrap:balance}
        .celebration-card .btn{width:100%;min-height:46px}
        .celebration-confetti{position:fixed;inset:0;overflow:hidden;pointer-events:none;user-select:none}
        .celebration-confetti span{position:absolute;top:-24px;width:8px;height:13px;animation-name:pulse-celebration-fall;animation-timing-function:linear;animation-fill-mode:both}
        @keyframes pulse-celebration-fall{0%{opacity:1;transform:translate3d(0,0,0) rotate(0deg)}90%{opacity:1}100%{opacity:0;transform:translate3d(var(--drift),calc(100dvh + 50px),0) rotate(var(--spin))}}
        @media(prefers-reduced-motion:reduce){.celebration-confetti{display:none!important}.celebration-confetti span{animation:none!important}}
      `}</style>
      <section className="celebration-frame">
        {falling && motion && <div className="celebration-confetti" aria-hidden="true">
          {pieces.map((style, i) => <span key={i} style={style} />)}
        </div>}
        <div className="celebration-card">
          <h2>{message}</h2>
          <button type="button" className="btn primary" autoFocus onClick={close}>Закрыть</button>
        </div>
      </section>
    </dialog>
  )
}
