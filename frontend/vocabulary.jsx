import React, { useEffect, useMemo, useRef, useState } from "react"
import { analyzeVocabulary, normalize } from "./vocabulary.js"

export function VocabularyText({script, className="",hideMode="",hideTerms=[],evidenceRange=null}) {
  const dictionaryKey=JSON.stringify(script.vocabulary || [])
  const hideKey=JSON.stringify(hideTerms)
  const analysis = useMemo(()=>analyzeVocabulary(script.text,JSON.parse(dictionaryKey)),[script.text,dictionaryKey])
  // Find masking ranges separately: hideWords must never create dictionary entries
  // or replace translated words with an untranslated phrase.
  const maskRanges = useMemo(()=>{
    const terms=JSON.parse(hideKey), keys=new Set(terms.map(normalize))
    const masks=analyzeVocabulary(script.text,terms.map(term=>({term,translation:""})))
    let offset=0
    return masks.chunks.flatMap(chunk=>{
      const start=offset;offset+=chunk.text.length
      return chunk.word && keys.has(normalize(chunk.text)) ? [[start,offset]] : []
    })
  },[script.text,hideKey])
  const [hidden,setHidden]=useState(new Set()), [shown,setShown]=useState(new Set())
  const root=useRef(null), pop=useRef(null), anchor=useRef(null)
  const [pos,setPos]=useState({left:0,top:0})
  useEffect(()=>{setHidden(new Set());setShown(new Set());setSelected(null)},[hideMode,script.text,hideKey])
  let cursor=0,wordCount=0
  const ranges=analysis.chunks.map(chunk=>{const start=cursor;cursor+=chunk.text.length;const from=wordCount; if(chunk.word)wordCount+=chunk.text.split(/\s+/).length;return {start,end:cursor,from,to:wordCount}})
  const isHidden=(chunk,i)=>!shown.has(i)&&(hideMode==="manual"?hidden.has(i):hideMode==="fifth"?chunk.word&&Math.floor(ranges[i].to/5)>Math.floor(ranges[i].from/5):hideMode==="keywords"?chunk.word&&maskRanges.some(([start,end])=>start<ranges[i].end && end>ranges[i].start):false)
  const highlight=(chunk,i)=>{
    if(!evidenceRange)return chunk.text
    const {start,end}=ranges[i],a=Math.max(start,evidenceRange[0]),b=Math.min(end,evidenceRange[1])
    if(a>=b)return chunk.text
    return <>{chunk.text.slice(0,a-start)}<mark className="review-evidence">{chunk.text.slice(a-start,b-start)}</mark>{chunk.text.slice(b-start)}</>
  }
  useEffect(()=>{root.current?.querySelector?.("mark.review-evidence")?.scrollIntoView?.({block:"nearest"})},[evidenceRange?.[0],evidenceRange?.[1]])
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
  useEffect(()=>{
    if(!selection||!anchor.current||!pop.current)return
    const place=()=>{
      const a=anchor.current.getBoundingClientRect(),p=pop.current.getBoundingClientRect(),dialog=root.current.closest("dialog"),d=dialog?.getBoundingClientRect()
      const left=Math.max(8,d?.left+8||8),right=Math.min(window.innerWidth-8,d?.right-8||window.innerWidth-8)
      const top=Math.max(8,d?.top+8||8),bottom=Math.min(window.innerHeight-8,d?.bottom-8||window.innerHeight-8)
      setPos({left:Math.max(left,Math.min(a.left,right-p.width)),top:Math.max(top,Math.min(a.bottom+6+p.height<=bottom?a.bottom+6:a.top-p.height-6,bottom-p.height))})
    }
    place();window.addEventListener("resize",place);window.addEventListener("scroll",place,true)
    return()=>{window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true)}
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
  return <div className="pulse-vocab" ref={root}>
    <div className={className+" pulse-vocab-text"}>{analysis.chunks.map((chunk,index)=>chunk.word ?
      <button key={index} type="button" className={"pulse-vocab-word"+(chunk.phrase?" phrase":"")+(selected?.index===index?" selected":"")+(isHidden(chunk,index)?" review-hidden":"")}
        aria-label={isHidden(chunk,index)?"Открыть пропуск":"Перевод: "+chunk.text} aria-pressed={selected?.index===index}
        onClick={e=>{if(isHidden(chunk,index)){setShown(prev=>new Set([...prev,index]));return}if(hideMode==="manual"){setShown(prev=>{const n=new Set(prev);n.delete(index);return n});setHidden(prev=>new Set([...prev,index]));return}anchor.current=e?.currentTarget;setSelected({index});setSpeechError("")}}>{isHidden(chunk,index)?"______":highlight(chunk,index)}</button> : <React.Fragment key={index}>{highlight(chunk,index)}</React.Fragment>)}</div>
    {selection?.word && <div ref={pop} style={pos} className="pulse-vocab-pop" role="region" aria-label="Перевод слова">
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
