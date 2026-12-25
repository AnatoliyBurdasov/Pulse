// Independent-work control: teacher settings and live board, pupil page observer.
// It never changes marks or answers.
import React from "react"
import {controlConfirmation} from "./control-policy"
import { api, notify, online, isNgrok } from "./ui"
import { pulseAnswerProfile } from "./monitor"

export function pulseSettings({r,config,change}){
 const h=r.createElement,mode=config?.mode||"free";
 const names=[["free","Свободный"],["watch","Контролируемый"],["exam","Экзаменационный"]];
 return h("section",{className:"pc-settings"},
   h("strong",null,"Контроль самостоятельности"),
   h("select",{"aria-label":"Режим контроля",value:mode,onChange:e=>{
      const m=e.target.value;
      change({mode:m,tabs:m!=="free",copy:m!=="free",paste:m!=="free",full:m==="exam",shuffle:false});
   }},names.map(([k,v])=>h("option",{value:k,key:k},v))),
   mode!=="free"&&[["tabs","Отмечать уходы и потерю фокуса"],["copy","Запретить копирование заданий"],["paste","Запретить вставку ответов"],["full","Запросить полный экран и отмечать выход"],["shuffle","Перемешать вопросы и варианты с одним ответом"]].map(([k,v])=>
     h("label",{key:k},h("input",{type:"checkbox",checked:!!config[k],onChange:e=>change({...config,[k]:e.target.checked})}),v,k==="shuffle"&&h("small",null,"Только для новых попыток. У уже вошедших учеников порядок вопросов и вариантов сохранится."))),
   h("small",null,mode==="free"?"Только локальные предупреждения ученику: без ограничений и записи событий.":(mode==="exam"&&config.tabs?"После трёх уходов включится пауза до вашего разрешения. ":"Тест продолжается без паузы. ")+(config.tabs?"Потеря фокуса отмечается отдельно. ":"")+"Результаты можно открыть при завершении работы. Баллы за события не снижаются."));
}

