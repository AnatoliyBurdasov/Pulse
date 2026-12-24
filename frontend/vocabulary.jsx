import React, { useEffect, useMemo, useState } from "react"
import { analyzeVocabulary, normalize } from "./vocabulary.js"

export function VocabularyText({script, className=""}) {
  const dictionaryKey=JSON.stringify(script.vocabulary || [])
  const analysis = useMemo(()=>analyzeVocabulary(script.text,JSON.parse(dictionaryKey)),[script.text,dictionaryKey])
  const [selected,setSelected]=useState(null), [speechError,setSpeechError]=useState("")
  const selection = selected && analysis.chunks[selected.index]
  useEffect(()=>{window.speechSynthesis?.getVoices()},[])
  useEffect(()=>{setSelected(null);setSpeechError("")},[script.text,dictionaryKey])
  useEffect(()=>{
    if(!selection)return
    const close=e=>{if(e.key==="Escape")setSelected(null)}
    document.addEventListener("keydown",close)
    return ()=>document.removeEventListener("keydown",close)
  },[selection])
  function speak(){
    setSpeechError("")
    if(!window.speechSynthesis || !window.SpeechSynthesisUtterance) {setSpeechError("Браузер не поддерживает озвучивание.");return}
    const voice=window.speechSynthesis.getVoices().filter(v=>v.localService && /^en(?:[-_]|$)/i.test(v.lang)).sort((a,b)=>Number(/^en[-_]US$/i.test(b.lang))-Number(/^en[-_]US$/i.test(a.lang)))[0]
    if(!voice){setSpeechError("Нет доступного локального английского голоса. Проверьте настройки озвучивания устройства.");return}
    const utterance=new window.SpeechSynthesisUtterance(selection.text)
    utterance.voice=voice;utterance.lang=voice.lang
    utterance.onerror=()=>setSpeechError("Не удалось произнести. Попробуйте ещё раз.")
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  }
  return <div className="pulse-vocab">
    <div className={className+" pulse-vocab-text"}>{analysis.chunks.map((chunk,index)=>chunk.word ?
      <button key={index} type="button" className={"pulse-vocab-word"+(chunk.phrase?" phrase":"")+(selected?.index===index?" selected":"")}
        aria-label={"Перевод: "+chunk.text} aria-pressed={selected?.index===index}
        onClick={()=>{setSelected({index});setSpeechError("")}}>{chunk.text}</button> : <React.Fragment key={index}>{chunk.text}</React.Fragment>)}</div>
    {selection?.word && <div className="pulse-vocab-pop" role="region" aria-label="Перевод слова">
      <div className="row spread"><strong>{selection.text}</strong><button type="button" className="text-btn" onClick={()=>setSelected(null)} aria-label="Закрыть перевод">Закрыть</button></div>
      <p role="status">{selection.translation || "Перевод пока не добавлен."}</p>
      <button type="button" className="btn secondary" onClick={speak}>Произнести</button>
      {speechError && <p role="alert">{speechError}</p>}
    </div>}
  </div>
}

export function VocabularyEditor({script,save,cancel,busy}) {
  const analysis=useMemo(()=>analyzeVocabulary(script.text,script.vocabulary),[script.text,script.vocabulary])
  const [draft,setDraft]=useState(()=>JSON.stringify(script.vocabulary || [],null,2)), [error,setError]=useState("")
  function parse(){
    const value=JSON.parse(draft)
    if(!Array.isArray(value))throw Error("Вставьте JSON-массив словаря.")
    return value
  }
  async function submit(){
    try{setError("");await save(parse())}catch(e){setError(e.message)}
  }
  function template(){
    try{const entries=parse();const current=analyzeVocabulary(script.text,entries);setDraft(JSON.stringify([...entries,...current.missingTerms.filter(term=>!entries.some(e=>normalize(e.term)===normalize(term))).map(term=>({term,translation:""}))],null,2));setError("")}catch(e){setError(e.message)}
  }
  return <div className="stack pulse-vocab-editor">
    <p>Без перевода: {analysis.missing} из {analysis.total} слов (включая повторения).</p>
    {analysis.unused.length>0 && <p className="notice">Нет в текущем тексте: {analysis.unused.map(e=>e.term).join(", ")}. Записи сохранены — проверьте их вручную.</p>}
    <label>Словарь JSON (term, translation)<textarea rows={10} value={draft} onChange={e=>setDraft(e.target.value)} disabled={busy}/></label>
    <small className="muted">Вставьте готовый массив из ChatGPT или заполните шаблон. Переводы должны быть непустыми.</small>
    <div className="row audio-actions">
      <button className="btn secondary" type="button" onClick={template} disabled={busy}>Добавить пропущенные слова в шаблон</button>
      <button className="btn primary" type="button" onClick={submit} disabled={busy}>Сохранить словарь</button>
      <button className="btn secondary" type="button" onClick={cancel} disabled={busy}>Отмена</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>
}
