import { Students } from "./students"
import {activeWorks,hasAudio,ofType,visibleTabs,restoreFilters,rememberFilters,groupWorks} from "./work-list"
import { dateLabel, participationRange } from "./participation"
import { complete } from "./formats"
import React, { useState, useEffect } from "react"
import {
  Upload,
  FileUp,
  Plus,
  LayoutGrid,
  List,
  Search,
  Ellipsis,
  SlidersHorizontal,
  ChevronDown,
  Pencil,
  Copy,
  Trash2,
  Link,
  ChartColumn,
  Archive,
  Play,
  Check,
  BookOpenText,
  Users,
  Clock3,
  CalendarDays,
  ChevronRight,
  FileDown,
  Download,
  Activity,
  Eye,
  ClipboardList,
  Headphones,
} from "lucide-react"
import {
  api,
  Modal,
  go,
  questionsN,
  studentsN,
  shortDate,
  Status,
  Avatar,
  Popup,
  Loading,
  ErrorLine,
  Empty,
  Select,
  submitted,
  score,
  total,
  pending,
  online,
  statuses,
  useRequest,
  notify,
} from "./ui"

export function Subject({ color }) {
  const p = {
    green: (
      <>
        <path d="M6 4c0 16 20 8 20 24M26 4C26 20 6 12 6 28" />
        <path d="M7 7h11m-8 5h6m6 8h-6m9 5H14" />
      </>
    ),
    purple: (
      <>
        <path d="M3 17h4l4 9 6-20h12M19 15l8 9m0-9-8 9" />
      </>
    ),
    blue: (
      <>
        <circle cx="16" cy="16" r="10" />
        <path d="M6 15c-3 3-5 6-4 8 2 3 11 0 17-3S32 11 30 9c-1.2-1.4-4-1-7.5.3M25 2v4m-2-2h4" />
      </>
    ),
    orange: (
      <>
        <circle cx="16" cy="16" r="12" />
        <path d="m22 10-3.6 8.4L10 22l3.6-8.4z" />
        <circle cx="16" cy="16" r=".8" />
      </>
    ),
    pink: (
      <>
        <path d="M3 6q7-2 13 2 6-4 13-2v19q-7-2-13 2-6-4-13-2ZM16 8v19M7 11q2-.5 5 1M7 16q2-.5 5 1" />
      </>
    ),
    teal: (
      <>
        <ellipse cx="16" cy="16" rx="14.7" ry="6.4" transform="rotate(45 16 16)" />
        <ellipse cx="16" cy="16" rx="14.7" ry="6.4" transform="rotate(-45 16 16)" />
        <circle r="1.5" cx="16" cy="16" fill="currentColor" />
      </>
    ),
  }
  return (
    <span className={"subject " + color}>
      <svg
        viewBox="0 0 32 32"
        stroke="currentColor"
        strokeWidth="2.25"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {p[color]}
      </svg>
    </span>
  )
}

