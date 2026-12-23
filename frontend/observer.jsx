// Pupil side of the independent-work control (watch and exam modes).
import { isNgrok } from "./ui"

export function usePulseControl(React,endpoint,view,valid,refresh){
 const {student:s,work:w}=view;
 const cfg=w.control, active=!!(valid&&cfg&&cfg.mode!=="free"&&w.status==="active"&&!s.submittedAt);
 const channel=React.useRef(null),retry=React.useRef(refresh);
 retry.current=refresh;
 React.useEffect(()=>{
   if(!active)return;
   const key="pulse-events-"+s.id+"-"+(s.homeworkAttempt||0);
   let state=w.controlState, closed=false, busy=false, away=!!state.out, blurTimer, retryTimer, syncTimer, full=false, ready=false, warning=false;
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
     if(!dlg.open)dlg.showModal();
   }
   on(dlg,"cancel",e=>e.preventDefault());
   const supports=cfg.full&&document.fullscreenEnabled&&typeof document.documentElement.requestFullscreen==="function";
   function screen(){
     if(supports&&!document.fullscreenElement){
       try{document.documentElement.requestFullscreen().catch(()=>toast("Полный экран недоступен. Продолжайте в обычном режиме."))}catch{toast("Полный экран недоступен.")}
     }
   }
   function paint(){
     if(state.paused){
       modal("Тест на паузе","Страница была скрыта три раза. Попросите преподавателя разрешить продолжение.",null,"Ответы остаются в тесте. Окно закроется автоматически.");
     }else if(!ready){
       modal(exam?"Экзаменационный режим":"Контролируемый режим",
         [cfg.tabs?"Преподаватель увидит уходы со страницы и потерю фокуса.":"",exam&&cfg.tabs?"После трёх уходов тест приостановится.":"",
          cfg.copy?"Копирование заданий отключено.":"",cfg.paste?"Вставка ответов отключена.":"",supports?"Будет запрошен полный экран. Выход фиксируется.":"",cfg.shuffle?"Порядок заданий индивидуальный.":""].filter(Boolean).join(" "),
          "Начать тест","Баллы за эти события не снижаются.");
     }else if(warning){
       modal("Внимание!","Вы покинули страницу теста. Преподаватель увидит это событие.","Продолжить тестирование",exam?"Предупреждение "+Math.min(3,state.cycle||1)+" из 3":"Выходов со страницы · "+(state.exits||1));
     }else if(dlg.open)dlg.close();
   }
   btn.onclick=()=>{if(!state.paused){ready=true;warning=false;paint();screen()}};
   function receive(next){
     if(!next||closed||next.seq<state.seq)return;
     const resumed=state.paused&&!next.paused;
     state=next;
     if(resumed){warning=false;ready=true;toast("Преподаватель разрешил продолжить");retry.current()}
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
     if(closed||busy||!queue.length)return;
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
         if(data.done){queue=[];persist();retry.current();break}
         receive(data.controlState);
       }
     }catch{if(!closed){toast("Нет связи. Повторяем отправку событий…");clearTimeout(retryTimer);retryTimer=setTimeout(flush,4000)}}
     finally{busy=false}
   }
   function send(kind){
     if(closed||queue.length>=60||(kind==="sync"&&queue.some(x=>x.kind==="sync")))return;
     queue.push({kind,id:Date.now().toString(36)+Math.random().toString(36).slice(2)});persist();flush();
   }
   on(window,"online",flush);
   if(cfg.tabs){
     const visibility=()=>{
       clearTimeout(blurTimer);
       if(document.hidden){
         if(!away&&ready&&!state.paused){away=true;send("hidden")}
       }else if(away){
         away=false;warning=ready&&!state.paused;paint();send("back")
       }
     };
     on(document,"visibilitychange",visibility);
     on(window,"focus",()=>{clearTimeout(blurTimer);visibility()});
     on(window,"blur",()=>{clearTimeout(blurTimer);if(ready&&!dlg.open&&!away)blurTimer=setTimeout(()=>{if(!document.hidden&&!document.hasFocus()&&!away&&!dlg.open)send("blur")},900)});
     on(window,"pageshow",visibility);
     if(queue.some(e=>e.kind==="hidden"))away=true;
     visibility();
   }
   function block(kind,e){
     if(!ready||dlg.open||state.paused)return;
     const target=e.target;
     if(!document.querySelector(".stu-main")?.contains(target)&&!document.querySelector(".stu-main")?.contains(window.getSelection()?.anchorNode))return;
     if(kind==="copy"&&target.closest?.("textarea,input,[contenteditable=true]"))return;
     e.preventDefault();e.stopImmediatePropagation();
     toast(kind==="copy"?"Копирование задания запрещено. Преподаватель увидит попытку.":"Введите ответ самостоятельно. Попытка вставки зафиксирована.");
     send(kind);
   }
   if(cfg.copy)on(document,"copy",e=>block("copy",e));
   if(cfg.paste){
     on(document,"paste",e=>block("paste",e));
     on(document,"beforeinput",e=>{if(e.inputType==="insertFromPaste"||e.inputType==="insertFromDrop")block("paste",e)});
     on(document,"drop",e=>{if(e.dataTransfer?.types.includes("text/plain")&&e.target.closest?.("textarea,input,[contenteditable=true]"))block("paste",e)});
   }
   if(supports)on(document,"fullscreenchange",()=>{
     if(full&&!document.fullscreenElement&&ready&&!state.paused){
       send("full");toast("Выход из полного экрана отмечен. Можно продолжать тест.");
     }
     full=!!document.fullscreenElement;
   });
   receive(state);flush();
   return ()=>{closed=true;channel.current=null;listeners.forEach(f=>f());[hide,blurTimer,retryTimer,syncTimer].forEach(clearTimeout);dlg.remove();signal.remove();if(full&&document.fullscreenElement)document.exitFullscreen().catch(()=>{})};
 },[active,s.id,s.homeworkAttempt,endpoint]);
 React.useEffect(()=>{if(active)channel.current?.(w.controlState)},[active,w.controlState]);
}
