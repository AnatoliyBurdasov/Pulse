import React,{useEffect,useMemo,useState} from "react"
import {api} from "./ui"
import {VocabularyText} from "./vocabulary.jsx"
import {AudioMistakes} from "./audio-mistakes.jsx"

export function occurrences(text,phrase) {
  const matches=[]
  if(phrase)for(let i=text.indexOf(phrase);i!==-1;i=text.indexOf(phrase,i+phrase.length))matches.push(i)
  return matches
}
function belongs(q,number){
  if(q.evidence)return q.evidence.audioScriptNumber===number
  const match=/^Recordings?\s+(\d+)(?:[–-](\d+))?/i.exec(q.instruction||"")
  return !match || number>=Number(match[1]) && number<=Number(match[2]||match[1])
}
export function ListeningReview({script,work,number,refresh,say}){
  const [mode,setMode]=useState(""),[chosen,setChosen]=useState(null),[phrase,setPhrase]=useState(""),[occ,setOcc]=useState(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[editHide,setEditHide]=useState(false),[hideDraft,setHideDraft]=useState("")
  const [revision,setRevision]=useState(0)
  const questions=work.questions.map((q,index)=>({q,index})).filter(({q})=>belongs(q,number))
  const matches=useMemo(()=>occurrences(script.text,phrase),[script.text,phrase])
  const valid=occ!==null?(occ<matches.length?occ:null):matches.length===1?0:null
  const range=valid===null?null:[matches[valid],matches[valid]+phrase.length]
  const terms=[...(script.hideWords?.verbs||[]),...(script.hideWords?.keywords||[])]
  useEffect(()=>{if(mode==="keywords"&&!terms.length)setMode("")},[terms.length,mode])
  const select=(index,q)=>{setMode("");setChosen(index);setPhrase(q.evidence?.phrase||"");setOcc(q.evidence?.occurrence??null);setError("")}
  async function save(evidence){
    setBusy(true);setError("")
    try{await api(`works/${work.id}/listening-review`,"PATCH",{questionIndex:chosen,evidence});await refresh();say("Фраза ответа сохранена.")}
    catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <div className="listening-review-split"><div className="stack listening-review">
    <div className="row review-actions">
      <button type="button" className="btn secondary" onClick={()=>{setMode(mode?"":"manual");setRevision(v=>v+1)}}>Скрыть слова</button>
      {mode&&<>
        <button type="button" className="btn secondary" disabled={!terms.length} title={!terms.length?"Добавьте verbs и keywords в hideWords.":""} aria-pressed={mode==="keywords"} onClick={()=>setMode("keywords")}>Глаголы и ключевые слова</button>
        <button type="button" className="btn secondary" aria-pressed={mode==="fifth"} onClick={()=>setMode("fifth")}>Каждое пятое слово</button>
        <button type="button" className="btn secondary" aria-pressed={mode==="manual"} onClick={()=>setMode("manual")}>Вручную</button>
        <button type="button" className="btn secondary" onClick={()=>{setMode("");setRevision(v=>v+1)}}>Показать все</button>
      </>}
      <button type="button" className="text-btn" onClick={()=>{setHideDraft(JSON.stringify(script.hideWords||{verbs:[],keywords:[]},null,2));setEditHide(!editHide)}}>Редактировать слова для скрытия</button>
    </div>
    {mode&&!terms.length&&<small>Глаголы и ключевые слова не добавлены. Доступны остальные режимы.</small>}
    {editHide&&<div className="stack"><textarea aria-label="hideWords JSON" rows={5} value={hideDraft} onChange={e=>setHideDraft(e.target.value)}/><button className="btn secondary" disabled={busy} onClick={async()=>{try{setBusy(true);setError("");await api(`works/${work.id}/audio-scripts`,"PATCH",{number,hideWords:JSON.parse(hideDraft)});await refresh();setEditHide(false)}catch(e){setError(e.message)}finally{setBusy(false)}}}>Сохранить слова</button></div>}
    <div className="stack review-questions">
      <label>Где был ответ<select value={chosen===null?"":chosen} onChange={e=>{if(e.target.value===""){setChosen(null);setPhrase("");setOcc(null);return}const index=Number(e.target.value);select(index,work.questions[index])}}>
        <option value="">Выберите вопрос</option>{questions.map(({q,index})=><option key={index} value={index}>{index+1}. {q.prompt}</option>)}
      </select></label>
      {chosen!==null&&<>
        <label>Дословная фраза<textarea rows={2} value={phrase} onChange={e=>{setPhrase(e.target.value);setOcc(null)}}/></label>
        <button type="button" className="text-btn" onMouseDown={e=>e.preventDefault()} onClick={()=>{const selected=window.getSelection();const value=selected?.toString();if(value&&script.text.includes(value)){setPhrase(value);setOcc(null)}else setError("Выделите точную фразу в скрипте.")}}>Взять выделенный текст</button>
        {phrase&&!matches.length&&<p role="alert">Фраза не найдена в тексте записи. Исправьте её — подсветки нет.</p>}
        {matches.length>1&&<label>Выберите место<select value={occ??""} onChange={e=>setOcc(e.target.value===""?null:Number(e.target.value))}><option value="">Выберите совпадение</option>{matches.map((start,i)=><option key={i} value={i}>{i+1}. …{script.text.slice(Math.max(0,start-35),start+phrase.length+35)}…</option>)}</select></label>}
        <div className="row review-actions"><button className="btn primary" disabled={busy||!phrase.trim()||valid===null} onClick={()=>save({audioScriptNumber:number,phrase,...(matches.length>1?{occurrence:valid}:{})})}>Сохранить фразу</button><button className="btn secondary" disabled={busy} onClick={()=>{save(null);setPhrase("");setOcc(null)}}>Удалить фразу</button></div>
      </>}
    </div>
    {error&&<p role="alert">{error}</p>}
    <VocabularyText key={revision} script={script} className="audio-script-text audio-script-large" hideMode={mode} hideTerms={terms} evidenceRange={chosen===null?null:range}/>
  </div>
  <AudioMistakes wid={work.id} questions={questions} chosen={chosen} show={select}/>
  </div>
}
