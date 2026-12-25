// Read-only views of teacher works. Never rewrite a work's type, dates or results.
const {kindOf}=require('./kinds')
const typeTabs=[['all','Все'],['test','Тесты'],['homework','Домашние задания'],['class','Работа на уроке'],['training','Тренировки'],['listening','Аудирование'],['none','Без типа']]
const statuses=['all','active','draft','closed']
const activeWorks=works=>works.filter(w=>!w.trashedAt)
const hasAudio=w=>w.hasAudio===true || (Array.isArray(w.audio)&&w.audio.length>0)
const hasListening=w=>hasAudio(w)||(Array.isArray(w.audioScripts)&&w.audioScripts.length>0)
const ofType=(works,type)=>activeWorks(works).filter(w=>type==='all'||(type==='listening'?hasListening(w):(kindOf(w)||'none')===type))
const visibleTabs=(works,selected)=>typeTabs.filter(([key])=>key==='all'||key===selected||ofType(works,key).length>0)
function restoreFilters(works,storage){
 let value
 try{value=JSON.parse((storage??globalThis.localStorage)?.getItem('pulse-work-filters')||'null')}catch{}
 const kind=typeTabs.some(([key])=>key===value?.kind)&&ofType(works,value.kind).length?value.kind:'all'
 return {kind,status:statuses.includes(value?.status)?value.status:'all'}
}
function rememberFilters(value,storage){
 try{(storage??globalThis.localStorage)?.setItem('pulse-work-filters',JSON.stringify(value))}catch{}
}
const modified=w=>Date.parse(w.updatedAt)||0
function groupWorks(works,now=new Date()){
 const today=new Date(now);today.setHours(0,0,0,0)
 const week=new Date(today);week.setDate(week.getDate()-(week.getDay()+6)%7)
 const groups=[['active','Сейчас идут'],['today','Сегодня'],['week','На этой неделе'],['earlier','Раньше']].map(([id,title])=>({id,title,works:[]}))
 for(const w of activeWorks(works).slice().sort((a,b)=>modified(b)-modified(a))){
  const time=modified(w)
  groups[w.status==='active'?0:time>=today.getTime()?1:time>=week.getTime()?2:3].works.push(w)
 }
 return groups.filter(g=>g.works.length)
}
module.exports={typeTabs,activeWorks,hasAudio,hasListening,ofType,visibleTabs,restoreFilters,rememberFilters,groupWorks}
