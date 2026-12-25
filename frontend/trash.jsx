import {controlLabel} from "./control-policy"
import React,{useState} from "react"
import {api,useRequest,Modal,ErrorLine,Loading,questionsN,studentsN,notify} from "./ui"
import {Trash2,RotateCcw} from "lucide-react"
const actions={control_changed:"Изменён режим контроля",work_deleted:"Работа перемещена в корзину",work_restored:"Работа восстановлена",work_purged:"Работа удалена навсегда",audio_deleted:"Аудио сохранено в корзине",script_deleted:"Скрипт сохранён в корзине",audio_restored:"Аудио восстановлено",script_restored:"Скрипт восстановлен"}
export default function Trash(){
 const {data,error,refresh}=useRequest(()=>api("trash"),7000,"trash")
 const [purge,setPurge]=useState(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[failure,setFailure]=useState("")
 async function perform(path,body={}){
  setBusy(true);setFailure("")
  try{await api(path,"POST",body);setPurge(null);refresh();notify("Готово")}
  catch(e){setFailure(e.message)}finally{setBusy(false)}
 }
 return <section className="trash-page stack">
  <div className="row spread"><h1><Trash2 size={25}/> Корзина</h1></div>
  <p className="muted">Корзина не очищается автоматически. Работы здесь скрыты от учеников; прошлые оценки остаются в отчётах, динамике знаний, журнале и истории ДЗ.</p>
  <ErrorLine error={error||failure}/>{!data&&!error&&<Loading/>}
  {data&&<>
   <h2>Работы · {data.works.length}</h2>
   {!data.works.length&&<p className="muted">В корзине нет работ.</p>}
   {data.works.map(work=><article key={work.id} className="surface pad trash-row">
    <div><h3>{work.title}</h3><p className="muted">{questionsN(work.questions)} · {studentsN(work.students)} · аудио: {work.audioCount} · скриптов: {work.scriptCount}</p><small className="muted">В корзине с {new Date(work.deletedAt).toLocaleString("ru-RU")}</small></div>
    <div className="row trash-actions"><button className="btn secondary" disabled={busy} onClick={()=>perform(`trash/${work.id}/restore`)}><RotateCcw size={16}/>Восстановить</button><button className="text-btn red" disabled={busy} onClick={()=>{setConfirmed(false);setFailure("");setPurge(work)}}>Удалить навсегда</button></div>
   </article>)}
   <h2>Удалённые аудио и скрипты · {data.media.length}</h2>
   <p className="muted">Восстановление возвращает материал на прежний номер. Занятый номер не перезаписывается. Восстановленный скрипт закрыт для учеников.</p>
   {data.media.map(item=><article key={item.id} className="surface pad trash-row">
    <div><h3>{item.title}</h3><p className="muted">{item.kind==="audio"?"Аудио":"Скрипт"} · запись {item.number || "старая"} · {new Date(item.created).toLocaleString("ru-RU")}</p>{item.workTrashed&&<small>Сначала восстановите работу.</small>}</div>
    <button className="btn secondary" disabled={busy||item.workTrashed} onClick={()=>perform(`trash/media/${item.id}/restore`)}>Восстановить материал</button>
   </article>)}
   <h2>Журнал действий</h2>
   {data.events.map(event=><article key={event.id} className="trash-event"><strong>{actions[event.action]||event.action} · {event.title}</strong>{event.details&&<small className="muted">{controlLabel(event.details.before)} → {controlLabel(event.details.after)} · выполняли: {event.details.working} · сдали: {event.details.submitted}</small>}<small className="muted">{new Date(event.created).toLocaleString("ru-RU")} · {event.actor}{event.number!==undefined?" · запись "+event.number:""}</small></article>)}
  </>}
  {purge&&<Modal title="Удалить работу навсегда?" close={()=>{if(!busy)setPurge(null)}}>
   <h3>{purge.title}</h3><p>{questionsN(purge.questions)} · {studentsN(purge.students)}</p>
   <p>Безвозвратно удалятся вопросы, результаты этой работы, аудио, скрипты и копии её удалённых материалов. Это действие нельзя отменить. Файлы pulse_before_*.sqlite3 в data не затрагиваются.</p>
   <label className="row trash-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Подтверждаю окончательное удаление этой работы</label>
   <ErrorLine error={failure}/><div className="row trash-actions"><button className="btn secondary" disabled={busy} onClick={()=>setPurge(null)}>Отмена</button><button className="btn danger" disabled={busy||!confirmed} onClick={()=>perform(`trash/${purge.id}/purge`,{title:purge.title,questions:purge.questions,students:purge.students,confirm:true})}>Удалить навсегда</button></div>
  </Modal>}
 </section>
}
