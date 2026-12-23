/* Pulse 3.5: shared advanced-format controls for editor, preview and student test. */
(function(root,factory){
 "use strict";
 const api=factory();
 if(typeof module==="object"&&module.exports)module.exports=api;else root.PulseAdvanced=api;
})(typeof globalThis==="object"?globalThis:this,function(){
 "use strict";
 const kinds={order:"Порядок слов",gaps:"Несколько пропусков",correction:"Исправление ошибок"};
 const instructions={order:"Составьте предложение. Нажимайте на фрагменты в правильном порядке.",gaps:"Заполните все пропуски.",correction:"Перепишите предложение полностью, исправив ошибки."};
 const has=q=>!!q&&Object.hasOwnProperty.call(kinds,q.type);
 const decode=value=>{try{const a=JSON.parse(value);return Array.isArray(a)?a:[]}catch{return[]}};
 const count=q=>(q.prompt.match(/_{2,}/g)||[]).length;
 const validOrder=(q,a)=>a.length===q.options.length&&a.every(i=>Number.isInteger(i)&&i>=0&&i<q.options.length)&&new Set(a).size===a.length;
 const gapRows=q=>Array.from({length:Math.min(8,count(q))},(_,i)=>q.gaps?.[i]||[""]);
 const norm=s=>s.trim().toLowerCase().replace(/[‘’]/g,"'").replace(/ё/g,"е").replace(/\s+/g," ");
 const tidy=a=>a.map(x=>x.trim()).filter(Boolean);
 function fresh(type){
   if(type==="order")return {options:["","",""],key:[1,2,0],instruction:instructions[type]};
   if(type==="gaps")return {gaps:[[""],[""]],instruction:instructions[type]};
   if(type==="correction")return {alternatives:[],instruction:instructions[type]};
   if(type==="match")return {partialCredit:true};
   return {};
 }
 function complete(q,value){
   if(typeof value!=="string"||!value.trim())return false;
   if(q.type==="order")return validOrder(q,decode(value));
   if(q.type==="gaps"){const a=decode(value);return a.length===count(q)&&a.every(x=>typeof x==="string"&&x.trim()&&x.length<=200)}
   return q.type==="correction"&&value.length<=500;
 }
 function readable(q,value){
   if(!value)return "";
   const a=decode(value);
   if(q.type==="order")return a.map(i=>q.options[i]??"…").join(" ");
   if(q.type==="gaps")return a.map((v,i)=>"("+ (i+1)+") "+(typeof v==="string"&&v.trim()?v:"…")).join(" · ");
   return value;
 }
 function solution(q){
   if(q.type==="order")return q.key?readable(q,JSON.stringify(q.key)):"";
   if(q.type==="gaps")return (q.gaps||[]).map((g,i)=>"("+ (i+1)+") "+tidy(g).join(" / ")).join(" · ");
   return [q.answer,...q.alternatives||[]].filter(Boolean).join(" / ");
 }
 function clean(q){
   if(q.type==="gaps")return {...q,gaps:gapRows(q).map(tidy)};
   if(q.type==="correction")return {...q,alternatives:tidy(q.alternatives||[])};
   return q;
 }
 function metaError(q){
   if(q.type==="order"){
     if(!Array.isArray(q.options)||q.options.length<2||q.options.length>16||q.options.some(x=>!x.trim()||x.trim().length>100))return "введите 2–16 непустых фрагментов до 100 символов.";
     if(new Set(q.options.map(x=>x.trim())).size<2||!validOrder(q,q.key||[]))return "укажите правильную последовательность из разных фрагментов.";
   }
   if(q.type==="gaps"){
     const n=count(q);
     if(n<2||n>8)return "укажите от 2 до 8 пропусков через ___.";
     if(gapRows(q).some(g=>!g[0]?.trim()||tidy(g).length>6||g.some(a=>a.trim().length>200)||new Set(tidy(g).map(norm)).size!==tidy(g).length))return "укажите основной ответ и до 5 разных альтернатив для каждого пропуска.";
   }
   if(q.type==="correction"){
     const a=tidy(q.alternatives||[]);
     if(!q.answer?.trim()||a.length>12||a.some(x=>x.length>500)||new Set([q.answer,...a].map(norm)).size!==a.length+1)return "укажите полное исправленное предложение и неповторяющиеся альтернативы.";
   }
   return "";
 }
 const label=(h,name,child,key)=>h("label",{className:"field",key},h("span",null,name),child);
 function editor(React,{q,patch,locked}){
   const h=React.createElement;
   const change=(k,i,v)=>patch({[k]:q[k].map((x,j)=>i===j?v:x)});
   if(q.type==="order"){
     const rows=q.key.map((k,i)=>h("div",{className:"advanced-editor-row",key:i},
       h("span",{className:"advanced-index"},i+1),
       h("input",{value:q.options[k],disabled:locked,maxLength:100,"aria-label":"Фрагмент "+(i+1),placeholder:"Слово или фрагмент",onChange:e=>change("options",k,e.target.value)}),
       !locked&&h("button",{type:"button",className:"btn secondary small",disabled:q.options.length<=2,"aria-label":"Удалить фрагмент "+(i+1),onClick:()=>patch({options:q.options.filter((_,j)=>j!==k),key:q.key.filter(j=>j!==k).map(j=>j>k?j-1:j)})},"×")));
     return h("div",{className:"advanced-editor stack"},
       h("p",{className:"hint"},"Введите фрагменты в правильном порядке, включая знаки препинания. У ученика они будут перемешаны. Повторяющиеся слова разрешены."),
       ...rows,!locked&&q.options.length<16&&h("button",{type:"button",className:"btn secondary",onClick:()=>patch({options:["",...q.options],key:[...q.key.map(x=>x+1),0]})},"+ Добавить фрагмент"));
   }
   if(q.type==="gaps"){
     const n=count(q),rows=gapRows(q);
     return h("div",{className:"advanced-editor stack"},
       h("p",{className:"hint"},"В условии обозначьте каждый пропуск символами ___. Найдено: "+n+". Баллы начисляются за каждый верно заполненный пропуск."),
       ...rows.map((g,i)=>h("div",{key:i,className:"advanced-gap-key stack"},
         label(h,"Пропуск "+(i+1)+" — основной ответ",h("input",{disabled:locked,value:g[0]||"",maxLength:200,onChange:e=>patch({gaps:rows.map((a,j)=>i===j?[e.target.value,...a.slice(1)]:a)})})),
         label(h,"Другие допустимые варианты (по одному на строке)",h("textarea",{disabled:locked,rows:2,value:g.slice(1).join("\n"),onChange:e=>patch({gaps:rows.map((a,j)=>i===j?[a[0]||"",...e.target.value.split("\n")]:a)})})))));
   }
   return h("div",{className:"advanced-editor stack"},
     h("p",{className:"hint"},"В условии напишите предложение с ошибкой. В ключе — полное исправленное предложение. Регистр, пробелы и вид апострофа нормализуются; остальные знаки препинания и слова сравниваются с ключом."),
     label(h,"Исправленный вариант",h("textarea",{rows:3,maxLength:500,disabled:locked,value:q.answer,onChange:e=>patch({answer:e.target.value})})),
     label(h,"Допустимые полные ответы (по одному на строке)",h("textarea",{rows:2,disabled:locked,value:(q.alternatives||[]).join("\n"),onChange:e=>patch({alternatives:e.target.value.split("\n")})})));
 }
 function matchSettings(React,{q,patch,locked}){
   const h=React.createElement;
   return h("div",{className:"advanced-match-settings stack"},
     h("label",{className:"row"},h("input",{type:"checkbox",checked:!!q.partialCredit,disabled:locked,onChange:e=>patch({partialCredit:e.target.checked})}),"Частичные баллы за верные пары"),
     !locked&&h("button",{type:"button",className:"btn secondary small",onClick:()=>{
       const k=q.options.length;
       patch({options:[q.options[k-1],...q.options.slice(0,-1)],key:q.key.map(i=>(i+1)%k)});
     }},"Перемешать правые варианты"));
 }
 function answer(React,{q,value,onChange,disabled}){
   const h=React.createElement,a=decode(value);
   if(q.type==="order"){
     const selected=a.filter((i,j)=>Number.isInteger(i)&&i>=0&&i<q.options.length&&a.indexOf(i)===j);
     const set=arr=>onChange(arr.length?JSON.stringify(arr):"");
     const move=(i,d)=>{const next=selected.slice();[next[i],next[i+d]]=[next[i+d],next[i]];set(next)};
     return h("div",{className:"advanced-answer stack"},
       h("p",{className:"hint"},"Выберите слова или фрагменты по порядку. В выбранной последовательности можно поменять их местами."),
       h("div",{className:"advanced-order-bank"},...q.options.map((x,i)=>h("button",{key:i,type:"button",className:"advanced-token",disabled:disabled||selected.includes(i),onClick:()=>set([...selected,i])},x))),
       h("div",{className:"advanced-order-target","aria-label":"Ваше предложение"},selected.length?selected.map((k,i)=>h("div",{key:k,className:"advanced-selected-token"},
         h("button",{type:"button",disabled,"aria-label":"Убрать "+q.options[k]+" ("+(i+1)+")",onClick:()=>set(selected.filter(x=>x!==k))},q.options[k]),
         h("div",{className:"advanced-token-arrows"},
           h("button",{type:"button",disabled:disabled||i===0,"aria-label":"Сдвинуть влево "+(i+1),onClick:()=>move(i,-1)},"←"),
           h("button",{type:"button",disabled:disabled||i===selected.length-1,"aria-label":"Сдвинуть вправо "+(i+1),onClick:()=>move(i,1)},"→")))):h("span",{className:"muted"},"Ваше предложение появится здесь")),
       h("div",{className:"row spread"},h("span",{className:"hint"},selected.length+" / "+q.options.length+" фрагментов"),h("button",{type:"button",className:"btn secondary small",disabled:disabled||!selected.length,onClick:()=>set([])},"Очистить")));
   }
   if(q.type==="gaps"){
     const n=count(q),parts=q.prompt.split(/_{2,}/g),vals=Array.from({length:n},(_,i)=>typeof a[i]==="string"?a[i]:"");
     const edit=(i,v)=>{const next=vals.map((s,j)=>i===j?v:s);onChange(next.some(s=>s.trim())?JSON.stringify(next):"")};
     return h("div",{className:"advanced-answer stack"},
       h("div",{className:"advanced-gap-sentence"},...parts.flatMap((part,i)=>i===n?[h("span",{key:"s"+i},part)]:[
         h("span",{key:"s"+i},part),h("input",{key:"i"+i,className:"advanced-inline-gap",placeholder:"Пропуск "+(i+1),"aria-label":"Пропуск "+(i+1),value:vals[i],maxLength:200,disabled,autoComplete:"off",autoCorrect:"off",autoCapitalize:"none",spellCheck:false,onChange:e=>edit(i,e.target.value)})])),
       h("p",{className:"hint"},vals.filter(x=>x.trim()).length+" / "+n+" заполнено"));
   }
   return h("textarea",{rows:3,maxLength:500,value,disabled,autoComplete:"off",autoCorrect:"off",autoCapitalize:"none",spellCheck:false,placeholder:"Напишите исправленное предложение полностью","aria-label":"Исправленное предложение",onChange:e=>onChange(e.target.value)});
 }
 return {kinds,has,fresh,complete,readable,solution,clean,metaError,editor,answer,matchSettings};
});

