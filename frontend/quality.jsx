import React from "react"
import { BookOpenCheck, Layers3, Clock3, CheckCircle2, CircleAlert } from "lucide-react"
import { questionsN } from "./ui"
const fields = {
  subtopics: "Подтемы",
  rules: "Правила",
  exceptions: "Исключения",
  patterns: "Конструкции",
  vocabulary: "Лексика",
}
function duration(n) {
  if (n < 60) return n.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + " с"
  return Math.floor(n / 60) + " мин " + Math.floor(n % 60) + " с"
}

export function TopicMap({ job, count, priorities, choose, locked }) {
  const topics = job.topics || []
  const ordered = priorities
    .map((id) => topics.find((t) => t.id === id))
    .concat(topics.filter((t) => !priorities.includes(t.id)))
  const size = Math.max(0, Math.min(60, Math.trunc(count || 0)))
  const skipped = ordered.slice(size)
  return (
    <section className="surface pad stack topic-map">
      <div className="row spread">
        <h3 className="row">
          <Layers3 size={20} />
          Карта материала
        </h3>
        <small>{duration(job.analysisSeconds)}</small>
      </div>
      <div>
        <b>{job.title}</b>
        <p className="hint">
          Разобрано фрагментов {job.analyzed} из {job.fragments} · Тем в плане{" "}
          {Math.min(topics.length, size)} из {topics.length}
        </p>
      </div>
      {skipped.length > 0 && (
        <div className="notice warn">
          На все темы не хватает вопросов. Увеличьте количество или отметьте приоритетные темы. Вне плана —{" "}
          {skipped.map((t) => t.name).join(", ")}.
        </div>
      )}
      <p className="hint">
        Галочкой отметьте приоритетные темы. Оставшиеся места распределятся по порядку документа. Нажмите на
        название, чтобы сверить правила и примеры.
      </p>
      <div className="map-list">
        {topics.map((t) => {
          const checked = priorities.includes(t.id),
            i = ordered.indexOf(t)
          const n = Math.floor(size / topics.length) + (i < size % topics.length ? 1 : 0)
          return (
            <div className={"topic-row " + (n ? "" : "omitted")} key={t.id}>
              <input
                type="checkbox"
                aria-label={"Приоритет — " + t.name}
                disabled={locked || (!checked && priorities.length >= size)}
                checked={checked}
                onChange={() =>
                  choose(checked ? priorities.filter((p) => p !== t.id) : [...priorities, t.id])
                }
              />
              <details>
                <summary>
                  <span>
                    {t.name}
                    <small>Стр. {t.pages.join(", ")}</small>
                  </span>
                  <b>{n ? questionsN(n) : "Вне плана"}</b>
                </summary>
                <dl>
                  {Object.entries(fields).map(([k, v]) =>
                    t[k]?.length ? (
                      <div key={k}>
                        <dt>{v}</dt>
                        <dd>{t[k].join(" · ")}</dd>
                      </div>
                    ) : null,
                  )}
                </dl>
                {t.examples?.map((x, j) => (
                  <blockquote key={j}>
                    «{x.quote}» <small>Стр. {x.page}</small>
                  </blockquote>
                ))}
              </details>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function QualityReport({ job, open }) {
  const r = job.report
  if (!r) return null
  return (
    <section className="surface pad stack quality-report">
      <div className="row spread">
        <h3 className="row">
          <BookOpenCheck size={20} />
          Отчёт о проверке
        </h3>
        <small>{job.model}</small>
      </div>
      <b>{job.title}</b>
      <div className="metrics">
        {[
          [r.created, "Создано"],
          [r.passed, "Прошли проверку"],
          [r.corrected, "Из них исправлено"],
          [r.manual, "Проверить вручную"],
        ].map(([n, label]) => (
          <div key={label}>
            <b>{n}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <div className="timing">
        <Clock3 size={16} />
        {[
          ["analysis", "Анализ"],
          ["generation", "Создание"],
          ["verification", "Проверка"],
        ].map(([k, name]) => (
          <span key={k}>
            {name} <b>{duration(r.timings[k])}</b>
          </span>
        ))}
      </div>
      <div className="scope">
        <b>Охвачены</b>
        <p>{r.covered.join(" · ") || "Пока нет"}</p>
      </div>
      <div className="scope">
        <b>Без проверенных вопросов</b>
        <p>{r.missing.join(" · ") || "Все темы охвачены"}</p>
      </div>
      {r.failures.length > 0 && (
        <div className="notice warn">
          Отклонено после повторных попыток — {r.failures.length}. Эти задания в тест не вошли.
          {r.failures.map((e) => (
            <p key={e.number}>
              № {e.number} · {e.topic} — {e.reason}
            </p>
          ))}
        </div>
      )}
      {job.questions.map(
        (q, i) =>
          q.review?.state === "manual" && (
            <div className="notice warn" key={i}>
              № {i + 1} · {q.topic}
              <p>{q.review.notes.join(" ")}</p>
            </div>
          ),
      )}
      <p className="hint">
        Для заданий ИИ ключ сверяется с отдельным решением модели; готовые шаблоны проверяются программно. Проверьте формулировки и объяснения перед
        публикацией. Отчёт отражает состояние до ваших правок.
      </p>
      {!!r.created && (
        <button className="btn primary" onClick={open}>
          Открыть вопросы
        </button>
      )}
    </section>
  )
}

export function Review({ q, locked, patch }) {
  const r = q.review
  if (!r) return null
  const manual = r.state === "manual",
    Icon = manual ? CircleAlert : CheckCircle2
  return (
    <div className={"review-status " + (manual ? "alert" : "")}>
      <b className="row">
        <Icon size={17} />
        {
          {
            passed: "Автопроверка пройдена",
            corrected: "Исправлено и проверено",
            manual: "Нужна ручная проверка",
            reviewed: "Проверено преподавателем",
          }[r.state]
        }
      </b>
      {r.focus && <p>Цель · {r.focus}</p>}
      {r.notes?.length > 0 && r.state !== "reviewed" && (
        <ul>
          {r.notes.map((v, i) => (
            <li key={i}>{v}</li>
          ))}
        </ul>
      )}
      {!locked && (manual || r.state === "reviewed") && (
        <label className="row">
          <input
            type="checkbox"
            checked={!manual}
            onChange={() => patch({ review: { ...r, state: manual ? "reviewed" : "manual" } })}
          />
          Я проверил формулировку, ключ и объяснение
        </label>
      )}
    </div>
  )
}
