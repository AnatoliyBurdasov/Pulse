import { ListeningPlayer } from "./listening-player.jsx"
import { ListeningReview } from "./listening-review.jsx"
import React, { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { api, Modal, ErrorLine } from "./ui"
import { VocabularyText, VocabularyEditor } from "./vocabulary.jsx"
import { analyzeVocabulary } from "./vocabulary.js"
import { Headphones, FileText, LockKeyhole, Eye, Pencil, Trash2 } from "lucide-react"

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
function Script({ work, number, present, refresh, say }) {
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
  async function removeScript() {
    if (!confirm(`Удалить скрипт «${label(number)}»? Аудиозапись останется.`)) return
    setBusy(true); setError("")
    try { await api(`works/${work.id}/audio-scripts`, "DELETE", { number }); setEditing(false); await refresh(); say("Скрипт удалён.") }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <section className="audio-recording">
    <div className="row spread"><h4>{label(number)}</h4>{present && <button className="text-btn red" disabled={busy} onClick={async () => {
      if (!confirm(`Убрать аудио «${label(number)}»? Скрипт сохранится для записи с этим номером.`)) return
      try { await api(`audio/${work.id}/${number}`, "DELETE"); await refresh(); say("Аудио удалено. Скрипт сохранён.") } catch(e) { setError(e.message) }
    }}>Убрать аудио</button>}</div>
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
        <button className="text-btn red" disabled={busy} onClick={removeScript}><Trash2 size={15} />Удалить скрипт</button></div>
    </> : <button className="text-btn" onClick={() => setEditing(true)}>Добавить скрипт</button>}
    <ErrorLine error={error} />
    {review && <Modal title={label(number) + " · разбор"} cls="wide audio-review" close={() => setReview(false)}>
      <div className="audio-review-player">{present ? <Player wid={work.id} number={number} /> : <p className="muted">Аудио ещё не загружено.</p>}</div>
      {script && <><small className="muted">Без перевода: {coverage.missing} из {coverage.total} слов</small><ListeningReview {...{script,work,number,refresh,say}}/></>}
      <button className="btn secondary" onClick={() => setReview(false)}>Закрыть</button>
    </Modal>}
  </section>
}
function Work({ work, numbers, refresh, say }) {
  const [extra, setExtra] = useState([]), [busy, setBusy] = useState(false), [error, setError] = useState("")
  const box = useRef(null)
  const all = [...new Set([...numbers, ...(work.audioScripts || []).map(s => s.number), ...extra])].sort((a,b) => a-b)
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
        const data=await readFile(file)
        const saved=await api(`audio/${work.id}`,"POST",{data});added++;before+=saved.original;after+=saved.size
      }
      say(`Добавлено записей: ${added}.`+(after<before ? ` Сжато с ${(before/1048576).toFixed(2)} до ${(after/1048576).toFixed(2)} МБ.` : ""))
    } catch(e) { setError(`Добавлено записей: ${added}. ${e.message} Загрузите оставшиеся файлы по порядку.`) }
    finally { input.value="";setBusy(false);await refresh() }
  }
  return <article className="audio-row" ref={box} onPlayCapture={event => box.current?.querySelectorAll('audio').forEach(a=>{if(a!==event.target)a.pause()})}>
    <div className="row spread"><div><h2>{work.title}</h2><p className="muted">{numbers.length} записей · скриптов: {work.audioScripts?.length || 0}</p></div>
      <span className={"audio-access " + (work.audioScriptsOpen ? "is-open" : "")}><LockKeyhole size={14}/>{work.audioScriptsOpen ? "Доступ после сдачи" : "Скрипты закрыты"}</span></div>
    <div className="audio-access-row"><button className="btn secondary" disabled={busy || !work.audioScripts?.length} onClick={toggle}><Eye size={16}/>{work.audioScriptsOpen ? "Закрыть скрипт ученикам" : "Открыть скрипт ученикам"}</button>
      <small className="muted">Текст доступен только после открытия результатов и последней разрешённой попытки.</small></div>
    <label className="audio-upload">Дополнить разбор из JSON<input type="file" accept=".json,application/json" disabled={busy} aria-label="Дополнить разбор из JSON" onChange={async e=>{
      const input=e.target,file=input.files[0];if(!file)return
      setBusy(true);setError("")
      try{if(file.size>2*1024*1024)throw Error("JSON больше 2 МБ.");const result=await api(`works/${work.id}/listening-review`,"PATCH",{text:await file.text()});await refresh();say("Данные разбора дополнены. Ответы и баллы сохранены.");if(result.warnings?.length)setError(result.warnings.join(" "))}
      catch(err){setError(err.message)}finally{setBusy(false);input.value=""}
    }}/></label>
    {all.map(number=><Script key={number} {...{work,number,refresh,say}} present={numbers.includes(number)} />)}
    <ErrorLine error={error}/>
    <div className="audio-actions"><label className="audio-upload">Добавить записи<input type="file" multiple accept=".mp3,.m4a,.wav,audio/*" disabled={busy} aria-label={"Добавить записи: " + work.title} onChange={upload}/></label>
      <button className="btn secondary" disabled={busy || all.length>=20} onClick={()=>setExtra([...extra,Math.max(0,...all)+1])}>Добавить скрипт без аудио</button></div>
    <small className="muted">Аудио получает следующий номер по порядку. Скрипты из JSON привязываются к этим номерам автоматически.</small>
  </article>
}
function AudioPage() {
  const [data,setData]=useState(null),[error,setError]=useState(""),[note,say]=useState("")
  async function refresh() {const [works,ready]=await Promise.all([api("works"),api("audio")]);setData({works:works.works.filter(w=>!w.demo),ready:ready.works})}
  useEffect(()=>{refresh().catch(e=>setError(e.message))},[])
  return <main id="audio-page"><div className="audio-heading"><Headphones size={26}/><div><h1>Аудирование</h1><p className="muted">Записи и дословные скрипты к заданиям</p></div></div>
    <p className="audio-intro">Импортируйте JSON со скриптами, затем добавьте записи в порядке их номеров. <a href="/import.html">Импортировать тест</a></p>
    <p id="note" role="status">{note}</p><ErrorLine error={error}/>
    {!data && !error && <p>Загружаю работы…</p>}
    {data && <div id="list">{data.works.length ? data.works.map(work=><Work key={work.id} {...{work,refresh,say}} numbers={data.ready[work.id] || []}/>) : <p>Пока нет ни одной своей работы.</p>}</div>}
  </main>
}
createRoot(document.getElementById("audio-root")).render(<AudioPage />)
