// Local warnings share the existing watch/exam observer and event protocol.
import { isNgrok } from "./ui"

export function usePulseControl(React,endpoint,view,valid,refresh){
 const {student:s,work:w}=view;
 const cfg=w.control||{mode:"free"}, controlled=cfg.mode!=="free", active=!!(valid&&w.status==="active"&&!s.submittedAt);
 const [screenNeeded,setScreenNeeded]=React.useState(false),screenRequest=React.useRef(null);
 const channel=React.useRef(null),retry=React.useRef(refresh),seen=React.useRef({id:s.id,startedAt:s.startedAt,revision:w.controlRevision||0}),latest=React.useRef(null);
 latest.current={active,full:controlled&&cfg.full};
 retry.current=refresh;
 React.useEffect(()=>{
   if(!active)return;
   const revision=w.controlRevision||0;
   const key="pulse-events-"+s.id+"-"+(s.homeworkAttempt||0)+(revision?"-r"+revision:"");
   let state=w.controlState||{paused:false,seq:0}, closed=false, busy=false, away=!!state.out, blurTimer, retryTimer, syncTimer, full=!!document.fullscreenElement;
   const warningKey="pulse-warnings-"+s.id+"-"+(s.homeworkAttempt||0)+"-"+(s.startedAt||"");
   let saved={count:0,last:{},started:false};
   try{const value=JSON.parse(sessionStorage.getItem(warningKey));if(value&&Number.isSafeInteger(value.count)&&value.count>=0)saved={...saved,...value}}catch{}
   let ready=!!saved.started, warning=null, showTimer, focusBefore=null, selectionBefore=null;
   const intro="Режим «Антихитрец» активирован! Переводчики, ИИ и помощь зала запрещены. Большой Глаз преподавателя следит за вами! Ошибаться разрешено, мухлевать — нет!";
   const headings=[
     "👀 Опа! Что это мы тут делаем? Большой Глаз всё заметил!",
     "🤨 Опять? Кажется, кто-то проходит тест на хитрость, а не на английский.",
     "👁️ Большой Глаз начинает подозревать, что у нас появился тайный отличник.",
     "🚨 Миссия «Обхитрить преподавателя» провалена. Возвращаемся к английскому!",
     "💀 Поздравляем! Вы разблокировали секретное достижение «Агент 007». Осталось только выучить английский."
   ];
   const phrases={
     copy:["👁️ Копируем знания в голову, а не текст в ChatGPT!","👁️ Текст отправился в буфер, а знания — в голову? Большой Глаз проверит!","🧠 Копировать легко. А теперь попробуем запомнить!"],
     cut:["✂️ Ножницы убрали! Мы здесь английский учим, а не аппликации делаем.","✂️ Это тест по английскому, а не кружок кройки и шитья!","👁️ Текст исчез, но Большой Глаз всё видел!"],
     paste:["👀 Опа! А откуда у нас такой внезапный прилив знаний?","🧐 Ответ прибыл спецдоставкой? Попробуем своими словами!","👀 Буфер обмена сегодня отличник. А вы?"],
     drop:["🧐 Хитрый манёвр! Но Большой Глаз не проведёшь.","🧐 Ответ заехал мышкой? Большой Глаз заметил пассажира!","👁️ Перетащить текст проще, чем выучить правило. Но правило полезнее!"],
     context:["👁️ Правая кнопка мыши не откроет портал к правильным ответам!","👀 Секретного пункта „Получить пятёрку“ здесь нет!","👁️ Меню открыли. Осталось открыть свои знания!"],
     print:["🖨️ Решили издать тест отдельным тиражом? Не сегодня!","🖨️ Типография подождёт — сначала решим задания!","👁️ Бумажную копию задумали? Большой Глаз уже читает тираж!"],
     away:["👀 Куда собрались? ChatGPT соскучился? Возвращаемся к заданию!","👀 Прогулка по вкладкам окончена. Английский ждёт!","🧐 Секретная встреча в соседней вкладке? Возвращаемся к своим знаниям!"]
   };
   function remember(){try{sessionStorage.setItem(warningKey,JSON.stringify(saved))}catch{}}
   function warn(kind){
     const replaceContext=warning?.kind==="context"&&["copy","cut","paste"].includes(kind);
     if(!ready||state.paused||(warning&&!replaceContext&&kind!=="away"&&kind!=="print"))return;
     const options=phrases[kind].map((text,i)=>({text,i})).filter(x=>x.i!==saved.last[kind]);
     const choice=options[Math.floor(Math.random()*options.length)];
     if(!replaceContext)saved.count++;
     saved.last[kind]=choice.i;remember();
     warning={kind,head:headings[Math.min(saved.count,5)-1],text:choice.text};
     // Finish native input and React's answer update before moving focus.
     clearTimeout(showTimer);showTimer=setTimeout(paint,0);
   }
   const listeners=[], exam=cfg.mode==="exam";
   const on=(obj,name,fn)=>{obj.addEventListener(name,fn,true);listeners.push(()=>obj.removeEventListener(name,fn,true))};
   const dlg=document.createElement("dialog"),title=document.createElement("h2"),info=document.createElement("p"),btn=document.createElement("button"),note=document.createElement("small");
   dlg.className="pc-dialog";dlg.setAttribute("aria-labelledby","pc-title");title.id="pc-title";
   btn.className="btn primary";btn.type="button";dlg.append(title,info,note,btn);document.body.append(dlg);
   const signal=document.createElement("div");signal.className="pc-toast";signal.setAttribute("role","status");signal.hidden=true;document.body.append(signal);
   let hide;
   function toast(msg){signal.hidden=false;signal.textContent=msg;clearTimeout(hide);hide=setTimeout(()=>signal.hidden=true,3800)}
   function modal(head,msg,action,hint=""){
     title.textContent=head;info.textContent=msg;note.textContent=hint;btn.hidden=!action;btn.textContent=action||"";
     if(!dlg.open){
       focusBefore=document.activeElement;
       selectionBefore=typeof focusBefore?.selectionStart==="number"?[focusBefore.selectionStart,focusBefore.selectionEnd]:null;
       dlg.showModal();
     }
   }
   on(dlg,"cancel",e=>e.preventDefault());
   const supports=controlled&&cfg.full&&typeof document.documentElement.requestFullscreen==="function";
   function screen(){
     if(supports&&!document.fullscreenElement){
       const denied=()=>{if(!closed)setScreenNeeded(true)};
       try{Promise.resolve(document.documentElement.requestFullscreen()).then(()=>{if(!closed)setScreenNeeded(!document.fullscreenElement)},denied)}catch{denied()}
     }
   }
   screenRequest.current=screen;
   if(!supports)setScreenNeeded(false);
   function paint(){
     if(state.paused){
       modal("Тест на паузе","Страница была скрыта три раза. Попросите преподавателя разрешить продолжение.",null,"Ответы остаются в тесте. Окно закроется автоматически.");
     }else if(!ready){
       modal(controlled?(exam?"Экзаменационный режим":"Контролируемый режим"):"Антихитрец",
         [intro,cfg.tabs?"Преподаватель увидит уходы со страницы и потерю фокуса.":"",exam&&cfg.tabs?"После трёх уходов тест приостановится.":"",
          cfg.copy?"Копирование заданий отключено.":"",cfg.paste?"Вставка ответов отключена.":"",supports?"Будет запрошен полный экран. Выход фиксируется.":"",cfg.shuffle?"Порядок заданий индивидуальный.":""].filter(Boolean).join(" "),
          controlled?"Закрыть и начать":"Закрыть","Баллы за эти события не снижаются.");
     }else if(warning){
       modal(warning.head,warning.text,"Закрыть",exam&&warning.kind==="away"?"Предупреждение "+Math.min(3,state.cycle||1)+" из 3":"");
     }else if(dlg.open)dlg.close();
   }
   btn.onclick=()=>{if(!state.paused){
     const starting=!ready;
     ready=true;saved.started=true;remember();warning=null;paint();
     if(focusBefore?.isConnected){focusBefore.focus({preventScroll:true});if(selectionBefore)focusBefore.setSelectionRange?.(...selectionBefore)}
     if(starting)screen();
   }};
   function receive(next){
     if(!next||closed||next.seq<state.seq)return;
     const resumed=state.paused&&!next.paused;
     state=next;
     if(state.paused)warning=null;
     if(resumed){warning=null;ready=true;toast("Преподаватель разрешил продолжить");retry.current()}
     paint();
     if(state.paused&&!syncTimer){
       syncTimer=setTimeout(()=>{syncTimer=null;if(state.paused&&!closed)send("sync")},5000);
     }
   }
   channel.current=receive;
   let queue=[];
   try{queue=JSON.parse(sessionStorage.getItem(key)||"[]").filter(e=>e&&e.id&&e.kind).slice(-60)}catch{}
   function persist(){try{if(queue.length)sessionStorage.setItem(key,JSON.stringify(queue));else sessionStorage.removeItem(key)}catch{}}
   async function flush(){
     if(!controlled||closed||busy||!queue.length)return;
     busy=true;
     try{
       while(!closed&&queue.length){
         const resp=await fetch("/api/"+endpoint,{method:"PATCH",keepalive:true,cache:"no-store",headers:{"Content-Type":"application/json",...(isNgrok()?{"ngrok-skip-browser-warning":"1"}:{})},body:JSON.stringify({studentId:s.id,homeworkAttempt:s.homeworkAttempt,controlEvent:queue[0]}),signal:typeof AbortSignal.timeout==="function"?AbortSignal.timeout(12000):undefined});
         if(closed)return;
         if([400,401,403,404,409].includes(resp.status)){queue=[];persist();retry.current();break}
         if(!resp.ok)throw Error();
         const data=await resp.json();
         if(closed)return;
         queue.shift();persist();
         if(data.controlChanged){queue=[];persist();retry.current();break}
         if(data.done){queue=[];persist();retry.current();break}
         receive(data.controlState);
       }
     }catch{if(!closed){toast("Нет связи. Повторяем отправку событий…");clearTimeout(retryTimer);retryTimer=setTimeout(flush,4000)}}
     finally{busy=false}
   }
   function send(kind){
     if(!controlled||closed||queue.length>=60||(kind==="sync"&&queue.some(x=>x.kind==="sync")))return;
     queue.push({kind,...(revision?{revision}:{}),id:Date.now().toString(36)+Math.random().toString(36).slice(2)});persist();flush();
   }
   on(window,"online",flush);
   {
     const visibility=()=>{
       clearTimeout(blurTimer);
       if(document.hidden){
         if(!away&&ready&&!state.paused){away=true;if(controlled&&cfg.tabs)send("hidden")}
       }else if(away){
         away=false;warn("away");if(controlled&&cfg.tabs)send("back")
       }
     };
     on(document,"visibilitychange",visibility);
     on(window,"focus",()=>{clearTimeout(blurTimer);visibility()});
     on(window,"blur",()=>{clearTimeout(blurTimer);if(controlled&&cfg.tabs&&ready&&!dlg.open&&!away)blurTimer=setTimeout(()=>{if(!document.hidden&&!document.hasFocus()&&!away&&!dlg.open&&!document.documentElement.dataset?.micPrompt)send("blur")},900)});
     on(window,"pageshow",visibility);
     if(queue.some(e=>e.kind==="hidden"))away=true;
     visibility();
   }
   const editable=target=>target?.closest?.("textarea,input,[contenteditable=true]");
   function inTask(target){
     return !!document.querySelector(".stu-main")?.contains(target)&&!target?.closest?.(".stu-player,.stu-audio,audio,.chat,dialog");
   }
   let ownDrag=false;
   function act(kind,e){
     if(!ready||(dlg.open&&warning?.kind!=="context")||state.paused)return;
     const target=e.target, own=editable(target);
     if(kind==="copy"||kind==="cut"){
       if(own||(!inTask(target)&&!inTask(window.getSelection()?.anchorNode?.parentElement)))return;
     }else if(!inTask(target))return;
     if((kind==="paste"||kind==="drop")&&!own)return;
     if(kind==="drop"&&ownDrag)return;
     if(kind==="context"&&(own||!target.closest?.("[data-pulse-task]")))return;
     // Native paste + beforeinput (or drop + beforeinput) is one gesture.
     const blocked=controlled&&((kind==="copy"&&cfg.copy)||((kind==="paste"||kind==="drop")&&cfg.paste));
     if(blocked){e.preventDefault();e.stopImmediatePropagation()}
     if(warning&&!(warning.kind==="context"&&["copy","cut","paste"].includes(kind)))return;
     if(blocked)send(kind==="drop"?"paste":kind);
     warn(kind);
   }
   for(const [event,kind] of [["copy","copy"],["cut","cut"],["paste","paste"],["contextmenu","context"]])on(document,event,e=>act(kind,e));
   on(document,"beforeinput",e=>{
     if(e.inputType==="insertFromPaste"||e.inputType==="insertFromDrop")act(e.inputType==="insertFromDrop"?"drop":"paste",e);
   });
   on(document,"drop",e=>{if(e.dataTransfer?.types.includes("text/plain"))act("drop",e)});
   on(document,"dragstart",e=>{ownDrag=!!editable(e.target)});
   on(document,"dragend",()=>{ownDrag=false});
   // Browser-menu print and keyboard print share the same lifecycle.
   let printing=false;
   on(window,"beforeprint",()=>{printing=true});
   on(window,"afterprint",()=>{if(printing){printing=false;warn("print")}});
   if(supports)on(document,"fullscreenchange",()=>{
     if(full&&!document.fullscreenElement&&ready&&!state.paused&&!document.documentElement.dataset?.micPrompt){
       send("full");toast("Выход из полного экрана отмечен. Можно продолжать тест.");
     }
     full=!!document.fullscreenElement;setScreenNeeded(!full);
   });
   if(controlled){receive(state);flush()}else paint();
   const previous=seen.current;
   if(previous.id===s.id&&previous.startedAt===s.startedAt&&previous.revision!==revision){
     toast("Преподаватель изменил режим контроля: "+({free:"Свободный",watch:"Контролируемый",exam:"Экзаменационный"}[cfg.mode])+". Новые правила действуют сейчас; ответы сохранены.");
   }
   seen.current={id:s.id,startedAt:s.startedAt,revision};
   if(ready&&supports)screen();
   return ()=>{closed=true;channel.current=null;listeners.forEach(f=>f());[hide,blurTimer,retryTimer,syncTimer,showTimer].forEach(clearTimeout);dlg.remove();signal.remove();screenRequest.current=null;if(full&&document.fullscreenElement)Promise.resolve().then(()=>{if(document.fullscreenElement&&(!latest.current.active||!latest.current.full||!channel.current))document.exitFullscreen().catch(()=>{})})};
 },[active,s.id,s.homeworkAttempt,s.startedAt,cfg.mode,cfg.tabs,cfg.copy,cfg.paste,cfg.full,w.controlRevision,endpoint]);
 React.useEffect(()=>{if(active&&controlled)channel.current?.(w.controlState)},[active,w.controlState]);
 return {screenNeeded:!!(active&&controlled&&cfg.full&&screenNeeded),requestScreen:()=>screenRequest.current?.()};
}
