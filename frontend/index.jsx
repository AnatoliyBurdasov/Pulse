import { TeacherAlerts } from "./alerts.jsx"
import Trash from "./trash"
import AI from "./ai"
import { pulseStandalone, pulseTeacherLinks } from "./nav"
import { PulseFinishDialog } from "./finish"
import React, { useState, useEffect, useRef } from "react"
import { createRoot } from "react-dom/client"
import {
  CircleHelp,
  ChevronDown,
  Settings,
  LogOut,
  Download,
  Link,
  Check,
  ExternalLink,
  Copy,
  ArrowRight,
  ClipboardList,
  FileText,
  LockKeyhole,
} from "lucide-react"
import QRCode from "qrcode"
import {
  api,
  go,
  notify,
  Loading,
  ErrorLine,
  Field,
  Select,
  Submit,
  Logo,
  Avatar,
  Popup,
  Modal,
  Toast,
  AnswerSheet,
  useRequest,
  initials,
} from "./ui"
import { Home, Directory } from "./home"
import Editor, { Generate } from "./editor"
import Monitor from "./monitor"
import Student from "./student"
import { useLesson, LessonBar, RemoteInvite } from "./lesson"

function Access({ session, setSession }) {
  const logged = session.teacher
  const [name, setName] = useState(session.name),
    [password, setPassword] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("")
  async function submit(e) {
    e.preventDefault()
    wait(true)
    fail("")
    try {
      let res = await api(logged ? "teacher/settings" : "teacher/login", "POST", { name, password })
      setSession(res)
    } catch (err) {
      fail(err.message)
    } finally {
      wait(false)
    }
  }
  return (
    <form className="stack" onSubmit={submit}>
      {logged && (
        <Field label="Имя в кабинете">
          <input required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
        </Field>
      )}
      {(!logged || !session.preview) && (
        <Field
          label={logged ? "Новый пароль" : "Пароль учителя"}
          extra={
            logged
              ? "Оставьте поле пустым, чтобы сохранить текущий пароль."
              : "Начальный пароль находится в файле data/teacher.txt на компьютере учителя."
          }
        >
          <input
            type="password"
            minLength={8}
            maxLength={128}
            placeholder={logged ? "Не менее 8 знаков" : "Введите пароль"}
            autoComplete={logged ? "new-password" : "current-password"}
            required={!logged}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      )}
      <ErrorLine error={error} />
      <Submit busy={busy}>{logged ? "Сохранить" : "Войти"}</Submit>
    </form>
  )
}
function Header({ section, session, act }) {
  return (
    <header className="top">
      <div className="wrap top-inner teacher-top-inner">
        <Logo />
        {pulseTeacherLinks(section)}
        <div className="account row">
          {session.preview && (
            <a
              className="get-app row text-btn"
              aria-label="Скачать сайт"
              title="Скачать сайт для компьютера"
              href="/codex/browser/projectless/0001-pdf/output/Pulse.zip"
              download
            >
              <Download size={17} />
              <span>Скачать сайт</span>
            </a>
          )}
          <button onClick={() => act("help")} className="icon-btn" title="Помощь" aria-label="Помощь">
            <CircleHelp size={21} />
          </button>
          <span className="divider" />
          <Popup
            button={
              <button className="profile row">
                <span className="avatar blue">{initials(session.name)}</span>
                <strong>{session.name}</strong>
                <ChevronDown size={16} />
              </button>
            }
          >
            <button onClick={() => act("settings")}>
              <Settings />
              Настройки
            </button>
            <button onClick={() => act("help")}>
              <CircleHelp />
              Как начать
            </button>
            {session.preview ? (
              <a href="/codex/browser/projectless/0001-pdf/output/Pulse.zip" download>
                <Download />
                Скачать сайт
              </a>
            ) : (
              <button onClick={() => act("logout")}>
                <LogOut />
                Выйти
              </button>
            )}
          </Popup>
        </div>
      </div>
    </header>
  )
}
function Help({ session, close }) {
  return (
    <Modal title="Как провести занятие" close={close}>
      <div className="stack help">
        {session.preview && (
          <div className="notice">
            Это ваш личный предпросмотр. Для урока скачайте архив, распакуйте его на компьютере учителя и
            для Mac запустите Start.command. Инструкция для Mac mini M4 находится в архиве. Нужен Python
            3.10 или новее. Данные из предпросмотра в архив не входят.
          </div>
        )}
        <div>
          <h3>1. Подготовьте вопросы</h3>Для готового JSON нажмите «+ Новый тест» → «Импорт теста» в разделе «Тесты». Для английского языка откройте AI Test Generator и подключите
          локальную Ollama по инструкции Ollama-M4.html. Для работы без ИИ нажмите «Загрузить PDF» в разделе
          «Работы». Загрузите PDF с текстом, выберите «Скан PDF» для первых пяти страниц скана или вставьте
          текст. Проверьте созданные вопросы, варианты и ключи. Развёрнутые ответы оцениваются вручную.
        </div>
        <div>
          <h3>2. Пригласите учеников</h3>Опубликуйте работу и покажите QR-код или скопируйте ссылку.
          {session.remote
            ? "Ссылка работает из любой сети до завершения урока."
            : "Для доступа через интернет на Mac запустите Start.command. В режиме локальной сети устройства должны находиться в одной сети."}{" "}
          При первом входе ученик указывает имя и придумывает ПИН-код для этой работы.
        </div>
        <div>
          <h3>3. Следите за ответами</h3>Откройте активную работу. В таблице появляются ответы до сдачи.
          Нажмите на имя, чтобы посмотреть их, выставить баллы и оставить комментарий. Не закрывайте окно
          сервера во время занятия.
        </div>
        {session.preview ? (
          <a className="btn primary" href="/codex/browser/projectless/0001-pdf/output/Pulse.zip" download>
            <Download size={18} />
            Скачать для компьютера
          </a>
        ) : (
          <button className="btn primary" onClick={close}>
            Понятно
          </button>
        )}
      </div>
    </Modal>
  )
}
function Invite({ w, session, close }) {
  const { preview, urls } = session
  const [origin, choose] = useState((preview ? null : urls[0]) || location.origin),
    [qr, setQR] = useState(""),
    [copied, mark] = useState(false)
  const url = origin + "/join/" + w.code,
    ref = useRef()
  useEffect(() => {
    let live = true
    QRCode.toDataURL(url, { margin: 2, width: 320, color: { dark: "#152549" } }).then((res) => {
      if (live) setQR(res)
    })
    return () => {
      live = false
    }
  }, [url])
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      ref.current.focus()
      ref.current.select()
      if (!document.execCommand("copy")) {
        ref.current.select()
        return
      }
    }
    mark(true)
    setTimeout(() => mark(false), 2200)
  }
  return (
    <Modal title="Пригласить учеников" close={close}>
      <div className="stack invite">
        <div className="center">
          <b>{w.title}</b>
          <br />
          {qr && <img src={qr} alt="QR-код работы" />}
        </div>
        <div className="notice">
          {preview
            ? "В предпросмотре ссылка доступна только вам. Для занятия на Mac запустите Start.command из архива."
            : !urls.length && /localhost|127\.0\.0\.1/.test(origin)
              ? "Не удалось найти сетевой адрес. Подключитесь к Wi-Fi и перезапустите сервер. Пока ссылка доступна только на этом компьютере."
              : "Подключите устройства к одной сети. Ученики могут отсканировать код или перейти по ссылке."}
        </div>
        {urls.length > 1 && (
          <Field label="Адрес компьютера в сети">
            <Select value={origin} onChange={(e) => choose(e.target.value)}>
              {urls.map((u) => (
                <option key={u}>{u}</option>
              ))}
            </Select>
          </Field>
        )}
        <div className="row copy-line">
          <input
            readOnly
            aria-label="Ссылка для учеников"
            ref={ref}
            value={url}
            onClick={(e) => e.target.select()}
          />
          <button className="btn primary" onClick={copy}>
            {copied ? <Check size={17} /> : <Copy size={17} />}
            {copied ? "Готово" : "Копировать"}
          </button>
        </div>
        <a target="_blank" className="row text-btn center" rel="noreferrer" href={"/join/" + w.code}>
          Открыть как ученик
          <ExternalLink size={15} />
        </a>
      </div>
    </Modal>
  )
}
function Preview({ w, close }) {
  const [i, index] = useState(0),
    [answers, set] = useState(w.questions.map(() => ""))
  return (
    <Modal title="Просмотр от лица ученика" cls="wide" close={close}>
      <div className="hint">Пробный просмотр не создаёт запись в журнале.</div>
      <AnswerSheet
        w={w}
        answers={answers}
        onChange={(i, v) => set(answers.map((a, j) => (i === j ? v : a)))}
        index={i}
        setIndex={index}
        finish={close}
        label="Закрыть"
      />
    </Modal>
  )
}
function Confirm({ action, w, perform, close }) {
  const [busy, wait] = useState(false),
    [error, fail] = useState("")
  const [title, desc, label] = {
    delete: [
      "Переместить работу в корзину?",
      "Работа «" + w?.title + "» будет скрыта от учеников. Вопросы, аудио, скрипты и результаты сохранятся. Восстановить её можно в корзине.",
      "В корзину",
    ],
    demos: [
      "Убрать учебные примеры?",
      "Учебные примеры переместятся в корзину. Работы с реальными участниками сохранятся.",
      "Убрать",
    ],
    close: [
      "Завершить работу?",
      "Ученики больше не смогут отправлять ответы. Сохранённые ответы останутся в журнале. Вы сможете открыть работу снова.",
      "Завершить",
    ],
    open: [
      "Открыть доступ?",
      "Ученики смогут приступить к работе «" + w?.title + "» по ссылке.",
      "Открыть",
    ],
    logout: [
      "Выйти из кабинета?",
      "При выходе удалённый урок завершится. Для повторного входа понадобится пароль учителя. Начальный пароль записан в data/teacher.txt.",
      "Выйти",
    ],
  }[action]
  return (
    <Modal title={title} close={close}>
      <p>{desc}</p>
      <ErrorLine error={error} />
      <div className="row end">
        <button className="btn secondary" disabled={busy} onClick={close}>
          Отмена
        </button>
        <Submit
          busy={busy}
          cls={["delete", "demos"].includes(action) ? "danger" : "primary"}
          onClick={async () => {
            wait(true)
            try {
              await perform()
            } catch (e) {
              fail(e.message)
              wait(false)
            }
          }}
        >
          {label}
        </Submit>
      </div>
    </Modal>
  )
}
function Teacher({ route }) {
  const [session, login] = useState(null),
    [error, fail] = useState(null)
  useEffect(() => {
    api("teacher/session")
      .then((s) => {
        if (pulseStandalone && !s.teacher) {
          location.replace("/")
          return
        }
        login(s)
      })
      .catch((e) => fail(e.message))
    const out = () => login((s) => ({ ...s, teacher: false }))
    window.addEventListener("loggedout", out)
    return () => window.removeEventListener("loggedout", out)
  }, [])
  if (error)
    return (
      <main className="narrow stack">
        <ErrorLine error={error} />
        <button className="btn secondary" onClick={() => location.reload()}>
          Обновить
        </button>
      </main>
    )
  if (!session) return <Loading />
  if (!session.teacher)
    return (
      <main className="signin stack surface pad">
        <Logo />
        <h2>Кабинет учителя</h2>
        <Access session={session} setSession={login} />
        <p className="hint">Если вы ученик, откройте ссылку, которую дал учитель.</p>
      </main>
    )
  return <Dashboard {...{ route, session, login }} />
}
function Dashboard({ route, session, login }) {
  const [modal, setModal] = useState(null),
    [seed, setSeed] = useState(null),
    [version, update] = useState(0)
  const [page, id] = route.split("?")[0].split("/").slice(1)
  const lesson = useLesson(!pulseStandalone && session.remote)
  const section = pulseStandalone
    ? pulseStandalone.dataset.section
    : ["students", "reports", "ai", "trash"].includes(page) ? "/" + page : "/"
  const catalog = !pulseStandalone && !["work", "edit", "new", "ai", "trash"].includes(page)
  const { data, loading, error, refresh } = useRequest(
    () => (catalog ? api("works") : null),
    catalog ? 7000 : 0,
    section + catalog + version,
  )
  useEffect(() => {
    if (pulseStandalone) return
    if (page !== "new") setSeed(null)
    document.title =
      "English with Antony · " +
      ({
        ai: "AI Test Generator",
        trash: "Корзина",
        students: "Ученики",
        reports: "Отчёты",
        work: "Мониторинг",
        edit: "Редактор",
        new: "Новая работа",
      }[page] || "Мои работы")
  }, [page])
  const act = async (action, w, value) => {
    if (action === "kind") {
      try {
        await api("works/" + w.id, "PATCH", { kind: value })
        refresh()
      } catch (e) {
        notify(e.message)
      }
      return
    }
    if (action === "copy") {
      const { title, group, subject, color, questions, showResults, kind, audioScripts } = w
      setSeed({ title: (title + " (копия)").slice(0, 160), group, subject, color, questions, showResults, kind, ...(audioScripts ? { audioScripts } : {}) })
      setModal(null)
      go("/new")
      return
    }
    setModal({ action, w })
  }
  const close = () => setModal(null)
  const { action, w } = modal || {}
  async function perform(finishOptions) {
    let res
    if (action === "logout") {
      if (!window.dispatchEvent(new Event("pulse-leave", { cancelable: true }))) return close()
      if (session.remote) await api("tunnel/stop", "POST", {})
      await api("teacher/logout", "POST", {})
      login({ ...session, teacher: false })
      go("/")
    }
    if (action === "delete") {
      await api("works/" + w.id, "DELETE")
      if (!catalog) go("/")
    }
    if (action === "demos") await api("demos", "DELETE")
    if (action === "open") res = await api("works/" + w.id, "PATCH", { status: "active" })
    if (action === "close") res = await api("works/" + w.id + "/finish", "POST", finishOptions)
    close()
    update((v) => v + 1)
    if (action === "open") act("share", res)
    else if (action !== "logout")
      notify(
        action === "close"
          ? "Сдано автоматически · " + res.completed + (res.published ? " · Результаты открыты" : " · Результаты скрыты")
          : "Готово",
      )
  }
  return (
    <>
      <Header {...{ section, session, act }} />
      <TeacherAlerts />
      {pulseStandalone ? null : (
        <main className="wrap main">
          {session.remote && (page === "students" ? (
            // Pupils come first here; the connection panel stays one tap away.
            <details className="lesson-fold" open={!!lesson.status.guard?.warning || lesson.status.state === "error" || undefined}>
              <summary>Удалённый доступ и ngrok · {lesson.status.state === "ready" ? "подключён" : lesson.status.state === "off" ? "выключен" : "проверьте"}</summary>
              <LessonBar lesson={lesson} />
            </details>
          ) : <LessonBar lesson={lesson} />)}
          {page === "trash" ? <Trash /> : page === "ai" ? (
            <AI
              preview={session.preview}
              apply={(seed) => {
                setSeed(seed)
                go("/new")
              }}
            />
          ) : page === "work" ? (
            <Monitor key={id} {...{ id, act, version }} />
          ) : page === "edit" || page === "new" ? (
            <Editor key={id || "new"} {...{ id, seed, act }} />
          ) : (
            <>
              <ErrorLine error={error} />
              {!data?.works ? (
                error ? (
                  <button className="btn secondary" onClick={refresh}>
                    Повторить
                  </button>
                ) : (
                  <Loading />
                )
              ) : section === "/" ? (
                <Home works={data.works} {...{ act, session }} />
              ) : (
                <Directory key={page} works={data.works} report={page === "reports"} />
              )}
            </>
          )}
        </main>
      )}
      {action === "share" ? (
        session.remote ? (
          <RemoteInvite {...{ w, lesson, close }} />
        ) : (
          <Invite {...{ w, session, close }} />
        )
      ) : action === "help" ? (
        <Help {...{ session, close }} />
      ) : action === "settings" ? (
        <Modal title="Настройки учителя" close={close}>
          <Access
            session={session}
            setSession={(s) => {
              login(s)
              close()
              notify("Настройки сохранены")
            }}
          />
        </Modal>
      ) : action === "preview" ? (
        <Preview {...{ w, close }} />
      ) : action === "generate" ? (
        <Generate
          close={close}
          apply={(s) => {
            setSeed(s)
            close()
            go("/new")
          }}
        />
      ) : action === "close" ? (
        <PulseFinishDialog work={w} perform={perform} close={close} />
      ) : action ? (
        <Confirm {...{ action, w, close, perform }} />
      ) : null}
    </>
  )
}
function App() {
  const [route, set] = useState(location.pathname + location.search)
  useEffect(() => {
    const change = () => {
      set(location.pathname + location.search)
      window.scrollTo(0, 0)
    }
    window.addEventListener("popstate", change)
    return () => window.removeEventListener("popstate", change)
  }, [])
  const code = route.match(/^\/join\/([\w-]+)/)?.[1]
  return (
    <>
      {code ? <Student code={code} /> : <Teacher route={route} />}
      <Toast />
    </>
  )
}
createRoot(pulseStandalone || document.getElementById("root")).render(<App />)
