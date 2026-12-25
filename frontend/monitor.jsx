import {controlLabel} from "./control-policy"
import { readable, solution, decode, complete } from "./formats"
import React, { useEffect, useState, useRef } from "react"
import {
  Activity,
  Users,
  FileDown,
  Check,
  X,
  Link,
  Send,
  ChartColumn,
  MessageSquare,
  Archive,
  Timer,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Play,
  Search,
  Eye,
} from "lucide-react"
import {
  api,
  go,
  notify,
  Loading,
  ErrorLine,
  Field,
  Select,
  Submit,
  Avatar,
  Status,
  Modal,
  useRequest,
  Back,
  Empty,
  pointsN,
  questionsN,
  studentsN,
  time,
  shortDate,
  total,
  done,
  score,
  submitted,
  pending,
  online,
  types,
  label,
} from "./ui"
import { PulseControl } from "./control"
import { Thread } from "./chat"
import { Mistakes } from "./mistakes.jsx"
import { spent } from "./spent"
import { Subject, WorkMenu, downloadCSV } from "./home"

const pointSum = (a) => Number(a.reduce((s, x) => s + Number(x || 0), 0).toFixed(2))
function result(q, s, i) {
  const g = s.grades[i]
  return !complete(q, s.answers[i])
    ? "blank"
    : g == null
      ? "pending"
      : g === q.points
        ? "correct"
        : !g
          ? "wrong"
          : "partial"
}
function state(s) {
  return s.submittedAt
    ? pending(s)
      ? "На проверке"
      : "Сдал"
    : online(s)
      ? "В сети"
      : s.demo
        ? "Не сдал"
        : "Не в сети"
}
function exportData(w) {
  downloadCSV(
    [
      [
        "Ученик",
        "Класс",
        "Статус",
        "Начало",
        "Сдано",
        "Время выполнения",
        "Режим при сдаче",
        "Баллы",
        "Максимум",
        ...w.questions.flatMap((q, i) => [i + 1 + ". " + q.prompt, "Баллы " + (i + 1)]),
        "Комментарий",
        "Пример",
      ],
      ...w.students.map((s) => [
        s.name,
        w.group,
        state(s),
        new Date(s.startedAt).toLocaleString("ru"),
        s.submittedAt ? new Date(s.submittedAt).toLocaleString("ru") : "",
        spent(s),
        s.submittedAt ? controlLabel(w.submissionControls?.[s.id]) : "",
        pointSum(s.grades),
        total(w),
        ...s.answers.flatMap((a, i) => [readable(w.questions[i], a), s.grades[i]]),
        s.feedback,
        s.demo ? "Да" : "Нет",
      ]),
    ],
    w.title,
  )
}
// With shuffling on, the pupil's number for a question differs from the teacher's.
export function pupilNumber(w, sid, i) {
  const at = w.order?.[sid]?.indexOf(i)
  return at >= 0 ? at + 1 : null
}
function Review({ s, w, close, refresh, focus }) {
  const [grades, G] = useState(s.grades),
    [feedback, F] = useState(s.feedback),
    [busy, B] = useState(false),
    [error, E] = useState(null)
  const editable = !!s.submittedAt,
    section = useRef(null)
  useEffect(() => {
    if (focus != null) section.current?.scrollIntoView({ block: "center" })
  }, [focus])
  async function send(reopen = false) {
    if (
      reopen &&
      !confirm(
        "Ученик сможет изменить ответы. При повторной сдаче потребуется заново проверить развёрнутые ответы. Продолжить?",
      )
    )
      return
    E(null)
    B(true)
    const next = grades.map((x) => (x === "" || x == null ? null : Number(x)))
    try {
      await api(
        "works/" + w.id + "/students/" + s.id,
        "PATCH",
        reopen ? { reopen: true } : { grades: next, feedback, revisionNumber: s.revisionNumber },
      )
      refresh()
      close()
      notify(reopen ? "Работа возвращена ученику" : "Оценки и комментарий сохранены")
    } catch (err) {
      B(false)
      E(err.message)
    }
  }
  return (
    <Modal cls="wide review" title={s.name} close={close}>
      <div className="row spread student-meta">
        <span>
          {state(s)} · Ответы {done(s, w)} из {w.questions.length}
          {s.submittedAt && <small className="muted">Время выполнения: {spent(s) || "—"}</small>}
          {s.submittedAt && <small className="muted">Режим при сдаче: {controlLabel(w.submissionControls?.[s.id])}</small>}
        </span>
        <b>
          {pointSum(editable ? grades : s.grades)} / {pointsN(total(w))}
        </b>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        {!editable && (
          <div className="notice">
            Ответы обновляются автоматически. Выставить баллы и отправить комментарий можно после сдачи.
          </div>
        )}
        {w.questions.map((q, i) => {
          const a = readable(q, s.answers[i]),
            g = editable ? grades[i] : s.grades[i]
          return (
            <section
              key={i}
              ref={focus === i ? section : undefined}
              className={"review-q " + (focus === i ? "focused" : "")}
            >
              <div className="row spread">
                <strong>
                  Вопрос {i + 1}
                  {pupilNumber(w, s.id, i) && (
                    <small className="muted"> · у ученика № {pupilNumber(w, s.id, i)}</small>
                  )}
                </strong>
                <label className="row">
                  Баллы{" "}
                  {editable ? (
                    <input
                      type="number"
                      value={g ?? ""}
                      placeholder="—"
                      min="0"
                      max={q.points}
                      step=".01"
                      onChange={(e) => G(grades.map((v, j) => (i === j ? e.target.value : v)))}
                    />
                  ) : (
                    (g ?? "—")
                  )}{" "}
                  / {q.points}
                </label>
              </div>
              <p>{q.prompt}</p>
              <div className={"response " + result(q, s, i)}>{a.trim() ? a : "Нет ответа"}</div>
              {solution(q) && (
                <div className="hint">
                  {q.type === "open" ? "Образец" : "Ключ"} · {solution(q)}
                </div>
              )}
            </section>
          )
        })}
        {editable && (
          <>
            <Field
              label="Комментарий ученику"
              extra={
                !w.showResults
                  ? "Результаты скрыты в настройках работы. После их включения ученик увидит комментарий."
                  : ""
              }
            >
              <textarea
                rows={3}
                maxLength={4000}
                value={feedback}
                onChange={(e) => F(e.target.value)}
                placeholder="Что получилось и что стоит повторить?"
              />
            </Field>
            <ErrorLine error={error} />
            <div className="row spread review-actions">
              {w.status === "active" && (
                <button type="button" className="row text-btn" disabled={busy} onClick={() => send(true)}>
                  <RotateCcw size={15} />
                  Вернуть на доработку
                </button>
              )}
              <Submit busy={busy}>Сохранить</Submit>
            </div>
          </>
        )}
      </form>
    </Modal>
  )
}
function Breakdown({ w, i, set, close }) {
  const q = w.questions[i],
    pool = w.students.filter((s) => complete(q, s.answers[i])),
    correct = pool.filter((s) => s.grades[i] === q.points)
  return (
    <Modal title={"Вопрос " + (i + 1)} close={close}>
      <div className="stack">
        <b>{q.prompt}</b>
        <div className="hint">
          {types[q.type]} · {pointsN(q.points)}
          {q.page > 0 ? " · Стр. " + q.page : ""}
        </div>
        <div>
          Ответили {pool.length} из {w.students.length} · Верно {correct.length}
        </div>
        {!["match","order"].includes(q.type) &&
          q.options.map((o, j) => {
            const n = pool.filter((s) =>
              q.type === "multi" ? decode(s.answers[i]).includes(j) : s.answers[i] === o,
            ).length
            return (
              <div key={j}>
                <div className="row spread">
                  <span>
                    {(q.type === "multi" ? q.key.includes(j) : q.answer === o) && <Check size={17} />} {o}
                  </span>
                  <b>{n}</b>
                </div>
                <div className="progress">
                  <i
                    style={{
                      width: (pool.length ? (n / pool.length) * 100 : 0) + "%",
                      background: (q.type === "multi" ? q.key.includes(j) : q.answer === o)
                        ? "var(--green)"
                        : "var(--blue)",
                    }}
                  />
                </div>
              </div>
            )
          })}
        {q.type !== "choice" && solution(q) && <div className="notice">Образец ответа — {solution(q)}</div>}
        <div className="row spread">
          <button className="btn secondary" disabled={!i} onClick={() => set(i - 1)}>
            <ChevronLeft size={17} />
            Назад
          </button>
          <button
            className="btn secondary"
            disabled={i >= w.questions.length - 1}
            onClick={() => set(i + 1)}
          >
            Далее
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
    </Modal>
  )
}
export function pulseAnswerProfile(questions,student){
 const count={correct:0,wrong:0,partial:0,pending:0,blank:0};
 const cells=questions.map((q,i)=>{
   const status=result(q,student,i);
   count[status]++;
   return status;
 });
 return {cells,count};
}
function pulseAnswerCounts({profile}){
 const h=React.createElement, n=profile.cells.length, totals=profile.count;
 const hint="Всего заданий — "+n+"\nВерно — "+totals.correct+"\nОшибок — "+totals.wrong+
   "\nЧастично — "+totals.partial+"\nНа проверке — "+totals.pending+"\nБез полного ответа — "+totals.blank;
 const badge=(key,label)=>h("span",{className:"live-"+key},label+" ",h("b",null,totals[key]),h("span",null,"/"+n));
 return h("span",{className:"live-counts",title:hint},
   badge("correct","Верно"),badge("wrong","Ошибок"));
}

