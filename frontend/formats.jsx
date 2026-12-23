import React from "react"
import { Check, Plus, X } from "lucide-react"

export const extraTypes = {
  multi: "Multiple Select",
  tf: "True / False",
  blank: "Fill in the Blanks",
  match: "Сопоставление",
  ...globalThis.PulseAdvanced.kinds,
}
export function decode(value) {
  try {
    let v = JSON.parse(value)
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}
export function complete(q, value) {
  if (["order","gaps","correction"].includes(q?.type)) return globalThis.PulseAdvanced.complete(q,value)
  if (!value?.trim()) return false
  if (q?.type === "match") {
    const a = decode(value)
    return a.length === q.left.length && a.every((i) => i != null)
  }
  return true
}
export function readable(q, value) {
  if (["order","gaps","correction"].includes(q.type)) return globalThis.PulseAdvanced.readable(q,value)
  if (!value) return ""
  if (!["multi", "match"].includes(q.type)) return value
  let a = decode(value)
  return q.type === "match"
    ? q.left.map((s, i) => s + " → " + (q.options[a[i]] ?? "…")).join("\n")
    : a.map((i) => q.options[i]).join(", ")
}
export const solution = (q) =>
  ["order","gaps","correction"].includes(q.type) ? globalThis.PulseAdvanced.solution(q) : q.key
    ? readable(q, JSON.stringify(q.key))
    : [q.answer, ...(q.alternatives || [])].filter(Boolean).join(" / ")

export function ComplexAnswer({ q, value, onChange, disabled }) {
  if (["order","gaps","correction"].includes(q.type)) return globalThis.PulseAdvanced.answer(React,{q,value,onChange,disabled})
  const a = decode(value)
  if (q.type === "multi")
    return (
      <div className="answers">
        {q.options.map((o, i) => {
          const selected = a.includes(i)
          return (
            <button
              type="button"
              disabled={disabled}
              key={i}
              aria-pressed={selected}
              className={"option " + (selected ? "selected" : "")}
              onClick={() => {
                let next = selected ? a.filter((j) => i !== j) : [...a, i].sort()
                onChange(next.length ? JSON.stringify(next) : "")
              }}
            >
              <b>{selected ? <Check size={17} /> : String.fromCharCode(65 + i)}</b>
              <span>{o}</span>
            </button>
          )
        })}
      </div>
    )
  return (
    <div className="pairs stack">
      {q.left.map((l, i) => (
        <label key={i}>
          <b>{l}</b>
          <select
            disabled={disabled}
            value={a[i] ?? ""}
            onChange={(e) => {
              const val = e.target.value === "" ? null : Number(e.target.value)
              const next = q.left.map((_, j) => (i === j ? val : val === a[j] ? null : (a[j] ?? null)))
              onChange(next.every((v) => v == null) ? "" : JSON.stringify(next))
            }}
          >
            <option value="">—</option>
            {q.options.map((o, j) => (
              <option key={j} value={j}>
                {o}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}
export function FormatEditor({ q, patch, locked }) {
  if (["order","gaps","correction"].includes(q.type)) return globalThis.PulseAdvanced.editor(React,{q,patch,locked})
  const set = (field, i, v) => patch({ [field]: q[field].map((a, j) => (i === j ? v : a)) })
  if (q.type === "blank")
    return (
      <div className="stack">
        <label className="field">
          <span>Правильный ответ · один пропуск ___</span>
          <input
            required
            disabled={locked}
            maxLength={500}
            value={q.answer}
            onChange={(e) => patch({ answer: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Допустимые варианты · каждый с новой строки</span>
          <textarea
            disabled={locked}
            rows={2}
            value={q.alternatives.join("\n")}
            onChange={(e) => patch({ alternatives: e.target.value.split("\n") })}
          />
        </label>
      </div>
    )
  const match = q.type === "match",
    multi = q.type === "multi",
    size = q.options.length
  if (match)
    return (
      <div className="choices stack">
        <p className="hint">Верные пары по строкам. Проверьте расположение правых вариантов перед публикацией.</p>
        {globalThis.PulseAdvanced.matchSettings(React,{q,patch,locked})}
        {q.left.map((s, i) => (
          <div className="row" key={i}>
            <input
              disabled={locked}
              aria-label={"Слева " + (i + 1)}
              value={s}
              maxLength={500}
              onChange={(e) => set("left", i, e.target.value)}
            />
            →
            <input
              disabled={locked}
              aria-label={"Справа " + (i + 1)}
              maxLength={500}
              value={q.options[q.key[i]]}
              onChange={(e) => set("options", q.key[i], e.target.value)}
            />
            {!locked && (
              <button
                className="icon-btn"
                disabled={size <= 2}
                aria-label="Удалить пару"
                onClick={() => {
                  let k = q.key[i]
                  patch({
                    left: q.left.filter((_, j) => i !== j),
                    key: q.key.filter((x) => x !== k).map((x) => (x > k ? x - 1 : x)),
                    options: q.options.filter((_, j) => k !== j),
                  })
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
        ))}
        {!locked && size < 8 && (
          <button
            className="row text-btn"
            onClick={() =>
              patch({
                left: [...q.left, ""],
                options: ["", ...q.options],
                key: [...q.key.map((x) => x + 1), 0],
              })
            }
          >
            <Plus size={16} />
            Добавить пару
          </button>
        )}
      </div>
    )
  return (
    <div className="choices stack">
      <p className="hint">
        {multi ? "Отметьте все правильные ответы, минимум два." : "Выберите правильный ответ."}
      </p>
      {q.options.map((o, i) => (
        <div key={i} className="row">
          <input
            className="key-toggle"
            aria-label={"Верный вариант " + (i + 1)}
            type={multi ? "checkbox" : "radio"}
            checked={multi ? q.key.includes(i) : q.answer === o}
            disabled={locked}
            onChange={() =>
              patch(
                multi
                  ? { key: q.key.includes(i) ? q.key.filter((x) => x !== i) : [...q.key, i] }
                  : { answer: o },
              )
            }
          />
          {multi ? (
            <input
              aria-label={"Вариант " + (i + 1)}
              value={o}
              disabled={locked}
              maxLength={500}
              onChange={(e) => set("options", i, e.target.value)}
            />
          ) : (
            <span>{o}</span>
          )}
          {multi && !locked && (
            <button
              className="icon-btn"
              aria-label="Удалить вариант"
              disabled={size <= 3}
              onClick={() =>
                patch({
                  options: q.options.filter((_, j) => j !== i),
                  key: q.key.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)),
                })
              }
            >
              <X size={16} />
            </button>
          )}
        </div>
      ))}
      {multi && !locked && size < 8 && (
        <button className="row text-btn" onClick={() => patch({ options: [...q.options, ""] })}>
          <Plus size={16} />
          Добавить вариант
        </button>
      )}
    </div>
  )
}
export function metaError(q) {
  if (["order","gaps","correction"].includes(q.type)) return globalThis.PulseAdvanced.metaError(q)
  if (["tf", "multi", "match"].includes(q.type)) {
    if (q.options.some((x) => !x.trim())) return "заполните все варианты."
    if (new Set(q.options.map((x) => x.trim().toLowerCase())).size !== q.options.length)
      return "замените повторяющиеся варианты."
    if (q.type === "tf" && !q.answer) return "выберите True или False."
    if (
      q.type === "match" &&
      (q.left.some((x) => !x.trim()) ||
        new Set(q.left.map((x) => x.trim().toLowerCase())).size !== q.left.length)
    )
      return "слева нужны разные непустые элементы."
    if (q.type === "multi" && (q.key.length < 2 || q.key.length === q.options.length))
      return "выберите минимум два ответа, оставив хотя бы один неверный."
  }
  if (q.type === "blank" && (!q.answer.trim() || q.prompt.match(/_{2,}/g)?.length !== 1))
    return "укажите один пропуск ___ и правильный ответ."
  return ""
}
