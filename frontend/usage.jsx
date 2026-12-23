import React from "react"
import { api } from "./ui"

function PulseUsagePanel({lesson}){
 const h=React.createElement;
 const {guard:g,provider,state,usage}=lesson.status;
 const [history,setHistory]=React.useState(null),[working,setWorking]=React.useState(false);
 const [message,say]=React.useState(''),[switched,switchNote]=React.useState(false);
 const [help,setHelp]=React.useState(false);
 const dialog=React.useRef(null);
 const num=n=>n.toLocaleString("ru-RU");
 const plural=n=>({one:"полный урок",few:"полных урока",many:"полных уроков"})[new Intl.PluralRules("ru").select(n)]||"полных уроков";
 const size=n=>n<1000000?num(Math.ceil(n/1000))+" КБ":num(Math.round(n/10000)/100)+" МБ";
 const date=t=>new Date(t).toLocaleString("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
 const btn=(label,fn,cls="",extra={})=>h("button",{className:"ng-btn "+cls,type:"button",disabled:working||lesson.busy,onClick:fn,...extra},label);
 const line=(...parts)=>h("div",{className:"ng-line"},...parts);
 const canSwitch=provider==="ngrok"&&["ready","reconnecting"].includes(state)&&g.run;
 async function perform(action,payload={}){
  if(working)return;
  setWorking(true);say("");
  try{
   const r=await api("tunnel/"+action,"POST",payload);
   if(action==="history"){
    setHistory(r);
    if(!dialog.current.open)dialog.current.showModal();
    dialog.current.scrollTop=0;
   }else{
    if(action==="switch-cloudflare")switchNote(true);
    await lesson.update()
   }
  }catch(e){say(e.message||"Не удалось выполнить действие. Проверьте соединение.")}
  finally{setWorking(false)}
 }
 function change(){
  if(confirm("Отключить ngrok для всех работ и запустить Cloudflare?\n\nСначала попросите учеников дождаться сохранения ответов. Неотправленные изменения могут потеряться. Старые ссылки отключатся. После подключения разошлите новые через «Пригласить». Тест останется активным.")){
   perform("switch-cloudflare",{confirm:true,run:g.run})
  }
 }
 const resource=x=>x==="requests"?"запросы":"трафик";
 const warning=g.warning?(g.warning===100?"По оценке лимит исчерпан":"Использовано не менее "+g.warning+"% лимита")+" · "+resource(g.resource)+". "+(g.warning>=95?"До следующего теста проверьте остаток в ngrok. Рассмотрите переход на Cloudflare.":g.warning>=85?"Проверьте остаток перед уроком.":"Следите за расходом до конца месяца."):"";
 const row=(label,val,meta)=>h("div",{className:"ng-figure"},h("span",null,label),h("b",null,val),h("span",null,meta));
 const detail=item=>{
  const count=item.actors.filter(x=>!x.common).length;
  const kind={done:"Завершён",switch:"Переход на Cloudflare",error:"Ошибка связи",live:"Сейчас",interrupted:"Прерван"}[item.state];
  return h("details",{className:"ng-run",key:item.number,open:item.state==="live"?true:undefined},
   h("summary",null,h("b",null,date(item.start)+(item.end?" — "+date(item.end):"")),h("span",null,kind),
    h("div",null,"Участников · "+count+"   /   Запросов · "+num(item.requests)+"   /   "+size(item.bytes))),
   h("div",{className:"ng-person ng-head"},h("span",null,"Ученик"),h("span",null,"Запросы"),h("span",null,"Трафик")),
   item.actors.map((p,i)=>h("div",{className:"ng-person",key:i},h("span",null,p.name),h("b",null,num(p.requests)),h("span",null,size(p.bytes)))),
   h("small",null,item.saves?"Отправок с ответами · "+item.saves:"Без сохранения ответов. В прогноз не входит."))
 };
 return h("div",{className:"ng-panel"},
   warning&&h("div",{role:"alert",className:"ng-alert"+(g.warning>=95?" ng-high":"")},warning),
   g.available&&h("div",{className:"ng-figures"},
    row("Остаток на месяц",num(g.left)+" запр.",size(g.leftBytes)+" трафика"),
    row("Прогноз до конца месяца",g.lessons==null?"Собираем данные":"≈ "+num(g.lessons)+" "+plural(g.lessons),
     usage.incomplete?"Часть данных недоступна":g.lessons==null?"Нужно 2 завершённых урока с ответами · "+g.samples+" из 2":"По последним урокам · "+g.samples+". Ограничение — "+resource(g.limitedBy)),
    row("Текущий урок",g.run&&g.current?num(g.current[0])+" запр.":g.run?"Ждём подключения":"ngrok выключен",
     g.run&&g.current?size(g.current[1])+"   /   Участников · "+g.current[2]:"Данные только для ngrok")),
   line(
    btn([h("i",{key:"dot","aria-hidden":true}),"Экономия "+(g.eco?"включена":"выключена")],()=>perform("economy",{enabled:!g.eco}),"ng-toggle",{role:"switch","aria-checked":g.eco}),
    btn("Уроки и ученики",()=>perform("history"),"ng-history"),
    btn("Как считаем?",()=>setHelp(!help),"ng-help",{"aria-expanded":help}),
    canSwitch&&btn("Перейти на Cloudflare",change,"ng-cloud")),
   g.eco&&h("small",null,"Быстрые ответы отправляются вместе. При сдаче — сразу. Настройка применяется при следующей связи ученика с сервером."),
   help&&h("div",{className:"ng-tip"},"Урок — одно подключение ngrok. Прогноз делит остатки запросов и трафика на средние расходы последних 10 завершённых уроков с ответами и берёт меньший результат. Переключения и обрывы исключены. ",
    g.avg!=null?"В среднем за урок · "+num(g.avg)+" запр. и "+size(g.avgBytes)+". ":"",
    "При экономии изменения отправляются после паузы в 1,5 с или примерно каждые 4 с при непрерывном вводе. В простое связь проверяется раз в 2 минуты, после сдачи — раз в 5 минут. На мониторе изменения могут появиться позже."),
   switched&&provider==="cloudflare"&&state==="ready"&&h("div",{className:"ng-tip",role:"status"},"Cloudflare подключён. Откройте «Пригласить» в каждой нужной работе и отправьте новую ссылку. Для личного кабинета обновите ссылку отдельно."),
   working&&h("small",{role:"status"},"Выполняю…"),message&&h("div",{className:"ng-alert",role:"alert"},message),
   h("dialog",{ref:dialog,className:"ng-dialog","aria-label":"Расход по урокам",onClose:()=>{setHistory(null);say("")}},
    h("div",{className:"ng-title"},h("h2",null,"Уроки и ученики"),btn("Закрыть",()=>dialog.current.close())),
    h("div",{className:"ng-scroll"},
     h("p",null,"Откройте урок, чтобы увидеть расход по ученикам. В общие запросы входят загрузка страниц, проверки связи и обращения до входа. Гость учитывается отдельно в каждом тесте."),
     line(btn("Обновить",()=>perform("history")),history?.more?btn("Более ранние",()=>perform("history",{before:history.more})):null),
     message&&h("div",{className:"ng-alert"},message),
     history?.items.length?history.items.map(detail):h("p",null,"Новые уроки появятся здесь после первых запросов через ngrok. История ведётся с установки обновления."))))
}

export function pulse251Usage(usage,lesson){
 const h=React.createElement;
 const {month,requests,bodyBytes,requestLimit,byteLimit,incomplete}=usage;
 const mb=n=>(n/1000000).toLocaleString("ru-RU",{maximumFractionDigits:1});
 const pct=(n,limit)=>Math.min(100,Math.max(0,n/limit*100));
 const metric=(label,value,limit,format)=>h("div",null,
   h("div",{className:"usage-line"},h("span",null,label),h("b",null,format(value)+" / "+format(limit))),
   h("div",{className:"usage-track"},h("div",{className:pct(value,limit)>=70?"usage-warn":"",style:{width:pct(value,limit)+"%"}})));
 return h("section",{className:"usage-meter","aria-label":"Расход ngrok"},
   h("div",{className:"usage-head"},h("strong",null,"Расход ngrok · "+month+" (UTC)"),h("a",{href:"https://dashboard.ngrok.com/",target:"_blank",rel:"noreferrer",className:"text-btn"},"Личный кабинет ngrok")),
   requests==null||bodyBytes==null?h("small",null,"Локальный счётчик временно недоступен."):h("div",{className:"usage-grid"},
     metric("Запросы",requests,requestLimit,n=>n.toLocaleString("ru-RU")),
     metric("Ответы сервера",bodyBytes,byteLimit,n=>mb(n)+" МБ")),
   lesson?.status.guard&&h(PulseUsagePanel,{lesson}),
   h("small",null,"Оценка только для этой копии. Без заголовков, других туннелей и запросов, отклонённых ngrok. Точный остаток — в кабинете ngrok.",incomplete?" Некоторые данные счётчика могли не сохраниться.":""));
}