export function PulseControl({w,refresh,select}){
 const h=React.createElement,cfg=w.control,active=w.status==="active",enabled=cfg&&cfg.mode!=="free";
 const [edit,setEdit]=React.useState(false),[draft,configure]=React.useState(cfg),[busy,lock]=React.useState(false),[focus,filter]=React.useState(""),last=React.useRef(null);
 const labels={hidden:"Страница скрыта",back:"Возврат в тест",copy:"Попытка копирования",paste:"Попытка вставки",blur:"Потеря фокуса",pause:"Тест приостановлен",full:"Выход из полного экрана",resume:"Продолжение разрешено",end:"Контроль завершён",policy:"Правила контроля изменены"};
 const students=w.students.filter(s=>!s.demo),rows=students.map(s=>({s,x:w.monitor?.[s.id]||{}}));
 const events=rows.flatMap(({s,x})=>(x.events||[]).map(([t,k,n])=>({s,t,k,n}))).sort((a,b)=>b.t-a.t||b.n-a.n);
 const recent=events.find(e=>!["back","resume","end","policy"].includes(e.k));
 React.useEffect(()=>{
   const key=recent?recent.s.id+"-"+recent.n:"";
   if(active&&recent&&last.current!==null&&key!==last.current)notify(recent.s.name+" · "+labels[recent.k],true);
   last.current=key;
 },[recent?.s.id,recent?.n,active]);
 async function save(s,x){
   if(busy)return;lock(true);
   try{
     if(s)await api("works/"+w.id+"/resume","POST",{id:s.id,cycle:x.exits});
     else {
       const latest=await api("works/"+w.id);
       const confirmation=controlConfirmation(latest);
       if(!confirmation)return;
       await api("works/"+w.id,"PATCH",{control:draft||{mode:"free"},...confirmation});
     }
     setEdit(false);refresh();notify(s?"Продолжение разрешено":"Режим сохранён");
   }catch(e){notify(e.message,true)}finally{lock(false)}
 }
 const duration=ms=>{const t=Math.max(0,Math.floor(ms/1000));return Math.floor(t/60)+":"+String(t%60).padStart(2,"0")};
 const inProgress=({s})=>active&&!s.submittedAt;
 const out=rows.filter(a=>inProgress(a)&&a.x.out).length,paused=rows.filter(a=>inProgress(a)&&a.x.paused).length;
 const inside=rows.filter(a=>inProgress(a)&&!a.x.out&&!a.x.paused&&online(a.s)).length;
 const only=focus?events.filter(e=>e.s.id===focus):events;

 const mode=enabled?(cfg.mode==="exam"?"Экзаменационный":"Контролируемый"):"Свободный";
 return h("section",{className:"pc-board surface"},
   h("div",{className:"row spread pc-flex"},
     h("div",null,h("h2",null,"Контроль самостоятельности ",h("span",null,"Антихитрец")),
       h("small",null,mode+" режим"+(enabled&&!cfg.tabs?" · уходы не отслеживаются":""))),
     h("button",{className:"btn secondary small",onClick:()=>{configure(cfg);setEdit(!edit)}},edit?"Отмена":"Настроить"),
     !!students.length&&enabled&&h("div",{className:"pc-pills"},h("b",null,"Учеников · "+students.length),active&&cfg.tabs&&h("b",null,"В тесте · "+inside),active&&cfg.tabs&&h("b",null,"Вне теста · "+out),!!paused&&h("b",null,"Пауза · "+paused))),
   edit&&h("div",{className:"pc-setup"},h(pulseSettings,{r:React,config:draft,change:configure}),h("button",{className:"btn primary",disabled:busy,onClick:()=>save()},"Сохранить режим")),
   enabled&&!edit&&h(React.Fragment,null,
     !rows.length?h("p",{className:"hint"},"После входа учеников здесь появятся события."):h("div",{className:"pc-grid"},
      h("div",{className:"pc-rows"},rows.map(({s,x})=>{
        const totals=pulseAnswerProfile(w.questions,s).count,n=w.questions.length;
        const status=s.submittedAt?"Сдано":!active?"Завершено":x.paused?"Пауза":x.out?"Вне теста":!online(s)?"Нет связи":cfg.tabs?"В тесте":"В сети";
        const flags=[["copy","Копирование"],["paste","Вставка"],["blur","Фокус"],["full","Полный экран"]].filter(([k])=>x[k]).map(([k,v])=>v+" · "+x[k]);
        const away=(x.away||0)+(x.out?Math.max(0,(s.submittedAt?Date.parse(s.submittedAt):Date.now())-x.out):0);
        return h("div",{key:s.id,className:"pc-row"+(x.paused||x.out?" attention":"")},
         h("div",null,h("button",{className:"pc-person",onClick:()=>select(s)},s.name),h("small",null,(n-totals.blank)+"/"+n+" заданий  ·  ✓ "+totals.correct+"  ·  ✕ "+totals.wrong)),
         h("div",null,h("b",null,status),h("small",null,cfg.tabs?"Выходов · "+(x.exits||0)+"  /  Вне теста · "+duration(away):"Уходы не отслеживаются"),
         !!flags.length&&h("small",{className:"pc-warn"},flags.join("   "))),
         x.paused&&inProgress({s})?h("button",{className:"btn primary small",disabled:busy,onClick:()=>save(s,x)},"Разрешить продолжить"):h("button",{className:"text-btn",onClick:()=>filter(focus===s.id?"":s.id)},focus===s.id?"Все события":"Журнал"));
      })),
      h("div",{className:"pc-log"},h("div",{className:"row spread"},h("b",null,focus?students.find(s=>s.id===focus)?.name:"Журнал событий"),focus&&h("button",{className:"text-btn",onClick:()=>filter("")},"Все")),
       !only.length&&h("small",null,"Пока нет событий"),
       only.map(e=>h("div",{className:"pc-event",key:e.s.id+e.n},h("time",null,new Date(e.t).toLocaleTimeString("ru-RU")),h("span",null,h("b",null,e.s.name)," · ",labels[e.k]))))),
     h("small",{className:"pc-note"},"Подозрительная активность — не доказательство списывания. События помогают выбрать вопросы для устной проверки. Переключение в Zoom или звонок тоже могут скрыть страницу. Оценки не меняются.")));
}
