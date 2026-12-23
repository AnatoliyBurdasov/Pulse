import React from "react"
import { api, Modal, ErrorLine } from "./ui"

export function PulseFinishDialog({work,perform,close}){
 const h=React.createElement;
 const [info,load]=React.useState(null),[busy,lock]=React.useState(false),[error,fail]=React.useState("");
 const [complete,setComplete]=React.useState(false),[publish,setPublish]=React.useState(false),[practice,setPractice]=React.useState(true);
 React.useEffect(()=>{
   let active=true;
   api("works/"+work.id+"/finish").then(r=>{
     if(!active)return;
     setComplete(!r.closed && r.unfinished>0);
     setPublish(r.publish);setPractice(r.practice||!r.publish);load(r);
   }).catch(e=>{if(active)fail(e.message)});
   return ()=>{active=false};
 },[work.id]);
 const closed=info?info.closed:work.status==="closed";
 function option(field,label,note,value,set,disabled=false){
   return h("label",{className:"pf-choice"+(disabled?" pf-muted":"")},
    h("input",{type:"checkbox",name:field,checked:value,disabled:busy||disabled,onChange:e=>set(e.target.checked)}),
    h("span",null,h("strong",null,label),h("small",null,note)));
 }
 async function save(){
   if(!info||busy)return;
   lock(true);fail("");
   try{await perform({version:info.version,complete,publish,practice:publish&&practice})}
   catch(e){fail(e.message);lock(false)}
 }
 return h(Modal,{title:closed?"Публикация результатов":"Завершить работу?",cls:"pf-modal",close:()=>{if(!busy)close()}},
   h("div",{className:"pf-body"},
    !info&&!error&&h("span",{role:"status"},"Проверяю сохранённые ответы…"),
    info&&h(React.Fragment,null,
     h("div",{className:"pf-stats"},h("b",null,"Сдали · "+info.submitted),h("b",null,"Не сдали · "+(info.unfinished+info.homework))),
     !closed&&h("p",null,"После завершения новые ответы не принимаются. Дождитесь сохранения последних изменений."),
     h("div",{className:"pf-options"},
      option("complete","Завершить попытки автоматически",!info.unfinished?"Нет незавершённых попыток на уроке.":complete?
        "Пропуски получат 0 баллов. Частичные баллы сохранятся по правилам задания. Ответы для ручной проверки останутся без оценки.":
        "Сохранённые ответы останутся в журнале без сдачи и результата.",complete,setComplete,!info.unfinished),
      option("publish","Опубликовать результаты","После сдачи ученики увидят баллы, ключи и комментарии в тесте и в привязанном кабинете.",publish,setPublish),
      option("practice","Открыть работу над ошибками",publish?"У каждого ученика будет своя тренировка по ошибкам и частично верным ответам. Баллы за тест сохранятся.":"Сначала откройте результаты.",publish&&practice,setPractice,!publish)),
     (info.empty>0&&complete||info.guests>0&&publish||info.homework>0||!publish&&info.publish)&&h("div",{className:"pf-note",role:"status"},
       info.empty>0&&complete&&h("div",null,"Попыток без ответов · "+info.empty+". При автосдаче за них будет 0 баллов."),
       info.guests>0&&publish&&h("div",null,"Без привязки к профилю · "+info.guests+". Гости увидят результат в тесте. Чтобы он появился в кабинете, привяжите попытку к ученику."),
       info.homework>0&&h("div",null,"Незавершённых домашних заданий · "+info.homework+". Приём остановится без автосдачи."),
       !publish&&info.publish&&h("div",null,"Уже открытые результаты тоже будут скрыты при следующем обновлении страницы."))),
    h(ErrorLine,{error}),
    h("div",{className:"row end"},h("button",{className:"btn secondary",disabled:busy,onClick:close},"Отмена"),
      h("button",{className:"btn primary",disabled:busy||!info,onClick:save},busy?"Сохраняю…":closed?"Сохранить":"Завершить"))))
}