export default function Monitor({ id, act, version }) {
  const { data: w, error, loading, refresh } = useRequest(() => api("works/" + id), 2000, id + version)
  const [selected, pick] = useState(new URLSearchParams(location.search).get("student")),
    [focus, jump] = useState(null),
    [idx, setIdx] = useState(null),
    [talk, setTalk] = useState(() => new URLSearchParams(location.search).get("talk")),
    [tab, setTab] = useState("answers")
  // The header notice stays quiet about the thread that is open here.
  useEffect(() => {
    window.pulseOpenThread = talk
    return () => { window.pulseOpenThread = null }
  }, [talk])
  const chats = w?.chat || {}
  const talkUnread = chats[talk]?.unread || 0
  useEffect(() => {
    if (talk && talkUnread) api("works/" + id + "/chat/" + talk, "PATCH", {}).then(refresh, () => {})
  }, [talk, talkUnread])
  const [filter, setFilter] = useState("all"),
    [search, query] = useState("")
  if (loading) return <Loading />
  if (!w)
    return (
      <>
        <Back />
        <ErrorLine error={error} />
      </>
    )
  const n = w.students.length,
    completed = submitted(w),
    active = w.status === "active",
    current = w.students.find((s) => s.id === selected)
  const numOnline = w.students.filter(online).length,
    awaiting = w.students.filter(pending).length,
    checked = completed.filter((s) => !pending(s))
  const average = checked.length
    ? Math.round((checked.reduce((sum, s) => sum + score(s), 0) / checked.length / total(w)) * 100) + "%"
    : "—"
  const matches = {
    all: () => true,
    online,
    submitted: (s) => s.submittedAt,
    pending,
    working: (s) => !s.submittedAt,
  }
  const rows = w.students
    .filter((s) => matches[filter](s) && s.name.toLowerCase().includes(search.toLowerCase().trim()))
    .sort((a, b) => Number(a.demo) - Number(b.demo))
  function view(s, i = null) {
    jump(i)
    pick(s.id)
  }
  function close() {
    pick(null)
    if (location.search) history.replaceState({}, "", location.pathname)
  }
  return (
    <div className="monitor">
      <Back />
      <div className="row spread titlebar">
        <div className="row mon-heading">
          <Subject color={w.color} />
          <div>
            <h1>{w.title}</h1>
            <div className="row muted">
              {[label(w), questionsN(w.questions.length), pointsN(total(w))].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>
        <div className="row mon-actions">
          <a className="btn secondary" href={"/analytics.html?work=" + encodeURIComponent(w.id)}>
            Аналитика по темам
          </a>
          {active ? (
            <>
              <button className="btn secondary" onClick={() => act("close", w)}>
                Завершить
              </button>
              <button className="btn primary" onClick={() => act("share", w)}>
                <Link size={17} />
                Пригласить
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={() => act("open", w)}>
              <Play size={17} />
              {w.status === "draft" ? "Опубликовать" : "Открыть снова"}
            </button>
          )}
          {w.status === "closed" && (
            <button className="btn secondary" onClick={() => act("close", w)}>
              Публикация результатов
            </button>
          )}
          <WorkMenu {...{ w, act }} />
        </div>
      </div>
      <PulseControl key={w.id} w={w} refresh={refresh} select={view} />
      {talk && w.students.some((s) => s.id === talk) && (
        <Modal
          title={"Переписка: " + w.students.find((s) => s.id === talk).name}
          close={() => {
            setTalk(null)
            if (location.search) history.replaceState({}, "", location.pathname)
          }}
        >
          <Thread
            key={talk}
            messages={chats[talk]?.messages || []}
            mine={true}
            voiceUrl={(id) => "/api/works/" + w.id + "/chat/" + talk + "/" + id}
            sendVoice={async (voice) => {
              await api("works/" + w.id + "/chat/" + talk + "/voice", "POST", { voice })
              refresh()
            }}
            empty="Сообщений пока нет. Ученик увидит ваше сообщение в окне теста."
            send={
              active && !w.students.find((s) => s.id === talk).submittedAt
                ? async (text) => {
                    await api("works/" + w.id + "/chat/" + talk, "POST", { text })
                    refresh()
                  }
                : null
            }
          />
        </Modal>
      )}
      {w.demo && (
        <div className="notice demo-note">
          Учебный пример. Тестовые ответы помечены в таблице. Для занятия{" "}
          <button className="text-btn" onClick={() => act("copy", w)}>
            создайте копию
          </button>
          .
        </div>
      )}
      <ErrorLine error={error} />
      <div className="surface monitor-strip">
        {[
          ["Участники", n],
          ["В сети", numOnline],
          ["Сдали", completed.length + " / " + n],
          ["На проверке", awaiting],
          ["Средний результат", average],
        ].map(([text, value]) => (
          <div key={text}>
            <span>{text}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
      {w.listening && (
        <div className="row monitor-tabs" role="group" aria-label="Что показать">
          {[["answers", "Ответы"], ["mistakes", "Ошибки"]].map(([key, title]) => (
            <button type="button" key={key} aria-pressed={tab === key}
              className={"btn " + (tab === key ? "primary" : "secondary")} onClick={() => setTab(key)}>
              {title}
            </button>
          ))}
        </div>
      )}
      {w.listening && tab === "mistakes" ? <Mistakes w={w} /> : <>
      <div className="row spread monitor-bar">
        <div className="row">
          <h2>Ответы</h2>
          {active && !error ? (
            <span className="badge active">
              <i />
              Онлайн
            </span>
          ) : (
            <Status work={w} />
          )}
        </div>
        <div className="row toolbar">
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Поиск ученика"
              aria-label="Поиск ученика"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          </label>
          <Select aria-label="Статус ученика" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Все ученики</option>
            <option value="online">В сети</option>
            <option value="working">Не сдали</option>
            <option value="submitted">Сдали</option>
            <option value="pending">На проверке</option>
          </Select>
          <button className="btn secondary" onClick={() => exportData(w)} disabled={!n}>
            <FileDown size={17} />
            CSV
          </button>
        </div>
      </div>
      {!rows.length ? (
        <Empty icon={Users} title={n ? "Никого не нашли" : "Здесь появятся ответы учеников"}>
          {!n && active ? (
            <button className="text-btn" onClick={() => act("share", w)}>
              Скопировать ссылку на работу
            </button>
          ) : n ? (
            <button
              className="text-btn"
              onClick={() => {
                query("")
                setFilter("all")
              }}
            >
              Сбросить фильтры
            </button>
          ) : null}
        </Empty>
      ) : (
        <>
          <div className="surface table-wrap">
            <table className="matrix">
              <thead>
                <tr>
                  <th>Ученик</th>
                  <th>Режим при сдаче</th>
                  <th>Статус</th>
                  <th>Время</th>
                  <th>Ответы</th>
                  {w.questions.map((q, i) => (
                    <th className="col-q" key={i}>
                      <button
                        title={q.prompt}
                        aria-label={"Статистика по вопросу " + (i + 1)}
                        onClick={() => setIdx(i)}
                      >
                        {i + 1}
                      </button>
                    </th>
                  ))}
                  <th>Баллы</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => {
                  const liveProfile = pulseAnswerProfile(w.questions, s)
                  return (
                  <tr key={s.id} onClick={() => view(s)}>
                    <td>
                      <button className="student-link live-name">
                        <Avatar name={s.name} />
                        <span className="live-identity">
                          {s.name}
                          {s.demo && <small>Пример</small>}
                          {React.createElement(pulseAnswerCounts, { profile: liveProfile })}
                        </span>
                      </button>
                      {!s.demo && ((active && !s.submittedAt) || chats[s.id]) && (
                        <button
                          type="button"
                          className={"text-btn chat-open" + (chats[s.id]?.unread ? " chat-new" : "")}
                          aria-label={"Переписка: " + s.name}
                          onClick={(e) => {
                            e.stopPropagation()
                            setTalk(s.id)
                          }}
                        >
                          <MessageSquare size={15} />
                          {chats[s.id]?.unread ? "Новое: " + chats[s.id].unread : "Написать"}
                        </button>
                      )}
                    </td>
                    <td>{s.submittedAt ? controlLabel(w.submissionControls?.[s.id]) : "—"}</td>
                    <td>
                      <span
                        className="row"
                        title={
                          s.lastSeen ? "Был в сети " + shortDate(s.lastSeen) + " в " + time(s.lastSeen) : ""
                        }
                      >
                        <i className={"dot " + (online(s) ? "live" : "")} />
                        {state(s)}
                      </span>
                    </td>
                    <td className="time-cell">{spent(s) || "—"}</td>
                    <td>
                      <span>
                        {done(s, w)} / {w.questions.length}
                      </span>
                      <div className="progress">
                        <i style={{ width: (done(s, w) * 100) / w.questions.length + "%" }} />
                      </div>
                    </td>
                    {w.questions.map((q, i) => {
                      const cls = liveProfile.cells[i]
                      return (
                        <td key={i} className="col-q">
                          <button
                            className={"cell " + cls}
                            title={
                              (pupilNumber(w, s.id, i) ? "У ученика № " + pupilNumber(w, s.id, i) + " · " : "") +
                              (readable(q, s.answers[i]) || "Нет ответа")
                            }
                            aria-label={
                              s.name + ", вопрос " + (i + 1) +
                              (pupilNumber(w, s.id, i) ? ", у ученика № " + pupilNumber(w, s.id, i) : "")
                            }
                            onClick={(e) => {
                              e.stopPropagation()
                              view(s, i)
                            }}
                          >
                            {cls === "correct" ? (
                              <Check size={16} />
                            ) : cls === "wrong" ? (
                              <X size={16} />
                            ) : cls === "pending" ? (
                              <MessageSquare size={14} />
                            ) : cls === "partial" ? (
                              s.grades[i]
                            ) : (
                              "·"
                            )}
                          </button>
                        </td>
                      )
                    })}
                    <td>
                      <b>{pointSum(s.grades)}</b> / {total(w)}
                    </td>
                  </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="row legend">
            {[
              ["correct", "Верно"],
              ["wrong", "Ошибка"],
              ["partial", "Частично"],
              ["pending", "Проверить"],
              ["blank", "Нет ответа"],
            ].map(([k, l]) => (
              <span className="row" key={k}>
                <i className={k} />
                {l}
              </span>
            ))}
          </div>
          <p className="hint">
            Нажмите на ученика, чтобы посмотреть ответы и выставить баллы. Номер вопроса открывает его
            статистику. Обновление каждые 2 секунды.
          </p>
        </>
      )}
      </>}
      {current && (
        <Review key={current.id + !!current.submittedAt} s={current} {...{ w, close, refresh, focus }} />
      )}
      {idx != null && <Breakdown w={w} i={idx} set={setIdx} close={() => setIdx(null)} />}
    </div>
  )
}