import { guessKind, kindOf } from "./kinds"
export const workKinds = [
  ["test", "Тесты"],
  ["homework", "Домашние задания"],
  ["class", "Работа на уроке"],
  ["training", "Тренировки"],
]
export const kindNames = { test: "Тест", homework: "Домашнее задание", class: "Работа на уроке", training: "Тренировка" }
export function WorkMenu({ w, act }) {
  if (w.trashedAt) return <button className="btn secondary" onClick={() => go("/trash")}>Работа в корзине</button>
  return (
    <Popup
      cls="work-more"
      button={
        <button className="icon-btn" aria-label={"Действия с работой «" + w.title + "»"}>
          <Ellipsis size={21} />
        </button>
      }
    >
      {w.status === "active" && (
        <button onClick={() => act("share", w)}>
          <Link />
          Пригласить
        </button>
      )}
      {w.status !== "draft" && (
        <button onClick={() => go("/work/" + w.id)}>
          <Activity />
          Мониторинг
        </button>
      )}
      <button onClick={() => go("/edit/" + w.id)}>
        <Pencil />
        Редактировать
      </button>
      {!!w.questions.length && (
        <button onClick={() => act("preview", w)}>
          <Eye />
          Как видит ученик
        </button>
      )}
      <button onClick={() => act("copy", w)}>
        <Copy />
        Создать копию
      </button>
      {w.status === "active" ? (
        <button onClick={() => act("close", w)}>
          <Archive />
          Завершить работу
        </button>
      ) : (
        !!w.questions.length && (
          <button onClick={() => act("open", w)}>
            <Play />
            {w.status === "draft" ? "Опубликовать" : "Открыть снова"}
          </button>
        )
      )}
      <button className="red" onClick={() => act("delete", w)}>
        <Trash2 />
        В корзину
      </button>
    </Popup>
  )
}
function Card({ w, act }) {
  const [participantsOpen, setParticipantsOpen] = useState(false)
  const people = w.participation?.participants || w.students.map(s => ({ ...s, submitted: !!s.submittedAt }))
  const dates = w.participation?.dates || w.students.map(s => s.startedAt)
  const n = people.length,
    draft = w.status === "draft",
    path = (draft ? "/edit/" : "/work/") + w.id
  return (
    <article className="work-card surface">
      <div className="row card-top">
        <Subject color={w.color} />
        <Status work={w} />
        <WorkMenu {...{ w, act }} />
      </div>
      <div className="card-body">
        <h3>
          <a
            className="work-link"
            href={path}
            onClick={(e) => {
              if (!e.metaKey && !e.ctrlKey) {
                e.preventDefault()
                go(path)
              }
            }}
          >
            {w.title}
          </a>
        </h3>
        <div className="meta">
          {[w.subject, w.group, questionsN(w.questions.length)].filter(Boolean).map((m, i) => (
            <span key={i}>{m}</span>
          ))}
          {hasAudio(w) && <span className="work-audio" title="Есть аудиозапись" aria-label="Есть аудиозапись"><Headphones size={15} aria-hidden="true" /></span>}
        </div>
        <select
          className="work-kind"
          aria-label={"Тип работы «" + w.title + "»"}
          value={w.kind || ""}
          onChange={(e) => act("kind", w, e.target.value)}
        >
          <option value="">{guessKind(w) ? "Авто: " + kindNames[guessKind(w)] : "Без типа"}</option>
          {Object.entries(kindNames).map(([v, name]) => (
            <option key={v} value={v}>{name}</option>
          ))}
        </select>
      </div>
      <div className={"card-participation" + (n ? "" : " is-empty")}>
        {n ? <>
          <div className="card-held-date" aria-label="Дата проведения">
            <CalendarDays size={15} aria-hidden="true" /><span>{participationRange(dates)}</span>
          </div>
          <button className="card-people" aria-label={"Участники работы «" + w.title + "»"} aria-haspopup="dialog" onClick={() => setParticipantsOpen(true)}>
            <span className="card-people-names">{people.slice(0, 3).map(s => <span className="card-person-chip" key={s.id} title={s.name}>{s.name}</span>)}</span>
            {n > 3 && <span className="card-people-more">+ ещё {n - 3}</span>}
          </button>
        </> : <span className="card-no-attempts"><CalendarDays size={16} aria-hidden="true" />Ещё не проходили</span>}
      </div>
      {participantsOpen && <Modal title={"Участники: " + w.title} close={() => setParticipantsOpen(false)} cls="card-participants-dialog">
        <p className="card-participants-hint">{studentsN(n)} · дата и статус последней попытки</p>
        <ul className="card-participants-list">{people.map(s => <li key={s.id}>
          <Avatar name={s.name} />
          <div className="card-participant-detail"><strong>{s.name}</strong><span>{dateLabel(s.startedAt)}</span></div>
          <span className={"card-attempt-status " + (s.submitted ? "is-submitted" : "is-progress")}>{s.submitted ? "Сдал" : "Ещё выполняет"}</span>
        </li>)}</ul>
        <button className="btn secondary" onClick={() => setParticipantsOpen(false)}>Закрыть</button>
      </Modal>}
      <div className="row spread card-bottom">
        {n ? (
          <button className="card-participants-count" aria-label={"Открыть список участников работы «" + w.title + "»"} aria-haspopup="dialog" onClick={() => setParticipantsOpen(true)}>
            <Users size={16} aria-hidden="true" />
            <span>{studentsN(n)}</span>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        ) : draft ? (
          <span className="row muted"><Clock3 size={16} />Изменено {shortDate(w.updatedAt)}</span>
        ) : (
          <span className="row muted"><Users size={16} />{studentsN(n)}</span>
        )}
        {draft ? (
          <button className="card-action" onClick={() => go(path)}>
            <Pencil size={15} />
            Изменить
          </button>
        ) : w.status === "active" ? (
          <button className="card-action" onClick={() => act("share", w)}>
            <Link size={16} />
            Ссылка
          </button>
        ) : (
          <button className="card-action" onClick={() => go(path)}>
            <ChartColumn size={16} />
            Итоги
          </button>
        )}
      </div>
    </article>
  )
}
function SearchBox({ query, set, placeholder = "Поиск работ" }) {
  return (
    <label className="search">
      <Search size={18} />
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  )
}
const allStatuses = {
  all: "Все",
  ...statuses,
  active: "Активные",
  draft: "Черновики",
  closed: "Завершённые",
}
export function Home({ works: allWorks, act, session }) {
  const works = activeWorks(allWorks)
  const [selection, setSelection] = useState(() => restoreFilters(works))
  const {kind,status:tab} = selection
  const setKind = kind => setSelection(value => ({...value,kind}))
  const setTab = status => setSelection(value => ({...value,status}))
  // A saved category may disappear after its last work moves to the trash.
  const kindAvailable = kind === "all" || ofType(works,kind).length > 0
  useEffect(() => {if(!kindAvailable)setKind("all")},[kindAvailable])
  useEffect(() => {rememberFilters(selection)},[kind,tab])
  const
    [group, setGroup] = useState(""),
    [subject, setSubject] = useState(""),
    [query, setQuery] = useState(""),
    [layout, setLayout] = useState(() => {
      try{const saved = localStorage.getItem("layout")
        if (saved === "grid" || saved === "list") return saved
        // Narrow screens drop the status and buttons from list rows, so tiles stay the default there.
        return matchMedia("(max-width:740px)").matches ? "grid" : "list"
      }catch{return "list"}
    })
  const groups = [...new Set(works.map((w) => w.group).filter(Boolean))].sort(),
    subjects = [...new Set(works.map((w) => w.subject).filter(Boolean))].sort()
  const base = works.filter(
    (w) =>
      (!group || w.group === group) &&
      (!subject || w.subject === subject) &&
      [w.title, w.subject, w.group].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  )
  const inKind = ofType(base, kind)
  const items = (k) => (k === "all" ? inKind : inKind.filter((w) => w.status === k))
  const filtered = items(tab)
  function reset() {
    setTab("all")
    setKind("all")
    setQuery("")
    setGroup("")
    setSubject("")
  }
  return (
    <>
      <div className="row spread home-heading">
        <h1>Мои тесты</h1>
        <div className="row toolbar">
          <SearchBox {...{ query, set: setQuery }} />
          <Popup
            cls="filters"
            button={
              <button
                className={"btn secondary " + (group || subject ? "highlight" : "")}
                title="Фильтры"
                aria-label="Фильтры"
              >
                <SlidersHorizontal size={16} />
                <span>Фильтры</span>
                {!!(group || subject) && <i />}
              </button>
            }
          >
            <strong>Класс</strong>
            {["", ...groups].map((g) => (
              <button key={g} onClick={() => setGroup(g)}>
                {g || "Все классы"}
                {group === g && <Check />}
              </button>
            ))}
            <strong>Предмет</strong>
            {["", ...subjects].map((g) => (
              <button key={g} onClick={() => setSubject(g)}>
                {g || "Все предметы"}
                {subject === g && <Check />}
              </button>
            ))}
          </Popup>
          <div className="layout-switch">
            {[
              ["grid", LayoutGrid, "Плитка"],
              ["list", List, "Список"],
            ].map(([v, Icon, label]) => (
              <button
                key={v}
                aria-label={label}
                title={label}
                aria-pressed={layout === v}
                onClick={() => {
                  try{localStorage.setItem("layout", v)}catch{}
                  setLayout(v)
                }}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>
          <Popup
            cls="new-test"
            button={
              <button className="btn primary">
                <Plus size={18} />
                Новый тест
              </button>
            }
          >
            <a href="/import.html">
              <FileUp />
              Импорт теста
            </a>
            <button onClick={() => act("generate")}>
              <Upload />
              Загрузить PDF
            </button>
            <button onClick={() => go("/new")}>
              <Pencil />
              Создать вручную
            </button>
          </Popup>
        </div>
      </div>
      <div className="tabs kind-tabs home-kind-tabs" role="group" aria-label="Тип работы">
        {visibleTabs(base,kind).map(([k, name]) => (
          <button className={k === kind ? "on" : ""} aria-pressed={k === kind} key={k} onClick={() => setKind(k)}>
            {name} <span>{ofType(base, k).length}</span>
          </button>
        ))}
      </div>
      <div className="work-status-filters" role="group" aria-label="Статус работы">
        {Object.entries(allStatuses).filter(([k]) => k === "all" || k === tab || items(k).length).map(([k, name]) => (
          <button type="button" className={k === tab ? "on" : ""} aria-pressed={k === tab} key={k} onClick={() => setTab(k)}>
            {name} <span>{items(k).length}</span>
          </button>
        ))}
      </div>
      {filtered.length ? (
        <div className="work-groups">
          {groupWorks(filtered).map(group => <section className="work-group" data-group={group.id} key={group.id} aria-labelledby={"work-group-"+group.id}>
            <h3 className="work-group-heading" id={"work-group-"+group.id}>{group.title}<span>{group.works.length}</span></h3>
            <div className={"cards " + layout}>
              {group.works.map(w => <Card key={w.id} w={w} act={act} />)}
            </div>
          </section>)}
        </div>
      ) : (
        <Empty title={works.length ? "Работы не найдены" : "Здесь будут ваши работы"}>
          {works.length ? (
            <button className="text-btn" onClick={reset}>
              Сбросить фильтры
            </button>
          ) : (
            <button className="text-btn" onClick={() => go("/new")}>
              Создать первую работу
            </button>
          )}
        </Empty>
      )}
      <footer className="foot row spread">
        <div>
          {works.some((w) => w.demo) && (
            <>
              В списке есть учебные примеры.{" "}
              <button
                className="text-btn"
                onClick={() => {
                  reset()
                  act("demos")
                }}
              >
                Убрать примеры
              </button>
            </>
          )}
        </div>
        {session.preview && (
          <a href="/codex/browser/projectless/0001-pdf/output/Pulse.zip" className="text-btn row" download>
            <Download size={16} />
            Скачать для компьютера
          </a>
        )}
      </footer>
    </>
  )
}
export function downloadCSV(rows, name = "English with Antony") {
  const csv = rows
    .map((r) =>
      r
        .map((v) => {
          let str = String(v ?? "")
          if (/^[\s]*[=+@-]/.test(str)) str = "'" + str
          return '"' + str.replace(/"/g, '""') + '"'
        })
        .join(";"),
    )
    .join("\r\n")
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }))
  a.download = name.replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 80) + ".csv"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
export function Directory({ works, report }) {
  return report ? <Reports works={works} /> : <Students works={works} download={downloadCSV} />
}
function Reports({ works }) {
  const report = true
  const [query, setQuery] = useState(""),
    [group, setGroup] = useState("")
  const groups = [...new Set(works.map((w) => w.group).filter(Boolean))].sort()
  const list = works.filter((w) => (!group || w.group === group) && w.status !== "draft")
  const matches = (v) => v.toLowerCase().includes(query.trim().toLowerCase())
  const rows = report
    ? list
        .filter((w) => matches(w.title + " " + w.subject))
        .map((w) => {
          const complete = submitted(w).filter((s) => !pending(s))
          const avg = complete.length
            ? Math.round((100 * complete.reduce((n, s) => n + score(s), 0)) / total(w) / complete.length) +
              "%"
            : "—"
          return {
            w,
            fields: [
              w.title,
              w.group || "—",
              w.students.length,
              submitted(w).length,
              submitted(w).filter(pending).length,
              avg,
            ],
          }
        })
    : list
        .flatMap((w) =>
          w.students
            .filter((s) => matches(s.name + " " + w.title))
            .map((s) => ({
              w,
              s,
              fields: [
                s.name,
                w.group || "—",
                w.title,
                s.submittedAt ? "Сдал" : online(s) ? "В сети" : "Вышел",
                doneCount(s, w) + " / " + w.questions.length,
                pending(s) ? "На проверке" : s.submittedAt ? score(s) + " / " + total(w) : "—",
              ],
            })),
        )
        .sort((a, b) => a.s.name.localeCompare(b.s.name, "ru"))
  const headers = report
    ? ["Работа", "Класс", "Участники", "Сдали", "На проверке", "Средний результат"]
    : ["Ученик", "Класс", "Работа", "Статус", "Ответы", "Баллы"]
  const title = report ? "Отчёты" : "Ученики"
  return (
    <>
      <div className="row spread titlebar">
        <h1>{title}</h1>
        <div className="row directory-actions">
        <a className="btn primary" href="/knowledge.html">Постоянные профили</a>
        <button
          className="btn secondary"
          disabled={!rows.length}
          onClick={() => downloadCSV([headers, ...rows.map((r) => r.fields)], title)}
        >
          <FileDown size={18} />
          Скачать CSV
        </button>
        </div>
      </div>
      <div className="row toolbar dir">
        <SearchBox
          query={query}
          set={setQuery}
          placeholder={report ? "Поиск работ" : "Ученик или работа"}
        />
        <Select aria-label="Класс" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">Все классы</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </Select>
      </div>
      {rows.length ? (
        <div className="surface table-wrap">
          <table>
            <thead>
              <tr>
                {headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, w, fields }) => {
                const path = "/work/" + w.id + (s ? "?student=" + s.id : "")
                return (
                  <tr key={w.id + (s?.id || "")} onClick={() => go(path)}>
                    {fields.map((v, i) => (
                      <td key={i}>
                        {i === 0 ? (
                          <button className="student-link">
                            {report ? <Subject color={w.color} /> : <Avatar name={s.name} />}
                            {v}
                            {(s ? s.demo : w.demo) && <small>Пример</small>}
                          </button>
                        ) : (
                          v
                        )}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="Нет данных">
          {query || group ? "Измените условия поиска." : "Здесь появятся данные опубликованных работ."}
        </Empty>
      )}
      <p className="hint">
        {report
          ? "Средний результат учитывает только полностью проверенные работы."
          : "Ученик регистрируется отдельно в каждой работе. Нажмите на имя, чтобы посмотреть ответы."}
      </p>
    </>
  )
}
function doneCount(s, w) {
  return s.answers.filter((a, i) => complete(w.questions[i], a)).length
}