/* English with Antony · local student keyboard for Pulse 3.6.1.
   Only touch devices, only the answer controls in the student sheet. */
(function(){
 "use strict";
 if(typeof window==="undefined" || typeof document==="undefined" || !navigator.maxTouchPoints && !window.matchMedia?.("(pointer: coarse)").matches)return;
 function init(){
  const root=document.getElementById("root");
  if(!root || document.getElementById("ewa-keys"))return;
  const box=document.createElement("div");
  box.id="ewa-keys"; box.hidden=true; box.setAttribute("role","group");box.setAttribute("aria-label","Клавиатура для ответа");
  const style=document.createElement("style");
  style.textContent=`
  #ewa-keys[hidden]{display:none!important}
  #ewa-keys{box-sizing:border-box;position:fixed;inset:auto 0 0;z-index:9999;background:#e3e9f4;color:#152649;
    padding:5px max(4px,env(safe-area-inset-right)) calc(6px + env(safe-area-inset-bottom)) max(4px,env(safe-area-inset-left));
    box-shadow:0 -4px 22px #1b325829;border-top:1px solid #c6d1e6;font:500 16px/1.1 system-ui,sans-serif;
    touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
  #ewa-keys .ek-line{display:flex;align-items:stretch;gap:clamp(3px,1vw,7px);max-width:660px;margin:0 auto}
  #ewa-keys .ek-line+.ek-line{margin-top:5px}
  #ewa-keys button{display:flex;align-items:center;justify-content:center;box-sizing:border-box;flex:1 1 0;
    padding:0;min-width:0;min-height:0;height:clamp(34px,5.8vh,48px);color:#142341;background:white;border:0;
    border-radius:7px;box-shadow:0 1px 1px #61759977;font:500 20px/1 system-ui,sans-serif;touch-action:manipulation;outline-offset:-2px}
  #ewa-keys button.ek-fn{background:#c4d1e7;font-size:16px;font-weight:600}
  #ewa-keys .ek-main{background:#315be2;color:white;font-size:14px;font-weight:700}
  #ewa-keys button:active{filter:brightness(.86)}
  #ewa-keys .ek-top{align-items:center;margin-bottom:5px}
  #ewa-keys .ek-top button{height:34px;flex:0 0 40px}
  #ewa-keys .ek-top .ek-main{flex-basis:76px}
  #ewa-keys .ek-label{flex:1;min-width:0;text-align:left;padding-left:6px;font-size:13px;font-weight:650;color:#304c77}
  #ewa-keys .ek-view{font:500 17px/1.3 system-ui,sans-serif;min-height:22px;white-space:pre;overflow:hidden;padding:3px 9px;background:#f9fbff;color:#172b4e;border-radius:7px;max-width:642px;margin:0 auto 5px;text-align:left;direction:ltr}
  #ewa-keys .ek-cursor{border-left:2px solid #315be2}
  #ewa-keys .ek-selection{background:#cadcff}
  .stu-main [data-ewa-field]:focus{outline:2px solid #315be2;outline-offset:1px}
  @media(max-height:510px){#ewa-keys{padding-top:2px;padding-bottom:max(2px,env(safe-area-inset-bottom))}
    #ewa-keys button,#ewa-keys .ek-top button{height:clamp(22px,8.4vh,35px);font-size:16px}
    #ewa-keys .ek-line+.ek-line{margin-top:2px}#ewa-keys .ek-top,#ewa-keys .ek-view{margin-bottom:2px}
    #ewa-keys .ek-view{font-size:15px;padding:1px 5px;min-height:19px}}
  `;
  document.head.append(style);
  const spacer=document.createElement("div");spacer.setAttribute("aria-hidden","true");
  document.body.append(spacer,box);
  const layouts=[
    ["qwertyuiop","asdfghjkl","zxcvbnm"],
    ["йцукенгшщзх","фывапролджэ","ячсмитьбю"],
    ["1234567890","-/:;()$&@","!?%+=_#"]
  ];
  let field=null,lang=0,shift=false,sym=false,view,id='',repeat=0;
  function fields(){
    const nav=root.querySelector(".stu-main .qnav");
    if(!nav||!nav.closest("section"))return [];
    return Array.from(nav.closest("section").querySelectorAll("input:not([type]),input[type=text],textarea")).filter(el=>!el.disabled);
  }
  function stop(){clearTimeout(repeat);repeat=0}
  function close(){
    stop();const old=field;field=null;box.hidden=true;spacer.style.height="0px";
    if(old && document.activeElement===old)old.blur();
  }
  function prepare(){
    const now=root.querySelector(".stu-main .qnav .current")?.textContent||"";
    const list=fields();
    if(field && (now!==id || !list.includes(field)))close();
    id=now;
    for(const f of list){
      if(f.hasAttribute("data-ewa-field")) continue;
      f.setAttribute("data-ewa-field",""); f.readOnly=true;f.inputMode="none";
      f.setAttribute("autocomplete","off");f.setAttribute("autocorrect","off");f.setAttribute("autocapitalize","none");f.spellcheck=false;
    }
  }
  function isField(el){return el && el.hasAttribute?.("data-ewa-field") && el.isConnected && !el.disabled}
  function showText(){
    if(!field||!view)return;
    const s=field.selectionStart,e=field.selectionEnd,v=field.value.replace(/\n/g,"↵");
    const cur=document.createElement('span');cur.className="ek-cursor";
    const mark=document.createElement('span');mark.className="ek-selection";mark.textContent=v.slice(s,e);
    view.replaceChildren(document.createTextNode(v.slice(0,s)),cur,mark,document.createTextNode(v.slice(e)));
    const x=cur.getBoundingClientRect().left-view.getBoundingClientRect().left;
    if(x>view.clientWidth-18||x<6)view.scrollLeft+=x-view.clientWidth*.7;
  }
  function moveTo(i){
    if(!field)return;
    const pos=Math.max(0,Math.min(i,field.value.length));
    field.setSelectionRange(pos,pos);showText();
  }
  function type(key){
    if(!isField(field))return close();
    const el=field;
    let a=el.selectionStart,b=el.selectionEnd;
    if(key==="left")return moveTo(a===b?a-1:a);
    if(key==="right")return moveTo(a===b?b+1:b);
    if(key==="back"){
      if(a===b && a===0)return;
      if(a===b)a--;
      key="";
    }
    const out=el.value.slice(0,a)+key+el.value.slice(b);
    if(el.maxLength>=0 && out.length>el.maxLength)return;
    const proto=el.tagName==="INPUT"?HTMLInputElement.prototype:HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto,"value").set.call(el,out);
    el.setSelectionRange(a+key.length,a+key.length);
    el.dispatchEvent(new Event("input",{bubbles:true}));
    if(!field)return;
    if(shift && key && !sym){shift=false;draw()}
    showText();
  }
  function keepVisible(){
    if(!field)return;
    const height=box.getBoundingClientRect().height;
    spacer.style.height=(height+16)+"px";
    const r=field.getBoundingClientRect(), low=innerHeight-height-12;
    if(r.bottom>low)window.scrollBy(0,r.bottom-low);
    else if(r.top<12 && r.height<low-12)window.scrollBy(0,r.top-12);
  }
  function open(el){
    if(!isField(el))return;
    if(document.activeElement!==el)el.focus({preventScroll:true});
    if(field!==el||box.hidden){
      field=el;shift=false;sym=false;box.hidden=false;draw();
      requestAnimationFrame(keepVisible);
    }
    showText();
  }
  function next(){
    const list=fields(),n=list.indexOf(field);
    if(n<0||n+1>=list.length)return close();
    const f=list[n+1]; f.focus({preventScroll:true});open(f);moveTo(f.value.length);
  }
  function line(extra=""){
    const row=document.createElement("div");row.className="ek-line "+extra;box.append(row);return row;
  }
  function key(row,label,value,kind="",width=1,aria=""){
    const b=document.createElement("button");b.type="button";b.textContent=label;b.className=kind;
    b.dataset.ek=value;if(aria)b.setAttribute("aria-label",aria);
    if(width!==1)b.style.flexGrow=width;
    row.append(b);return b;
  }
  function draw(){
    stop();box.replaceChildren();
    const list=fields(),i=list.indexOf(field);
    const top=line("ek-top"),label=document.createElement("span");label.className="ek-label";
    label.textContent=list.length>1?"Пропуск "+(i+1)+" из "+list.length:"Без подсказок";top.append(label);
    key(top,"←","left","ek-fn",1,"Курсор влево");key(top,"→","right","ek-fn",1,"Курсор вправо");
    if(list.length>1 && i+1<list.length)key(top,"Далее","next","ek-main",1,"Следующий пропуск");
    key(top,"✓","done","ek-main",1,"Скрыть клавиатуру").style.flexBasis="43px";
    view=document.createElement("div");view.className="ek-view";view.setAttribute("aria-hidden","true");box.append(view);
    layouts[sym?2:lang].forEach((chars,n)=>{
      const row=line();
      if(n===2){
        if(!sym)key(row,"⇧","shift",shift?"ek-main":"ek-fn",1.35,"Сменить регистр");
        else key(row,'"','"');
      }
      for(const ch of chars){
        const c=shift&&!sym?ch.toUpperCase():ch;key(row,c,c)
      }
      if(lang===1&&!sym&&n===2)key(row,shift?"Ъ":"ъ",shift?"Ъ":"ъ");
      if(n===2)key(row,"⌫","back","ek-fn",1.45,"Удалить предыдущий символ");
    });
    const row=line();
    key(row,sym?(lang?"АБВ":"ABC"):"123","symbols","ek-fn",1.5);
    key(row,lang?"EN":"RU","lang","ek-fn",1.15,"Сменить язык");
    if(lang&&!sym)key(row,shift?"Ё":"ё",shift?"Ё":"ё");
    key(row,"'","'");key(row,",",",");key(row,lang?"Пробел":"Space"," ","ek-fn",3.4,"Пробел");key(row,".",".");
    if(field.tagName==="TEXTAREA")key(row,"↵","enter","ek-fn",1.25,"Новая строка");
    else key(row,"-","-");
    showText();
  }
  function press(k){
    if(!isField(field))return close();
    if(k==="done")return close();
    if(k==="next")return next();
    if(k==="shift"){shift=!shift;return draw()}
    if(k==="symbols"){sym=!sym;shift=false;return draw()}
    if(k==="lang"){lang=1-lang;sym=shift=false;return draw()}
    type(k==="enter"?"\n":k);
  }
  box.addEventListener("mousedown",e=>e.preventDefault());
  let held=null;
  box.addEventListener("pointerdown",e=>{
    const b=e.target.closest("button"); if(!b)return;
    stop();held=null;
    if(b.dataset.ek==="back"){
      held=b;
      press("back");
      const again=()=>{if(field){press("back");repeat=setTimeout(again,90)}};
      repeat=setTimeout(again,480);
    }
  });
  for(const name of ["pointerup","pointercancel"])document.addEventListener(name,stop,true);
  box.addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;
    if(held===b){held=null;return}
    held=null;press(b.dataset.ek);
  });
  document.addEventListener("pointerdown",e=>{
    if(!box.contains(e.target) && !isField(e.target) && field)close();
  },true);
  root.addEventListener("focusin",e=>open(e.target));
  root.addEventListener("click",e=>{if(isField(e.target))open(e.target)});
  root.addEventListener("keydown",e=>{
    if(!isField(e.target)||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==="Escape"){close();return}
    if(e.key==="Tab"){if(!isField(fields()[fields().indexOf(field)+(e.shiftKey?-1:1)]))close();return}
    if(e.key==="Backspace"||e.key==="Enter"||e.key.length===1){
      e.preventDefault();
      if(e.key==="Enter"&&field?.tagName!=="TEXTAREA")return next();
      press(e.key==="Backspace"?"back":e.key==="Enter"?"enter":e.key);
    }
  });
  document.addEventListener("selectionchange",()=>{if(field && document.activeElement===field)showText()});
  window.addEventListener("resize",()=>{if(field)requestAnimationFrame(keepVisible)});
  window.addEventListener("blur",stop);
  new MutationObserver(prepare).observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:["class","disabled"]});
  prepare();
 }
 if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();
