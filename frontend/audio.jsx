import { ListeningPlayer } from "./listening-player.jsx"
import { ListeningReview } from "./listening-review.jsx"
import React, { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { api, Modal, ErrorLine, Popup, plural } from "./ui"
import { VocabularyEditor } from "./vocabulary.jsx"
import { analyzeVocabulary } from "./vocabulary.js"
import { Headphones, FileText, LockKeyhole, Eye, Pencil, Trash2, Folder, FolderOpen, ChevronRight, Ellipsis, Search, Plus } from "lucide-react"
import { hasListeningMedia, recordingPreview, pauseOtherRecordings } from "./audio-folders.js"

const readFile = file => new Promise((resolve,reject)=> {const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error("Не удалось прочитать файл."));r.readAsDataURL(file)})
const label = n => n === 0 ? "Старая запись" : "Запись " + n
function Player({ wid, number }) {
  const [url, setUrl] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false)
  useEffect(() => () => url && URL.revokeObjectURL(url), [url])
  async function load() {
    setBusy(true); setError("")
    try {
      const response = await fetch(`/api/audio/${wid}/${number}`, { cache: "no-cache" })
      if (!response.ok) throw Error("Не удалось загрузить запись. Проверьте вход в кабинет учителя.")
      setUrl(URL.createObjectURL(await response.blob()))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <div className="audio-player">{url ? <ListeningPlayer src={url} label={label(number)}/> :
    <button className="btn secondary" onClick={load} disabled={busy}><Headphones size={16} />{busy ? "Загружаю…" : "Прослушать"}</button>}
    <ErrorLine error={error} />
  </div>
}
function Script({ work, number, present, refresh, say, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen)
  const box = useRef(null)
  useEffect(() => { if (!open) pauseOtherRecordings(box.current) }, [open])
  const script = work.audioScripts?.find(s => s.number === number)
  const [editing, setEditing] = useState(false), [value, setValue] = useState(script?.text || ""), [busy, setBusy] = useState(false), [error, setError] = useState("")
  const [review, setReview] = useState(false)
  const [vocabEdit, setVocabEdit] = useState(false)
  const coverage = script && analyzeVocabulary(script.text,script.vocabulary)
  const dirty = editing && value !== (script?.text || "")
  useEffect(() => { setValue(script?.text || "") }, [script?.text])
  useEffect(() => {
    if (!dirty) return
    const guard = event => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("beforeunload", guard)
    return () => window.removeEventListener("beforeunload", guard)
  }, [dirty])
  async function save() {
    setBusy(true); setError("")
    try {
      await api(`works/${work.id}/audio-scripts`, "PATCH", { number, text: value })
      setEditing(false); await refresh(); say("Скрипт сохранён слово в слово.")
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  async function saveVocabulary(vocabulary) {
    setBusy(true)
    try { await api(`works/${work.id}/audio-scripts`, "PATCH", {number,vocabulary}); await refresh(); setVocabEdit(false); say("Словарь сохранён.") }
    finally { setBusy(false) }
  }
  return <section className="audio-recording" ref={box} data-number={number}>
    <h3 className="audio-recording-heading"><button className="audio-recording-toggle" type="button" aria-expanded={open} aria-controls={work.id + "-recording-" + number} onClick={() => setOpen(!open)}>
      <ChevronRight size={17} className={open ? "is-expanded" : ""} aria-hidden="true" />
      <span className="audio-recording-label"><strong>{label(number)}</strong><span>{recordingPreview(editing ? value : script?.text) || "Скрипт пока не добавлен"}</span></span>
      {dirty && <small className="audio-draft">Не сохранено</small>}
    </button></h3>
    <div className="audio-recording-body" id={work.id + "-recording-" + number} hidden={!open}>
    {present ? <Player wid={work.id} number={number} /> : <div className="audio-pending"><p>Аудио ещё не загружено. Скрипт сохранён для записи с этим номером.</p>
      <label className="audio-upload">Загрузить аудио: {label(number)}<input type="file" accept=".mp3,.m4a,.wav,audio/*" disabled={busy || number === 0} aria-label={"Аудио для записи " + number} onChange={async event => {
        const input=event.target,file=input.files[0];if(!file)return
        setBusy(true);setError("")
        try {if(file.size>10*1024*1024)throw Error("Запись больше 10 МБ.");await api(`audio/${work.id}`,"POST",{data:await readFile(file),number});await refresh();say("Аудио связано со скриптом записи " + number + ".")}
        catch(e){setError(e.message)}finally{input.value="";setBusy(false)}
      }}/></label></div>}
    {editing ? <div className="stack audio-script-edit">
      <label><span>Дословный скрипт · {label(number).toLowerCase()}</span><textarea aria-label={"Скрипт: " + label(number)} rows={9} maxLength={50000} value={value} disabled={busy} onChange={e => setValue(e.target.value)} /></label>
      <small className="muted">Сохраните имена говорящих и переносы строк. Текст не исправляется автоматически. Словарь сохранится; проверьте его после изменения текста.</small>
      <div className="row audio-actions"><button className="btn primary" disabled={busy || !value.trim()} onClick={save}>Сохранить скрипт</button>
        <button className="btn secondary" disabled={busy} onClick={() => { if (!dirty || confirm("Отменить несохранённые исправления скрипта?")) { setValue(script?.text || ""); setEditing(false) } }}>Отмена</button></div>
    </div> : script ? <>
      <pre className="audio-script-text">{script.text}</pre>
      <p className="muted">Без перевода: {coverage.missing} из {coverage.total} слов{coverage.unused.length ? ` · Нет в тексте: ${coverage.unused.length} (сохранены)` : ""}</p>
      {vocabEdit && <VocabularyEditor script={script} save={saveVocabulary} cancel={()=>setVocabEdit(false)} busy={busy}/>}
      <div className="audio-actions"><button className="btn secondary" onClick={() => setReview(true)}><FileText size={16} />Разбор</button>
        <button className="text-btn" onClick={() => setVocabEdit(!vocabEdit)}>Редактировать словарь</button>
        <button className="text-btn" onClick={() => {setVocabEdit(false);setEditing(true)}}><Pencil size={15} />Исправить</button>
</div>
    </> : <button className="text-btn" onClick={() => setEditing(true)}>Добавить скрипт</button>}
    <ErrorLine error={error} />
    </div>
    {review && <Modal title={label(number) + " · разбор"} cls="wide audio-review" close={() => setReview(false)}>
      <div className="audio-review-player">{present ? <Player wid={work.id} number={number} /> : <p className="muted">Аудио ещё не загружено.</p>}</div>
      {script && <><small className="muted">Без перевода: {coverage.missing} из {coverage.total} слов</small><ListeningReview {...{script,work,number,refresh,say}}/></>}
      <button className="btn secondary" onClick={() => setReview(false)}>Закрыть</button>
    </Modal>}
  </section>
}
function Work({ work, numbers, refresh, say, hidden, reveal = 0 }) {
  const [open, setOpen] = useState(false)
  const [extra, setExtra] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState("")
  const [removal, setRemoval] = useState(null), [removeNumber, setRemoveNumber] = useState("")
  const box = useRef(null), reviewInput = useRef(null)
  useEffect(() => { if (reveal) setOpen(true) }, [reveal])
  useEffect(() => { if (!open || hidden) pauseOtherRecordings(box.current) }, [open, hidden])
  const all = [...new Set([...numbers, ...(work.audioScripts || []).map(s => s.number), ...extra])].sort((a,b) => a-b)
  const removalNumbers = removal === "audio" ? numbers : (work.audioScripts || []).map(s => s.number)
  function chooseRemoval(kind) {
    setRemoval(kind)
    setRemoveNumber(String((kind === "audio" ? numbers : (work.audioScripts || []).map(s => s.number))[0] ?? ""))
  }
  async function remove() {
    const number = Number(removeNumber)
    if (!confirm(removal === "audio" ? `Убрать аудио «${label(number)}»? Копия сохранится в корзине, скрипт останется.` : `Убрать скрипт «${label(number)}»? Копия сохранится в корзине, аудио останется.`)) return
    setBusy(true); setError("")
    try {
      await api(removal === "audio" ? `audio/${work.id}/${number}` : `works/${work.id}/audio-scripts`, "DELETE", removal === "audio" ? undefined : { number })
      setRemoval(null); await refresh(); say("Материал перемещён в корзину. Его можно восстановить в разделе «Корзина».")
    } catch(e) { setError(e.message) } finally { setBusy(false) }
  }
  async function toggle() {
    setBusy(true); setError("")
    try { await api(`works/${work.id}/audio-scripts`, "PATCH", { open: !work.audioScriptsOpen }); await refresh(); say(work.audioScriptsOpen ? "Скрипты закрыты для учеников." : "Скрипты открыты только после сдачи и завершения разрешённых попыток, как ответы.") }
    catch(e) { setError(e.message) } finally { setBusy(false) }
  }
  async function upload(event) {
    const input=event.target, files=[...input.files].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))
    setBusy(true); setError(""); let added=0, before=0, after=0
    try {
      for (const file of files) {
        if (file.size>10*1024*1024) throw Error(file.name+": больше 10 МБ.")
        const saved=await api(`audio/${work.id}`,"POST",{data:await readFile(file)})
        added++; before+=saved.original; after+=saved.size
      }
      say(`Добавлено записей: ${added}.`+(after<before ? ` Сжато с ${(before/1048576).toFixed(2)} до ${(after/1048576).toFixed(2)} МБ.` : ""))
    } catch(e) { setError(`Добавлено записей: ${added}. ${e.message} Загрузите оставшиеся файлы по порядку.`) }
    finally { input.value=""; setBusy(false); await refresh().catch(e => setError(e.message)) }
  }
  return <article className="audio-row audio-folder" id={"audio-work-" + work.id} ref={box} hidden={hidden}>
    <header className="audio-folder-header">
      <h2><button type="button" className="audio-folder-toggle" aria-expanded={open} aria-controls={work.id + "-folder"} onClick={() => setOpen(!open)}>
        <span className="audio-folder-icon">{open ? <FolderOpen size={23}/> : <Folder size={23}/>}</span>
        <span className="audio-folder-title"><span>{work.title}</span><small>{plural(numbers.length,"запись","записи","записей")} · {plural(work.audioScripts?.length || 0,"скрипт","скрипта","скриптов")}</small></span>
        <ChevronRight size={18} className={open ? "is-expanded" : ""} aria-hidden="true"/>
      </button></h2>
      <span className={"audio-access " + (work.audioScriptsOpen ? "is-open" : "")}><LockKeyhole size={14}/>{!work.audioScripts?.length ? "Без скрипта" : work.audioScriptsOpen ? "Открыт после сдачи" : "Скрипт закрыт"}</span>
      <Popup button={<button className="icon-btn" aria-label={"Меню папки «" + work.title + "»"}><Ellipsis size={20}/></button>}>
        <button disabled={busy} onClick={() => reviewInput.current?.click()}><FileText size={16}/>Дополнить разбор из JSON</button>
        <button disabled={busy || !numbers.length} onClick={() => chooseRemoval("audio")}><Trash2 size={16}/>Удалить аудио…</button>
        <button disabled={busy || !work.audioScripts?.length} onClick={() => chooseRemoval("script")}><Trash2 size={16}/>Удалить скрипт…</button>
      </Popup>
    </header>
    <input ref={reviewInput} type="file" hidden accept=".json,application/json" disabled={busy} aria-label={"Дополнить разбор из JSON: " + work.title} onChange={async e => {
      const input=e.target,file=input.files[0]; if(!file)return
      setBusy(true); setError("")
      try {
        if(file.size>2*1024*1024)throw Error("JSON больше 2 МБ.")
        const result=await api(`works/${work.id}/listening-review`,"PATCH",{text:await file.text()})
        await refresh(); setOpen(true); say("Данные разбора дополнены. Ответы и баллы сохранены.")
        if(result.warnings?.length)setError(result.warnings.join(" "))
      } catch(err) { setError(err.message) } finally { setBusy(false); input.value="" }
    }}/>
    <div className="audio-folder-body" id={work.id + "-folder"} hidden={!open}>
      {work.audioScripts?.length > 0 && <div className="audio-access-row"><button className="btn secondary" disabled={busy || !work.audioScripts?.length} onClick={toggle}><Eye size={16}/>{work.audioScriptsOpen ? "Закрыть скрипт ученикам" : "Открыть скрипт ученикам"}</button>
        <small className="muted">Текст доступен только после открытия результатов и последней разрешённой попытки.</small></div>}
      {all.map(number => <Script key={number} {...{work,number,refresh,say}} present={numbers.includes(number)} initiallyOpen={extra.includes(number)}/>)}
      {!all.length && <p className="audio-empty-folder">В этой работе пока нет аудио и скриптов. Добавьте записи ниже.</p>}
      <div className="audio-actions audio-folder-add"><label className="audio-upload">Добавить записи<input type="file" multiple accept=".mp3,.m4a,.wav,audio/*" disabled={busy} aria-label={"Добавить записи: " + work.title} onChange={upload}/></label>
        <button className="btn secondary" disabled={busy || all.length>=20} onClick={() => setExtra([...extra,Math.max(0,...all)+1])}>Добавить скрипт без аудио</button></div>
      <small className="muted">Аудио получает следующий номер по порядку. Скрипты из JSON привязываются к этим номерам автоматически.</small>
    </div>
    <ErrorLine error={error}/>
    {removal && <Modal title={removal === "audio" ? "Удалить аудио" : "Удалить скрипт"} close={() => { if(!busy)setRemoval(null) }}>
      <p>{work.title}</p>
      <label className="field"><span>Запись</span><select aria-label="Запись для удаления" value={removeNumber} disabled={busy} onChange={e => setRemoveNumber(e.target.value)}>
        {removalNumbers.map(number => <option key={number} value={number}>{label(number)}</option>)}
      </select></label>
      <p className="muted">{removal === "audio" ? "Скрипт и работа сохранятся." : "Аудио и работа сохранятся."}</p>
      <div className="row audio-actions"><button className="btn danger" disabled={busy || removeNumber === ""} onClick={remove}>Удалить</button><button className="btn secondary" disabled={busy} onClick={() => setRemoval(null)}>Отмена</button></div>
    </Modal>}
  </article>
}
function AudioPage() {
  const [data,setData]=useState(null), [error,setError]=useState(""), [note,say]=useState("")
  const [query,setQuery]=useState(""), [picker,setPicker]=useState(false), [target,setTarget]=useState("")
  const [reveals,setReveals]=useState({})
  async function refresh() {
    const [works,ready]=await Promise.all([api("works"),api("audio")])
    setData({works:works.works.filter(w => !w.demo && !w.trashedAt),ready:ready.works})
  }
  useEffect(() => {
    refresh().catch(e => setError(e.message))
    const play=event => { if(event.target?.tagName === "AUDIO") pauseOtherRecordings(document,event.target) }
    document.addEventListener("play",play,true)
    return () => document.removeEventListener("play",play,true)
  },[])
  const visible = work => (hasListeningMedia(work,data.ready[work.id] || []) || reveals[work.id]) && work.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  function choose() {
    setReveals(previous => ({...previous,[target]:(previous[target] || 0)+1}))
    setQuery(""); setPicker(false)
    requestAnimationFrame(() => document.getElementById("audio-work-"+target)?.scrollIntoView({block:"nearest",behavior:"smooth"}))
  }
  return <main id="audio-page">
    <div className="audio-heading"><Headphones size={26}/><div><h1>Аудирование</h1><p className="muted">Записи и дословные скрипты к заданиям</p></div></div>
    <div className="audio-toolbar">
      <label className="audio-search"><Search size={17} aria-hidden="true"/><input type="search" aria-label="Поиск по названию работы" placeholder="Найти работу" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <button className="btn primary" disabled={!data} onClick={() => {setTarget("");setPicker(true)}}><Plus size={17}/>Добавить аудио к другой работе</button>
    </div>
    <p className="audio-intro">Здесь работы с аудио или скриптами. <a href="/import.html">Импортировать тест</a></p>
    <p id="note" role="status">{note}</p><ErrorLine error={error}/>
    {!data && !error && <p>Загружаю работы…</p>}
    {data && <div id="list">
      {!data.works.some(visible) && <p className="audio-page-empty">{query.trim() ? "По этому названию ничего не найдено." : "Пока нет работ с аудио или скриптами. Выберите работу кнопкой выше."}</p>}
      {data.works.map(work => <Work key={work.id} {...{work,refresh,say}} numbers={data.ready[work.id] || []} hidden={!visible(work)} reveal={reveals[work.id] || 0}/>)}
    </div>}
    {picker && <Modal title="Добавить аудио к другой работе" close={() => setPicker(false)}>
      <p>Выберите свою работу. Откроется её папка для добавления записей.</p>
      <label className="field"><span>Работа</span><select aria-label="Выбрать работу" value={target} onChange={e => setTarget(e.target.value)}>
        <option value="">Выберите работу</option>{data.works.map(work => <option key={work.id} value={work.id}>{work.title}</option>)}
      </select></label>
      <button className="btn primary" disabled={!target} onClick={choose}>Открыть папку</button>
    </Modal>}
  </main>
}
createRoot(document.getElementById("audio-root")).render(<AudioPage />)
