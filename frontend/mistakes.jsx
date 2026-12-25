// Every pupil's mistakes beside the original test, in the teacher's own question order.
import React, { useState } from "react"
import { readable, solution, complete } from "./formats"
import { spent } from "./spent"

export function mistake(q, s, i) {
  const grade = s.grades[i]
  if (!complete(q, s.answers[i])) return { kind: "blank", text: readable(q, s.answers[i]) || "Нет ответа" }
  if (grade == null || grade === q.points) return null
  return { kind: grade ? "partial" : "wrong", text: readable(q, s.answers[i]) }
}

function Question({ q, i, children }) {
  return (
    <>
      {q.instruction && <small className="muted">{q.instruction}</small>}
      <h3>{i + 1}. {q.prompt}</h3>
      {q.options?.length > 0 && ["choice", "multi"].includes(q.type) && (
        <p className="muted mistakes-options">{q.options.join(" · ")}</p>
      )}
      <p className="mistakes-key">✅ Правильно: {solution(q) || "проверяется вручную"}</p>
      {q.evidence?.phrase && (
        <p className="muted">Запись {q.evidence.audioScriptNumber}: «{q.evidence.phrase}»</p>
      )}
      {children}
    </>
  )
}

export function Mistakes({ w }) {
  const [by, setBy] = useState("questions")
  const pupils = w.students.filter((s) => s.submittedAt && (w.demo || !s.demo))
  if (!pupils.length) return <p className="surface pad muted">Ошибки появятся, когда кто-нибудь сдаст работу.</p>
  const found = (s) => w.questions.map((q, i) => ({ q, i, m: mistake(q, s, i) })).filter((x) => x.m)
  const answer = (m) => (
    <span className={m.kind === "partial" ? "mistakes-partial" : "mistakes-wrong"}>
      {m.kind === "partial" ? "◐ частично: " : "❌ "}
      {m.text}
    </span>
  )
  return (
    <div className="stack mistakes">
      <div className="row" role="group" aria-label="Как показать ошибки">
        {[["questions", "По вопросам"], ["pupils", "По ученикам"]].map(([key, title]) => (
          <button type="button" key={key} aria-pressed={by === key}
            className={"btn small " + (by === key ? "primary" : "secondary")} onClick={() => setBy(key)}>
            {title}
          </button>
        ))}
        <span className="muted">Сдали: {pupils.length}</span>
      </div>
      {by === "questions"
        ? w.questions.map((q, i) => {
            const wrong = pupils.map((s) => ({ s, m: mistake(q, s, i) })).filter((x) => x.m)
            return (
              <section className="surface pad stack" key={i}>
                <Question q={q} i={i}>
                  {wrong.length ? (
                    <ul>
                      {wrong.map(({ s, m }) => (
                        <li key={s.id}><b>{s.name}:</b> {answer(m)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">Ошибок нет.</p>
                  )}
                </Question>
              </section>
            )
          })
        : pupils.map((s) => (
            <details className="surface pad" key={s.id}>
              <summary>
                <b>{s.name}</b> · ошибок: {found(s).length} · время: {spent(s) || "—"}
              </summary>
              <div className="stack">
                {found(s).map(({ q, i, m }) => (
                  <div className="mistakes-item" key={i}>
                    <Question q={q} i={i}><p>{answer(m)}</p></Question>
                  </div>
                ))}
              </div>
            </details>
          ))}
    </div>
  )
}
