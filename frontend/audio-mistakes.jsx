// Pupils' mistakes for one recording, next to its script.
import React, { useEffect, useState } from "react"
import { api } from "./ui"
import { solution } from "./formats"
import { mistake } from "./mistakes.jsx"

export function AudioMistakes({ wid, questions, chosen, show }) {
  const [work, setWork] = useState(null), [error, setError] = useState(""), [pupil, setPupil] = useState("")
  useEffect(() => {
    let live = true
    api(`works/${wid}`).then((w) => live && setWork(w), (e) => live && setError(e.message))
    return () => { live = false }
  }, [wid])
  const pupils = (work?.students || []).filter((s) => s.submittedAt && (work.demo || !s.demo))
  const shown = pupil ? pupils.filter((s) => s.id === pupil) : pupils
  const cards = questions
    .map(({ q, index }) => {
      const full = work?.questions[index] || q
      return { q, index, wrong: shown.map((s) => ({ s, m: mistake(full, s, index) })).filter((x) => x.m) }
    })
    .filter((card) => !pupil || card.wrong.length)
  return (
    <aside className="audio-mistakes" aria-label="Ошибки учеников">
      <h3>Ошибки учеников</h3>
      {error ? <p role="alert">{error}</p>
        : !work ? <p className="muted">Загружаю…</p>
        : !pupils.length ? <p className="muted">Ошибки появятся, когда кто-нибудь сдаст работу.</p>
        : <>
          <select aria-label="Чьи ошибки показать" value={pupil} onChange={(e) => setPupil(e.target.value)}>
            <option value="">Все ученики · сдали: {pupils.length}</option>
            {pupils.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {!cards.length && <p className="muted">В этой записи ошибок нет.</p>}
          {cards.map(({ q, index, wrong }) => (
            <article key={index} className={chosen === index ? "is-chosen" : ""}>
              <h4>{index + 1}. {q.prompt}</h4>
              {q.options?.length > 0 && ["choice", "multi"].includes(q.type) && <p className="muted">{q.options.join(" · ")}</p>}
              <p className="mistakes-key">✅ Правильно: {solution(q) || "проверяется вручную"}</p>
              {wrong.length ? (
                <ul>
                  {wrong.map(({ s, m }) => (
                    <li key={s.id}>
                      <b>{s.name}:</b>{" "}
                      <span className={m.kind === "partial" ? "mistakes-partial" : "mistakes-wrong"}>
                        {m.kind === "partial" ? "◐ частично: " : "❌ "}{m.text}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">Ошибок нет.</p>}
              <button type="button" className="text-btn" onClick={() => show(index, q)}>
                {q.evidence?.phrase ? "Показать в тексте" : "Указать фразу ответа"}
              </button>
            </article>
          ))}
        </>}
    </aside>
  )
}
