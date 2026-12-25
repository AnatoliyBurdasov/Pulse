import React, { useEffect, useState } from "react"
import { Modal } from "./ui"
import { guide, readGuide, saveGuide } from "./audio-guide"

export function useAudioGuide(name, wanted) {
  const [state, setState] = useState(() => readGuide(name))
  const [asked, setAsked] = useState(false)
  const [blocked, setBlocked] = useState(true)
  const first = wanted && !state.seen
  // The control-mode window comes first: the guide waits until it is closed.
  useEffect(() => {
    if (!first) return
    const check = () => setBlocked(!!document.querySelector("dialog.pc-dialog[open]"))
    const timer = setInterval(check, 300)
    return () => clearInterval(timer)
  }, [first])
  function update(next) {
    setState(next)
    saveGuide(name, next)
  }
  return {
    lang: state.lang,
    open: asked || (first && !blocked),
    show: () => setAsked(true),
    close: () => {
      setAsked(false)
      update({ ...state, seen: true })
    },
    choose: (lang) => update({ ...state, lang }),
  }
}

export function AudioGuide({ lang, choose, close }) {
  const text = guide[lang]
  return (
    <Modal title={lang === "uz" ? "Qoʻllanma" : "Инструкция"} cls="audio-guide" close={close}>
      <div className="audio-guide-langs" role="group" aria-label="Язык / Til">
        {[["ru", "Русский"], ["uz", "Oʻzbekcha"]].map(([key, label]) => (
          <button type="button" key={key} aria-pressed={lang === key} onClick={() => choose(key)}>
            {label}
          </button>
        ))}
      </div>
      <div lang={lang}>
        <h3>{text.title}</h3>
        <ol>
          {text.steps.map((step, i) => (
            <li key={i}>
              <span className="audio-guide-icon" aria-hidden="true">{step.icon}</span>
              <div>
                <p><b>{i + 1}.</b> {step.text}</p>
                {step.options && <ul>{step.options.map((option) => <li key={option}>{option}</li>)}</ul>}
                {step.buttons && (
                  <div className="audio-guide-samples" aria-hidden="true">
                    {step.buttons.map((button) => <span key={button}>{button}</span>)}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
        {text.warnings.map((warning) => <p className="audio-guide-warning" key={warning}>❗ {warning}</p>)}
      </div>
      <div className="audio-guide-done">
        <button type="button" className="btn primary" onClick={close}>Понятно / Tushunarli</button>
      </div>
    </Modal>
  )
}
