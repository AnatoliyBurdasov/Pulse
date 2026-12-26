import React, { useState } from "react"
import { ChevronDown, FileDown, Search } from "lucide-react"
import { go, Avatar, Empty, Select, total, score, pending, online, shortDate, studentsN } from "./ui"
import { complete } from "./formats"
import { groupStudents } from "./pupil-groups"

const helpers = { total, score, pending, online, complete }
const when = ({ s }) => s.submittedAt || s.startedAt || ""
const answered = ({ s, w }) => s.answers.filter((a, i) => complete(w.questions[i], a)).length

const views = [
  ["all", "Все", () => true],
  ["review", "Проверить", (p) => p.review],
  ["help", "Нужна помощь", (p) => p.help || p.blank],
  ["unfinished", "Не сдали", (p) => p.unfinished],
]

function Badges({ p }) {
  return (
    <span className="pupil-badges">
      {p.online && <span className="pupil-badge ok">выполняет сейчас</span>}
      {p.blank && <span className="pupil-badge bad">сдано без ответов</span>}
      {p.help && <span className="pupil-badge bad">нужна помощь</span>}
      {p.review && <span className="pupil-badge warn">на проверке</span>}
      {p.unfinished && !p.online && <span className="pupil-badge">не сдано</span>}
      {p.trend === "up" && <span className="pupil-badge ok">растёт</span>}
      {p.trend === "down" && <span className="pupil-badge warn">снижается</span>}
    </span>
  )
}

function Attempt({ a, profile }) {
  const { w, s } = a
  const path = "/work/" + encodeURIComponent(w.id)
  const result = pending(s) ? "на проверке" : s.submittedAt ? "баллы " + score(s) + " из " + total(w) : online(s) ? "выполняет" : "не сдано"
  return (
    <li>
      <div>
        <strong>{w.title}</strong>
        <small>{[w.group, when(a) && shortDate(when(a)), "ответы " + answered(a) + " из " + w.questions.length, result].filter(Boolean).join(" · ")}</small>
      </div>
      <div className="pupil-actions">
        <button className="text-btn" onClick={() => go(path + "?student=" + encodeURIComponent(s.id))}>Открыть ответы</button>
        <button className="text-btn" onClick={() => go(path + "?talk=" + encodeURIComponent(s.id))}>Написать</button>
        {profile && s.submittedAt && <a className="text-btn" href={"/adaptive.html?profile=" + encodeURIComponent(profile)}>Работа над ошибками</a>}
      </div>
    </li>
  )
}

export function Students({ works, download }) {
  const [query, setQuery] = useState(""),
    [group, setGroup] = useState(""),
    [view, setView] = useState("all"),
    [open, setOpen] = useState("")
  const published = works.filter((w) => w.status !== "draft")
  const groups = [...new Set(published.map((w) => w.group).filter(Boolean))].sort()
  const text = query.trim().toLowerCase()
  // Search and class narrow the attempts; a person's marks then describe what is shown.
  const scoped = groupStudents(published.filter((w) => !group || w.group === group), helpers)
    .filter((p) => !text || p.name.toLowerCase().includes(text) || p.attempts.some(({ w }) => w.title.toLowerCase().includes(text)))
  const people = scoped.filter(views.find(([id]) => id === view)[2])
  const rows = people.flatMap((p) =>
    p.attempts.map((a) => [
      a.s.name,
      a.w.group || "—",
      a.w.title,
      a.s.submittedAt ? "Сдал" : online(a.s) ? "В сети" : "Вышел",
      answered(a) + " / " + a.w.questions.length,
      pending(a.s) ? "На проверке" : a.s.submittedAt ? score(a.s) + " / " + total(a.w) : "—",
    ]),
  )
  return (
    <>
      <div className="row spread titlebar">
        <h1>Ученики</h1>
        <div className="row directory-actions">
          <a className="btn secondary" href="/knowledge.html">Постоянные профили</a>
          <button
            className="btn secondary"
            disabled={!rows.length}
            onClick={() => download([["Ученик", "Класс", "Работа", "Статус", "Ответы", "Баллы"], ...rows], "Ученики")}
          >
            <FileDown size={18} />
            Скачать CSV
          </button>
        </div>
      </div>
      <div className="row toolbar dir">
        <label className="search">
          <Search size={18} />
          <input type="search" aria-label="Ученик или работа" placeholder="Ученик или работа" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <Select aria-label="Класс" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">Все классы</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </Select>
      </div>
      <div className="pupil-views" role="group" aria-label="Кого показать">
        {views.map(([id, label, match]) => (
          <button key={id} aria-pressed={view === id} className={view === id ? "on" : ""} onClick={() => setView(id)}>
            {label} <span>{scoped.filter(match).length}</span>
          </button>
        ))}
      </div>
      {people.length ? (
        <ul className="pupil-list" aria-label={studentsN(people.length)}>
          {people.map((p) => (
            <li key={p.key} className="surface">
              <button className="pupil-row" aria-expanded={open === p.key} onClick={() => setOpen(open === p.key ? "" : p.key)}>
                <Avatar name={p.name} />
                <span className="pupil-name">
                  <strong>{p.name}{p.demo && <small> · пример</small>}</strong>
                  <small>Работ: {p.attempts.length}{p.last && " · последняя " + shortDate(p.last)}</small>
                </span>
                <Badges p={p} />
                <span className="pupil-average" title="Средний результат проверенных работ">{p.average == null ? "—" : p.average + "%"}</span>
                <ChevronDown size={18} className="pupil-chevron" aria-hidden="true" />
              </button>
              {open === p.key && (
                <ul className="pupil-attempts">
                  {p.attempts.map((a) => <Attempt key={a.w.id + a.s.id} a={a} profile={p.profile} />)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <Empty title="Нет данных">
          {query || group || view !== "all" ? "Измените условия поиска." : "Здесь появятся данные опубликованных работ."}
        </Empty>
      )}
      <p className="hint">Процент — среднее по полностью проверенным работам. «Нужна помощь» — ниже 60% или работа сдана без ответов.</p>
    </>
  )
}
