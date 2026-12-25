import { ListeningPlayer } from "./listening-player.jsx"
import { VocabularyText } from "./vocabulary.jsx"
import { complete, solution, readable } from "./formats"
import React, { useEffect, useRef, useState } from "react"
import {
  ArrowRight,
  Check,
  CircleCheck,
  ClipboardList,
  CloudCheck,
  Eye,
  EyeOff,
  LockKeyhole,
  LogOut,
  MessageSquareText,
  RefreshCw,
  Unplug,
} from "lucide-react"
import {
  AnswerField,
  AnswerSheet,
  Avatar,
  Empty,
  ErrorLine,
  Field,
  Loading,
  Logo,
  Modal,
  Submit,
  api,
  isNgrok,
  label,
  pending,
  questionsN,
  score,
  shortDate,
  time,
  total,
} from "./ui"
import { usePulseControl } from "./observer"
import { PupilChat } from "./chat"
import Celebration, { claimCelebration } from "./celebration"
import { useAudioGuide, AudioGuide } from "./audio-guide-view.jsx"
import { guide } from "./audio-guide"
import { spent } from "./spent"

function TopBar({ student, onExit, busy }) {
  return (
    <div className="stu-top">
      <div className="row spread">
        <Logo student />
        {student && (
          <div className="row stu-account">
            <Avatar name={student.name} />
            <strong title={student.name}>{student.name}</strong>
            <button
              type="button"
              className="icon-btn"
              onClick={onExit}
              disabled={busy}
              aria-label="Выйти"
              title="Выйти"
            >
              <LogOut size={19} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function Join({ endpoint, work, onJoin }) {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  const [profileMode, setProfileMode] = useState(!work.demo)
  const closed = work.status === "closed"
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    const form = new FormData(e.currentTarget)
    let credentials
    if (profileMode) {
      const profileCode = String(form.get("profileCode") || "").trim()
      if (!profileCode) return setError("Введите персональный код преподавателя.")
      credentials = { profileCode }
    } else {
      const name = String(form.get("name") || "").trim()
      const pin = String(form.get("pin") || "")
      if (name.length < 2) return setError("Укажите имя и фамилию.")
      if (!/^[0-9]{4,8}$/.test(pin)) return setError("ПИН-код должен содержать от 4 до 8 цифр.")
      credentials = { name, pin }
    }
    setBusy(true); setError("")
    try { onJoin(await api(endpoint + "/login", "POST", credentials)) }
    catch (err) { setBusy(false); setError(err.message) }
  }
  return (
    <main className="stu-join">
      <section className="surface">
        <div className="stu-cover">
          <span>{closed ? "Работа завершена" : work.demo ? "Пример работы" : "Задание"}</span>
          <h1>{work.title}</h1>
          <div>{[label(work), questionsN(work.questionCount)].filter(Boolean).join(" · ")}</div>
        </div>
        <form className="pad stack" onSubmit={submit} autoComplete="off">
          <h2>{closed ? "Посмотреть свою работу" : "Вход для ученика"}</h2>
          {!work.demo && <div className="stu-login-modes" aria-label="Способ входа">
            <button type="button" className={"btn "+(profileMode?"primary":"secondary")} aria-pressed={profileMode}
              disabled={busy} onClick={()=>{setProfileMode(true);setShown(false);setError("")}}>Персональный код</button>
            <button type="button" className={"btn "+(!profileMode?"primary":"secondary")} aria-pressed={!profileMode}
              disabled={busy} onClick={()=>{setProfileMode(false);setShown(false);setError("")}}>Имя и ПИН</button>
          </div>}
          {profileMode ? <div className="field" key="profile">
            <label htmlFor="stu-profile-code">Персональный код ученика</label>
            <div className="stu-pin">
              <input name="profileCode" id="stu-profile-code" type={shown?"text":"password"}
                placeholder="P-XXXX-XXXX-XXXX-XXXX" maxLength={64} required disabled={busy}
                autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}/>
              <button type="button" className="icon-btn" onClick={()=>setShown(!shown)} aria-label={shown?"Скрыть код":"Показать код"}>{shown?<EyeOff size={18}/>:<Eye size={18}/>}</button>
            </div>
            <small>Код выдаёт преподаватель один раз. Используйте его во всех тестах; сданные работы попадут в вашу историю. Не передавайте код другим.</small>
          </div> : <React.Fragment key="guest">
            <Field label="Имя и фамилия"><input name="name" minLength={2} maxLength={80} autoComplete="off"
              placeholder="Например, Ирина Климова" required disabled={busy}/></Field>
            <div className="field">
              <label htmlFor="stu-pin">ПИН-код</label>
              <div className="stu-pin">
                <input name="pin" id="stu-pin" type={shown?"text":"password"} inputMode="numeric" placeholder="4–8 цифр"
                  pattern="[0-9]{4,8}" minLength={4} maxLength={8} autoComplete="off" required disabled={busy}/>
                <button type="button" className="icon-btn" onClick={()=>setShown(!shown)}
                  aria-label={shown?"Скрыть ПИН-код":"Показать ПИН-код"}>{shown?<EyeOff size={18}/>:<Eye size={18}/>}</button>
              </div>
              <small>{closed?"Введите те же имя и ПИН, что при первом входе.":"Придумайте ПИН из 4–8 цифр. Этот вариант не связывает новые работы с постоянной карточкой автоматически."}</small>
            </div>
          </React.Fragment>}
          <ErrorLine error={error}/>
          <Submit type="submit" busy={busy}>{closed?"Посмотреть работу":"Войти в работу"}<ArrowRight size={17}/></Submit>
        </form>
      </section>
      {!closed&&<p className="stu-tip">Ответы сохраняются автоматически. Учитель видит их ещё до сдачи работы.</p>}
    </main>
  )
}

/* Post-submission practice. This component has no write path to the graded attempt. */
function makePulseReview(React,AnswerField,complete,readable,solution,shortDate,time,spentTime=()=>''){
  const h=React.createElement;
  const css=`
  .ew-report{--pr-blue:#2854dc;--pr-ink:#17233a;--pr-dim:#5a6980;--pr-green:#007354;
    min-width:0;display:grid;grid-template-columns:minmax(0,1fr);gap:16px;color:var(--pr-ink)}
  .ew-report :is(h2,h3,p){margin:0}
  .ew-report .ew-lead{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:16px;background:linear-gradient(140deg,#fff,#f4f8ff);border-color:#dbe4fb}
  .ew-report .ew-status{display:flex;align-items:center;gap:7px;color:var(--pr-green);font-weight:700;font-size:14px}
  .ew-report .ew-tag{font-size:13px;font-weight:600;color:var(--pr-dim);line-height:1.48}
  .ew-report .ew-big{font-size:clamp(26px,6.8vw,37px);font-weight:800;line-height:1.15;letter-spacing:-.03em;margin:8px 0 4px;font-variant-numeric:tabular-nums}
  .ew-report .ew-ring{border-radius:50%;width:clamp(90px,24vw,124px);aspect-ratio:1;display:grid;place-items:center;color:var(--pr-blue);padding:8px}
  .ew-report .ew-ring b{font-size:clamp(16px,4.6vw,23px);background:#fff;display:grid;place-items:center;width:100%;height:100%;border-radius:50%;letter-spacing:-.035em}
  .ew-report .ew-totals{display:flex;flex-wrap:wrap;gap:9px 15px;font-size:14px;line-height:1.5;padding-top:14px;border-top:1px solid #dfe7f6}
  .ew-report .ew-full{grid-column:1/-1}
  .ew-report .ew-call{display:grid;gap:7px}
  .ew-report .ew-call .btn{width:100%;min-height:48px}
  .ew-report .ew-call small{text-align:center}
  .ew-report .ew-why{display:grid;gap:5px;border-left:3px solid #5b7fea;background:#f1f5ff;border-radius:0 10px 10px 0;padding:12px 14px;line-height:1.55;font-size:15px;margin-top:12px;white-space:pre-wrap}
  .ew-report .ew-why strong{color:#23489a;font-size:14px}
  .ew-report .ew-key{white-space:pre-wrap;line-height:1.5}
  .ew-report .ew-meta{display:flex;justify-content:space-between;flex-wrap:wrap;align-items:center;gap:8px}
  .ew-report .ew-filters{display:flex;gap:6px;flex-wrap:wrap}
  .ew-report .ew-filters button{color:var(--pr-dim);font-weight:600;padding:8px 12px;border:1px solid #dce2ef;border-radius:10px;background:white;font-size:14px}
  .ew-report .ew-filters button[aria-pressed=true]{color:#2248b2;background:#eaf0ff;border-color:#bdccfa}
  .ew-report .ew-hint{margin-top:12px;white-space:pre-wrap;font-size:14px;color:var(--pr-dim);line-height:1.5}
  .ew-report .stu-review h3{margin:10px 0 12px;line-height:1.45;white-space:pre-wrap;font-size:18px}
  .ew-report .ew-own{white-space:pre-wrap;line-height:1.55;margin-top:4px}
  .ew-report .ew-practice{display:grid;min-width:0;gap:14px;grid-template-columns:minmax(0,1fr)}
  .ew-report .ew-practice .qnav{margin:0;padding:0;display:block;overflow:visible;max-height:none;font-size:14px;font-weight:700;color:#3057ca}
  .ew-report .ew-practice .qnav .current{background:transparent;color:inherit;border:none}
  .ew-report .ew-track{height:6px;border-radius:6px;background:#e5ebfb;overflow:hidden}
  .ew-report .ew-track i{display:block;background:#315fe2;height:100%}
  .ew-report .ew-question{font-size:19px;line-height:1.5;white-space:pre-wrap;margin:0}
  .ew-report .ew-actions{display:flex;gap:10px;flex-wrap:wrap}
  .ew-report .ew-actions .btn{flex:1 1 145px;white-space:normal;height:auto;min-height:44px}
  .ew-report .ew-back{color:#2955bc;font-size:14px;min-height:36px;background:none;border:none;font-weight:600}
  .ew-report .ew-line{font-size:15px;line-height:1.55;white-space:pre-wrap}
  .ew-report .ew-ok{color:var(--pr-green)}.ew-report .ew-less{color:#a0471b}
  .ew-report .ew-tail{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:6px}
  .ew-report button{touch-action:manipulation}
  @media(max-width:440px){.ew-report .ew-lead{gap:12px 8px;padding:17px}.ew-report .ew-totals{font-size:13px;gap:4px 12px}.ew-report .ew-tag{font-size:12px}.ew-report .ew-ring{padding:6px}.ew-report .ew-why{padding:10px 12px}.ew-report .ew-practice{padding:16px}}
  `;
  const fmt=x=>Number(x).toLocaleString('ru-RU',{maximumFractionDigits:2});
  const text=(x)=>String(x??'');
  const norm=(v,advanced=false)=>{
    let s=text(v).trim().toLowerCase().replace(/\s+/gu,' ').replace(/ё/g,'е').replace(/−/g,'-').replace(/ß/g,'ss');
    if(advanced)s=s.replace(/[‘’]/g,"'");
    if(/^[+-] \d+(?:[.,]\d+)?$/.test(s))s=s.replace(' ','');
    if(/^[+-]?\d+(?:[.,]\d+)?$/.test(s))s=s.replace(',','.');
    return s;
  };
  function array(s){try{const a=JSON.parse(s);return Array.isArray(a)?a:[]}catch{return []}}
  function self(q){return q.type==='open'||q.practiceMode==='manual'||q.practiceMode==='intelligent'||(['short','blank'].includes(q.type)&&!q.answer)}
  function assess(q,v){
    const choices=array(v),key=q.key||[];
    if(self(q))return {ok:null};
    if(q.type==='multi'){
      const missing=key.filter(k=>!choices.includes(k)),extra=choices.filter(k=>!key.includes(k));
      return {ok:!missing.length&&!extra.length,detail:[missing.length?'Пропущено — '+missing.map(k=>q.options[k]).join(' · '):'',extra.length?'Лишний выбор — '+extra.map(k=>q.options[k]).join(' · '):''].filter(Boolean).join('\n')};
    }
    if(q.type==='match'||q.type==='gaps'){
      const match=q.type==='match',wrong=[];
      const keys=match?key:(q.gaps||[]);
      keys.forEach((k,i)=>{
        const valid=match?choices[i]===k:k.some(x=>norm(x,true)===norm(choices[i],true));
        if(!valid)wrong.push((match?q.left[i]:'Пропуск '+(i+1))+'   ·   '+((match?q.options[choices[i]]:choices[i])||'…')+'  →  '+(match?q.options[k]:k[0]));
      });
      return {ok:!wrong.length,detail:wrong.join('\n')};
    }
    if(q.type==='order'){
      const wrong=key.findIndex((k,i)=>q.options[k]!==q.options[choices[i]]);
      return {ok:wrong===-1,detail:wrong<0?'':'Первое расхождение на позиции '+(wrong+1)+'. Здесь нужен фрагмент «'+q.options[key[wrong]]+'».'};
    }
    if(q.type==='tf'||q.type==='choice')return {ok:v===q.answer};
    const clean=s=>q.practiceMode==='strict'?text(s).trim().normalize('NFC'):norm(s,q.type==='correction');
    return {ok:[q.answer,...(q.alternatives||[])].some(a=>clean(a)===clean(v))};
  }
  function primary(q){
    if(['short','blank','correction','open'].includes(q.type))return q.answer||'';
    if(q.type==='gaps')return (q.gaps||[]).map((a,i)=>(i+1)+'. '+a[0]).join('\n');
    return solution(q);
  }
  const button=(label,click,kind='btn primary',disabled=false)=>h('button',{type:'button',className:kind,onClick:click,disabled},label);
  const tag=t=>h('span',{className:'ew-tag'},t);
  const line=t=>h('p',{className:'ew-line'},t);
  function why(q,v){
    const {detail}=assess(q,v);
    const note=text(q.studentTip).trim();
    const guidance=({
      open:'Сравни свой ответ с образцом. Проверь, все ли пункты задания раскрыты. Формулировки могут отличаться.',
      multi:'Для полного балла нужно выбрать все подходящие варианты без лишних.',
      match:'Слева указан пункт задания. После стрелки стоит верная пара.',
      gaps:'Каждый пропуск проверяется отдельно. Сверь нужные слова с контекстом.',
      order:'Проверь порядок всех фрагментов от начала до конца предложения.',
      correction:'Сравни предложение с исправленным вариантом и проверь форму слов и пунктуацию.',
      short:'Сравни написание и порядок слов. Если твой вариант тоже подходит по смыслу, обсуди его с преподавателем.',
      blank:'Проверь написание и форму слова в контексте предложения.',
      tf:'Сравни смысл утверждения с условием и проверь, нет ли отрицания.',
      choice:'Сопоставь выбранный и правильный варианты с условием. Обрати внимание на слова, которыми они отличаются.'
    })[q.type];
    return h('div',{className:'ew-why'},
      h('strong',null,note?(self(q)?'На что обратить внимание':'Разбор ответа'):'Как проверить ответ'),
      detail&&line(detail),
      note?line(note):line('Объяснение правила для этого задания ещё не добавлено преподавателем.'),
      !note&&guidance&&line(guidance));
  }
  function compare(q,v,wrong){
    const key=primary(q);
    return h('div',null,tag('Твой ответ'),h('p',{className:'ew-own'},readable(q,v)||'Нет ответа'),
      key&&h('div',{className:'stu-key ew-key'},h('b',null,self(q)?'Пример ответа':'Правильный ответ'),key),
      wrong&&why(q,v));
  }
  function summary(work,student,bad,start){
    const all=work.questions,grades=student.grades;
    const max=all.reduce((s,q)=>s+q.points,0),points=Number(grades.reduce((s,g)=>s+(g||0),0).toFixed(2));
    const pending=all.filter((q,i)=>grades[i]==null).length;
    const percent=max?Math.min(100,100*points/max):0;
    const partial=bad.filter(i=>grades[i]>0).length;
    return h('section',{className:'surface pad ew-lead'},
      h('div',null,h('div',{className:'ew-status'},student.finishedByTeacher?'Работу завершил преподаватель':'✓  Работа сдана'),h('div',{className:'ew-big'},fmt(points)+' / '+fmt(max)),
        tag(pending?'Баллы за проверенные ответы':'Набрано баллов'),h('div',{className:'ew-tag'},shortDate(student.submittedAt)+' в '+time(student.submittedAt)),
        spentTime(student)&&h('div',{className:'ew-tag'},'Время выполнения: '+spentTime(student))),
      pending?h('div',null,tag('На проверке'),h('div',{className:'ew-big'},pending)):
      h('div',{className:'ew-ring',style:{background:'conic-gradient(#315ce3 '+percent+'%,#e1e8fa 0)'},'aria-label':'Итоговый результат'},h('b',null,fmt(percent)+'%')),
      h('div',{className:'ew-full ew-totals'},h('span',{className:'ew-ok'},'Верно · '+(all.length-bad.length-pending)),h('span',{className:'ew-less'},'Частично · '+partial),h('span',{className:'stu-wrong'},'Ошибок · '+(bad.length-partial))),
      pending>0&&h('p',{className:'ew-full ew-tag'},'Итоговый процент появится после проверки всех ответов.'),
      bad.length?work.practiceEnabled!==false&&h('div',{className:'ew-full ew-call'},button('Работа над ошибками · '+bad.length,()=>start(bad)),h('small',{className:'ew-tag'},'Тренировка не меняет оценку. Прогресс хранится до обновления страницы.')):
      !pending&&h('b',{className:'ew-full ew-ok'},'Все задания выполнены верно.'));
  }
  function results({work,student}){
    const questions=work.questions,grades=student.grades;
    const bad=questions.map((q,i)=>i).filter(i=>grades[i]!=null&&grades[i]<questions[i].points);
    const direct=work.practiceEnabled!==false&&typeof window!=='undefined'&&window.location?.search==='?cabinet=1'&&window.location.hash==='#practice';
    function round(ids){return {ids:[...ids],pos:0,answer:'',seen:false,missed:[],done:false}}
    const [practice,setPractice]=React.useState(()=>direct&&bad.length?round(bad):null);
    const [only,setOnly]=React.useState(false);
    const [resume,setResume]=React.useState(null);
    const [anchor,setAnchor]=React.useState(direct&&bad.length?1:0);
    React.useEffect(()=>{
      if(direct)window.history.replaceState(window.history.state,'',window.location.pathname+window.location.search);
    },[]);
    const region=React.useRef(null);
    React.useEffect(()=>{
      if(anchor&&region.current){region.current.scrollIntoView({block:'start'});region.current.focus({preventScroll:true})}
    },[anchor]);
    const top=()=>setAnchor(n=>n+1);
    function start(ids){
      if(!ids.length)return;
      setPractice(round(ids));top();
    }
    const root=(...children)=>h('div',{className:'ew-report',ref:region,tabIndex:-1,style:{scrollMarginTop:'16px'}},h('style',null,css),...children);
    function back(){
      if(practice&&!practice.done&&practice.ids.length>1)setResume(practice);
      setPractice(null);top();
    }
    if(practice){
      const p=practice,idx=p.ids[p.pos],q=questions[idx],n=p.ids.length;
      if(p.done){
        return root(h('section',{className:'surface pad ew-practice'},tag('Тренировка завершена'),h('h2',null,'Выполнено верно · '+(n-p.missed.length)+' из '+n),
          line(p.missed.length?'Осталось повторить заданий — '+p.missed.length+'.':'Все задания этого раунда разобраны.'),
          tag('Включая самопроверку. Оценка за тест осталась прежней.'),
          h('div',{className:'ew-actions'},p.missed.length>0&&button('Повторить трудные',()=>start(p.missed)),button('К результатам',back,'btn secondary'))));
      }
      const isSelf=self(q), verdict=p.seen?assess(q,p.answer):null;
      function next(ok){
        const missed=ok?p.missed:[...p.missed,idx];
        if(p.pos+1===n)setPractice({...p,done:true,missed});
        else setPractice({...p,missed,pos:p.pos+1,answer:'',seen:false});
        top();
      }
      const check=()=>{if(complete(q,p.answer)){setPractice({...p,seen:true});top()}};
      return root(h('section',{className:'surface pad ew-practice',key:idx},
        h('div',{className:'ew-meta'},h('div',{className:'qnav'},h('span',{className:'current'},'Задание '+(p.pos+1)+' из '+n)),button('К результатам',back,'ew-back')),
        h('div',{className:'ew-track'},h('i',{style:{width:(100*(p.pos+Number(p.seen))/n)+'%'}})),
        tag('Вопрос '+(idx+1)+' · Работа над ошибками'),
        q.instruction&&line(q.instruction),
        (q.type!=='gaps'||p.seen)&&h('h2',{className:'ew-question'},q.prompt),
        !p.seen?h(React.Fragment,null,
          h(AnswerField,{q,value:p.answer,onChange:v=>setPractice(old=>old&&!old.seen&&old.ids[old.pos]===idx?{...old,answer:v}:old),disabled:false}),
          h('div',{className:'ew-actions'},button(isSelf?'Сверить с образцом':'Проверить',check,'btn primary',!complete(q,p.answer)),button('Пропустить',()=>next(false),'btn secondary')),
          tag('Пропущенное задание можно повторить в конце раунда.')):
        h(React.Fragment,null,
          h('strong',{role:'status',className:isSelf?'':verdict.ok?'ew-ok':'ew-less'},isSelf?'Самопроверка':verdict.ok?'Верно!':'Есть ошибка'),
          compare(q,p.answer,!verdict.ok||isSelf),
          h('div',{className:'ew-actions'},isSelf?button('Мой ответ подходит',()=>next(true)):button(p.pos+1===n?'Завершить раунд':'Далее',()=>next(verdict.ok)),
            isSelf&&button('Ещё повторю',()=>next(false),'btn secondary'),
            !verdict.ok&&button('Попробовать снова',()=>{setPractice({...p,seen:false,answer:''});top()},'btn secondary')))));
    }
    return root(summary(work,student,bad,ids=>{setResume(null);start(ids)}),
      resume&&button('Продолжить тренировку · '+(resume.pos+1)+' из '+resume.ids.length,()=>{setPractice(resume);setResume(null);top()},'btn secondary'),
      student.feedback&&h('section',{className:'surface pad stu-comment'},h('h3',null,'Комментарий учителя'),line(student.feedback)),
      h('div',{className:'ew-meta'},h('h2',null,'Ваши ответы'),bad.length>0&&h('div',{className:'ew-filters'},
        ...[false,true].map(flag=>h('button',{type:'button',key:String(flag),'aria-pressed':only===flag,onClick:()=>setOnly(flag)},flag?'С ошибками · '+bad.length:'Все · '+questions.length)))),
      ...questions.map((q,i)=>{
        const g=grades[i],wrong=bad.includes(i),v=student.answers[i];
        if(only&&bad.length&&!wrong)return null;
        return h('article',{className:'surface pad stu-review',key:i},
          h('div',{className:'ew-meta'},tag('Вопрос '+(i+1)),h('b',{className:g==null?'stu-wait':wrong?g>0?'ew-less':'stu-wrong':'ew-ok'},g==null?'На проверке':fmt(g)+' из '+fmt(q.points))),
          q.instruction&&h('div',{className:'ew-hint'},q.instruction),h('h3',null,q.prompt),
          (wrong||q.type==='open'&&g!=null)?compare(q,v,wrong):line(readable(q,v)||'Нет ответа'),
          wrong&&work.practiceEnabled!==false&&h('div',{className:'ew-tail'},button('Повторить задание',()=>start([i]),'ew-back')));
      }));
  }
  return results;
}

const PracticeReport=makePulseReview(React,AnswerField,complete,readable,solution,shortDate,time,spent)
function Review({ work, student, submitted }) {
  if(submitted&&work.showResults)
    return <PracticeReport key={JSON.stringify([student.id,student.submittedAt,student.grades,work.practiceEnabled])} work={work} student={student}/>

  const visible = !!(submitted && work.showResults)
  const waiting = visible && pending(student)
  const format = (n) => n.toLocaleString("ru-RU", { maximumFractionDigits: 2 })
  return (
    <>
      <section className="surface pad stu-summary">
        <div className="stu-complete">{submitted ? <Check size={28} /> : <LockKeyhole size={24} />}</div>
        <div>
          <h2>{submitted ? "Работа сдана" : "Приём ответов завершён"}</h2>
          {submitted ? (
            <p className="muted">
              {shortDate(student.submittedAt)} в {time(student.submittedAt)}
              {spent(student) && " · время выполнения: " + spent(student)}
            </p>
          ) : (
            <p className="muted">Вы не успели сдать работу. Учитель видит все сохранённые ответы.</p>
          )}
        </div>
        {visible && (
          <div className="stu-score">
            <strong>
              {format(score(student))} / {total(work)}
            </strong>
            <span>{waiting ? "Баллы за проверенные ответы" : "Набрано баллов"}</span>
          </div>
        )}
        {waiting && (
          <p className="stu-wide muted">
            Часть ответов ещё проверяет учитель. Баллы обновятся автоматически.
          </p>
        )}
        {submitted && !visible && <p className="stu-wide muted">Учитель пока не открыл результаты.</p>}
      </section>
      {visible && student.feedback && (
        <section className="surface pad stu-comment">
          <h3 className="row">
            <MessageSquareText size={18} />
            Комментарий учителя
          </h3>
          <p>{student.feedback}</p>
        </section>
      )}
      <h2>Ваши ответы</h2>
      {work.questions.map((q, i) => {
        const grade = student.grades?.[i]
        const correct = grade === q.points
        return (
          <article className="surface pad stu-review" key={i}>
            <div className="row spread">
              <span className="muted">Вопрос {i + 1}</span>
              {visible && (
                <b className={grade == null ? "stu-wait" : correct ? "stu-correct" : "stu-wrong"}>
                  {grade == null ? (
                    "На проверке"
                  ) : (
                    <>
                      {correct && <CircleCheck size={16} />}
                      {format(grade)} из {q.points}
                    </>
                  )}
                </b>
              )}
            </div>
            <h3>{q.prompt}</h3>
            <p>{readable(q, student.answers[i]) || "Нет ответа"}</p>
            {visible && (!correct || q.type === "open") && solution(q) && (
              <div className="stu-key">
                <b>{q.type === "open" ? "Пример ответа" : "Правильный ответ"}</b>
                <p>{solution(q)}</p>
              </div>
            )}
          </article>
        )
      })}
    </>
  )
}

// Three-way merge. Edits in different questions can be combined automatically.
// A pupil explicitly resolves conflicting changes to the same answer.
function merge(base, local, remote, unresolved = []) {
  const conflicts = []
  const answers = remote.map((answer, i) => {
    if (local[i] === base[i] || local[i] === answer) return answer
    if (answer !== base[i] || unresolved.includes(i)) conflicts.push(i)
    return local[i]
  })
  return { answers, conflicts }
}

const active = ({ work, student }) => work.status === "active" && !student.submittedAt
// Paused: poll often to notice the teacher's permission. Traffic saving applies only to ngrok.
const idleSyncDelay = (state) => {
  if (state.work.controlState?.paused) return 5000
  if (state.work.eco && isNgrok()) return active(state) ? 120000 : 300000
  return isNgrok() ? (active(state) ? 60000 : 120000) : 5000
}
const changed = ({ student, answers }) => answers.some((a, i) => a !== student.answers[i])
const cacheKey = (student) => "pulse-draft-" + student.id + (student.homeworkAttempt ? "-hw-" + student.homeworkAttempt : "")

function initialState(data) {
  const { student } = data
  const state = { ...data, answers: student.answers, conflicts: [], error: "", action: "", celebration: null }
  if (!student.submittedAt) {
    try {
      const draft = JSON.parse(sessionStorage.getItem(cacheKey(student)))
      if (
        draft &&
        [draft.base, draft.answers].every(
          (a) =>
            Array.isArray(a) &&
            a.length === student.answers.length &&
            a.every((v) => typeof v === "string"),
        )
      ) {
        return { ...state, ...merge(draft.base, draft.answers, student.answers, draft.conflicts || []) }
      }
    } catch {
      /* Storage can be disabled by the browser. */
    }
  }
  return state
}

function cache(s) {
  try {
    if (changed(s)) {
      sessionStorage.setItem(
        cacheKey(s.student),
        JSON.stringify({
          base: s.student.answers,
          answers: s.answers,
          conflicts: s.conflicts,
        }),
      )
    } else sessionStorage.removeItem(cacheKey(s.student))
  } catch {
    /* The in-memory queue and navigation guard still work. */
  }
}

function useAttempt(endpoint, initial, onExit) {
  // Traffic saving: send changes together, at most 4 s after the first unsent one.
  const burstStart = useRef(null)
  function batchDelay(view, normal) {
    if (!view.work.eco || !isNgrok()) return normal
    const now = Date.now()
    if (burstStart.current === null) burstStart.current = now
    return Math.max(0, Math.min(1500, 4000 - (now - burstStart.current)))
  }
  const [view, setView] = useState(() => initialState(initial))
  const state = useRef(view)
  const mounted = useRef(false)
  const running = useRef(false)
  const timer = useRef()
  const lastSync = useRef(0)
  const celebrated = useRef(new Set())

  function update(patch) {
    if (!mounted.current) return
    const current=state.current.work, incoming=patch.work
    if(incoming && ((incoming.controlRevision||0)<(current.controlRevision||0) ||
       ((incoming.controlRevision||0)===(current.controlRevision||0) && (incoming.controlState?.seq||0)<(current.controlState?.seq||0))))
      patch={...patch,work:{...incoming,control:current.control,controlRevision:current.controlRevision,controlState:current.controlState}}
    state.current = { ...state.current, ...patch }
    setView(state.current)
    cache(state.current)
  }
  function schedule(delay = 0) {
    clearTimeout(timer.current)
    timer.current = setTimeout(sync, delay)
  }
  function change(index, value) {
    const s = state.current
    if (!active(s) || s.action || s.conflicts.length || s.invalid) return
    const answers = s.answers.slice()
    answers[index] = value
    update({ answers })
    // Bound debounce latency even when the pupil keeps typing continuously.
    schedule(
      batchDelay(
        s,
        s.work.questions[index].type === "choice"
          ? 0
          : Math.max(0, Math.min(300, 1000 - (Date.now() - lastSync.current))),
      ),
    )
  }
  function resolve(useLocal) {
    const { answers, conflicts, student } = state.current
    update({
      answers: answers.map((a, i) => (useLocal || !conflicts.includes(i) ? a : student.answers[i])),
      conflicts: [],
      error: "",
    })
    schedule()
  }
  function request(action) {
    if (state.current.action) return
    update({ action })
    schedule()
  }

  // Only one PATCH at a time. New keystrokes during a save remain in the local
  // queue. Server-side revision and identity checks also protect other tabs.
  async function sync() {
    const start = state.current
    if (!mounted.current || running.current || start.invalid) return
    burstStart.current = null
    running.current = true
    lastSync.current = Date.now()
    const { student, action, answers } = start
    const identity = { studentId: student.id, homeworkAttempt: student.homeworkAttempt }
    const submit = action === "submit"
    // While paused only the identity is sent; answers wait in this tab.
    const send =
      !start.work.controlState?.paused && active(start) && !start.conflicts.length && (changed(start) || submit)
    const body = send ? { ...identity, revisionNumber: student.revisionNumber, answers, submit } : identity
    // Idle heartbeat only: edits and submission still schedule immediate sync.
    let delay = idleSyncDelay(start)
    try {
      let data,
        stale = false
      try {
        data = await api(endpoint, "PATCH", body)
      } catch (err) {
        if (err.status !== 409) throw err
        stale = true
        data = await api(endpoint, "PATCH", identity)
      }
      if (!mounted.current) return
      if (data.student?.id !== student.id || data.student?.homeworkAttempt !== student.homeworkAttempt) {
        update({ invalid: true, action: "", error: "Участник сменился. Снова войдите в работу." })
        return
      }
      const s = state.current
      const base = send && !stale ? answers : student.answers
      const remote = data.student.answers
      const merged = data.student.submittedAt
        ? { answers: remote, conflicts: [] }
        : merge(base, s.answers, remote, s.conflicts)
      const different = merged.answers.some((a, i) => a !== s.answers[i])
      const blocked = !active(data) || merged.conflicts.length > 0
      const queued = s.action && !action
      const interrupted = (queued && s.action === "submit" && different) || (submit && stale)
      const nextAction = queued && !blocked && !interrupted ? s.action : ""
      const unsaved = changed({ ...data, ...merged })
      if (action === "logout" && (!unsaved || !active(start) || start.conflicts.length)) {
        await api(endpoint + "/logout", "POST", identity)
        cache({ ...data, answers: remote })
        onExit()
        return
      }
      update({
        ...data,
        ...merged,
        celebration:
          send && submit && !stale && !student.submittedAt && data.student.submittedAt && !data.student.finishedByTeacher
            ? claimCelebration(data, celebrated.current)
            : s.celebration,
        action: nextAction,
        notice:
          interrupted && !blocked
            ? "Ответы изменились. Проверьте их и сдайте работу ещё раз."
            : data.student.submittedAt
              ? ""
              : s.notice,
        error: "",
      })
      delay = idleSyncDelay(data)
      if (nextAction) delay = 0
      else if (unsaved && !blocked && !data.work.controlState?.paused) delay = 200
      if (active(start) !== active(data)) window.scrollTo(0, 0)
    } catch (err) {
      update({ error: err.message, action: "", invalid: [401, 404].includes(err.status) })
      delay = isNgrok() ? 30000 : 3000
    } finally {
      running.current = false
      if (mounted.current && !state.current.invalid) schedule(delay)
    }
  }

  useEffect(() => {
    mounted.current = true
    schedule()
    function resume() {
      if (!document.hidden) schedule()
      else if (changed(state.current)) sync()
    }
    function guard(e) {
      const s = state.current
      if (!s.invalid && (changed(s) || s.action === "submit")) {
        e.preventDefault()
        e.returnValue = ""
      }
    }
    window.addEventListener("online", resume)
    window.addEventListener("beforeunload", guard)
    document.addEventListener("visibilitychange", resume)
    return () => {
      mounted.current = false
      clearTimeout(timer.current)
      window.removeEventListener("online", resume)
      window.removeEventListener("beforeunload", guard)
      document.removeEventListener("visibilitychange", resume)
    }
  }, [])
  // Metadata only: never replace answers, question order or audio components.
  useEffect(() => {
    let stopped=false, polling=false
    async function pollControl(){
      const start=state.current
      if(stopped||polling||start.invalid||start.student.submittedAt)return
      polling=true
      try{
        const policy=await api(endpoint,"PATCH",{studentId:start.student.id,homeworkAttempt:start.student.homeworkAttempt,controlSync:true})
        if(!stopped&&mounted.current&&state.current.student.id===start.student.id&&state.current.student.startedAt===start.student.startedAt&&policy.control){
          const {status,...metadata}=policy
          const before=state.current.work
          update({work:{...before,...metadata}})
          if(status!==before.status || (metadata.controlRevision||0)!==(before.controlRevision||0) || (before.controlState?.paused&&!metadata.controlState?.paused))schedule()
        }
      }catch{/* The normal answer sync reports connection and identity errors. */}
      finally{polling=false}
    }
    const pollTimer=setInterval(pollControl,5000)
    return ()=>{stopped=true;clearInterval(pollTimer)}
  },[endpoint])
  return { view, change, request, resolve, retry: () => schedule(), dismissCelebration: () => update({ celebration: null }) }
}

// The recording is downloaded only when asked for, to save tunnel traffic.
function Listening({ endpoint, number, title, hint }) {
  const [url, setUrl] = useState("")
  const [state, setState] = useState("")
  async function load() {
    setState("load")
    try {
      const ngrok = /\.ngrok-free\.(?:dev|app)$/.test(location.hostname)
      const r = await fetch("/api/" + endpoint + "/audio/" + number, {
        cache: "no-cache",
        headers: ngrok ? { "ngrok-skip-browser-warning": "1" } : {},
      })
      if (!r.ok) throw Error()
      setUrl(URL.createObjectURL(await r.blob()))
      setState("")
    } catch {
      setState("error")
    }
  }
  useEffect(() => () => url && URL.revokeObjectURL(url), [url])
  return (
    <section className="surface pad stack stu-audio">
      <h3>{title}</h3>
      {url ? (
        <ListeningPlayer src={url} label={title} student hint={hint}/>
      ) : (
        <button type="button" className="btn primary" disabled={state === "load"} onClick={load}>
          {state === "load" ? "Загружаю запись…" : "Загрузить запись"}
        </button>
      )}
      {state === "error" && <p>Не удалось загрузить запись. Проверьте связь и нажмите ещё раз.</p>}
    </section>
  )
}

// One recording at a time, pinned above the question it belongs to. All players stay mounted,
// so a loaded recording is not downloaded again when the pupil switches between them.
function Recordings({ endpoint, numbers, instruction, hint }) {
  const wanted = Number(/^Recordings? (\d+)/.exec(instruction || "")?.[1]) || 0
  const [chosen, setChosen] = useState(0)
  const box = useRef(null)
  useEffect(() => {
    const track = numbers.indexOf(wanted)
    if (track >= 0) setChosen(track)
    else if (wanted >= 1 && wanted <= numbers.length) setChosen(wanted - 1)
  }, [wanted, instruction, numbers.join(",")])
  const current = Math.min(chosen, numbers.length - 1)
  const pauseOthers = (keep) => box.current?.querySelectorAll("audio").forEach((a) => a !== keep && a.pause())
  useEffect(() => pauseOthers(box.current?.querySelector("[data-current] audio")), [current])
  return (
    <div className="stu-player" ref={box} onPlayCapture={(e) => pauseOthers(e.target)}>
      {numbers.length > 1 && (
        <div className="stu-tracks" role="group" aria-label="Записи">
          <span className="muted">Запись</span>
          {numbers.map((number, i) => (
            <button key={number} type="button" aria-pressed={i === current} onClick={() => setChosen(i)}>
              {number === 0 ? "Старая" : number}
            </button>
          ))}
        </div>
      )}
      {numbers.map((number, i) => (
        <div key={number} hidden={i !== current} data-current={i === current ? "" : undefined}>
          <Listening
            endpoint={endpoint}
            number={number}
            title={number === 0 ? "Старая запись" : "Запись " + number}
            hint={hint}
          />
        </div>
      ))}
    </div>
  )
}

function Attempt({ endpoint, initial, onExit }) {
  const { view, change, request, resolve, retry, dismissCelebration } = useAttempt(endpoint, initial, onExit)
  const { student, work, action, answers, conflicts, invalid, error, notice } = view
  const screenControl=usePulseControl(React, endpoint, view, !invalid, retry)
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      answers.findIndex((a, j) => !complete(work.questions[j], a)),
    ),
  )
  const [dialog, setDialog] = useState("")
  const [missing, setMissing] = useState(false)
  const main = useRef(null)
  const editable = active(view)
  const listening = !invalid && Array.isArray(work.audio) && work.audio.length > 0
  const audioGuide = useAudioGuide(student.name, listening && editable)
  const dirty = changed(view)
  const next = answers.findIndex((a, j) => !complete(work.questions[j], a))
  const leaving = dialog === "logout"
  const disabled = !!action || !!conflicts.length
  const cancel = () => setDialog("")
  useEffect(() => {
    if (!editable || conflicts.length) setDialog((d) => (d === "submit" ? "" : d))
  }, [editable, conflicts.length])
  useEffect(() => {
    const nav = main.current?.querySelector(".qnav")
    if (nav && nav.scrollHeight > nav.clientHeight) {
      nav.querySelector(".current")?.scrollIntoView({ block: "nearest" })
    }
  }, [index, editable])
  function finish() {
    if (next < 0) setDialog("submit")
    else {
      setIndex(next)
      setMissing(true)
      const sheet = main.current?.querySelector(".sheet.pinned")
      if (sheet) sheet.scrollIntoView({ block: "start" })
      else window.scrollTo(0, 0)
    }
  }
  function confirm() {
    cancel()
    if (!leaving && next >= 0) return finish()
    request(dialog)
  }
  if (invalid)
    return (
      <>
        <TopBar />
        <main className="narrow stu-main">
          <Empty icon={Unplug} title="Работа недоступна">
            <p>{error}</p>
            <button className="btn secondary" onClick={onExit}>
              Обновить страницу
            </button>
          </Empty>
        </main>
      </>
    )
  return (
    <>
      <TopBar student={student} onExit={() => setDialog("logout")} busy={!!action} />
      <main className="narrow stu-main" ref={main}>
        <div className="row spread stu-meta">
          <span className="muted">{label(work) || "Задание"}</span>
          {editable && !error && !conflicts.length && (
            <span className={"stu-saved" + (dirty ? " stu-saving" : "")} role="status">
              {dirty ? (
                <>
                  <RefreshCw size={15} className="spin" />
                  Сохранение…
                </>
              ) : (
                <>
                  <CloudCheck size={17} />
                  Сохранено
                </>
              )}
            </span>
          )}
        </div>
        <h1>{work.title}</h1>
        {listening && (
          <button type="button" className="btn secondary small audio-guide-open" onClick={audioGuide.show}
            aria-label="Инструкция к заданию с аудио / Qoʻllanma">
            <b aria-hidden="true">?</b> {audioGuide.lang === "uz" ? "Qoʻllanma" : "Инструкция"}
          </button>
        )}
        {screenControl.screenNeeded && <section className="pc-screen" aria-label="Полный экран">
          <span>Для полного экрана нажмите кнопку. Ожидание нажатия не считается нарушением.</span>
          <button type="button" className="btn primary small" onClick={screenControl.requestScreen}>Включить полный экран</button>
        </section>}
        {error && (
          <div className="stu-alert">
            <ErrorLine error={error} />
            {dirty && <p>Последние изменения ещё не сохранены. Не закрывайте вкладку.</p>}
            <button className="btn secondary" onClick={retry}>
              Повторить
            </button>
          </div>
        )}
        {editable && notice && <p className="stu-alert">{notice}</p>}
        {editable && conflicts.length > 0 && (
          <section className="surface pad stack">
            <h3>Ответ изменён на другом устройстве</h3>
            {conflicts.map((i) => (
              <div key={i} className="stu-conflict">
                <b>Вопрос {i + 1}</b>
                <p>Здесь — {readable(work.questions[i], answers[i]) || "нет ответа"}</p>
                <p>На сервере — {readable(work.questions[i], student.answers[i]) || "нет ответа"}</p>
              </div>
            ))}
            <div className="row stu-options">
              <button className="btn primary" onClick={() => resolve(true)}>
                Сохранить мои ответы
              </button>
              <button className="btn secondary" onClick={() => resolve(false)}>
                Взять ответы с сервера
              </button>
            </div>
          </section>
        )}
        {Array.isArray(work.audio) && work.audio.length > 0 && (
          <Recordings
            endpoint={endpoint}
            numbers={work.audio}
            instruction={editable ? work.questions[index]?.instruction : ""}
            hint={guide[audioGuide.lang].hint}
          />
        )}
        {editable ? (
          <AnswerSheet
            pinned={Array.isArray(work.audio) && work.audio.length > 0}
            w={work}
            answers={answers}
            index={index}
            setIndex={setIndex}
            onChange={(i, v) => {
              setMissing(false)
              change(i, v)
            }}
            disabled={disabled}
            busy={action === "submit"}
            finish={finish}
          >
            {missing && next >= 0 && (
              <p role="alert" className="stu-alert">
                Остались пропуски. Ответьте на вопрос {next + 1}, чтобы сдать работу.
              </p>
            )}
          </AnswerSheet>
        ) : (
          <>
            <div className="stu-review-sync row spread">
              <small className="muted">
                {isNgrok() ? (work.eco ? "Результаты обновляются раз в 5 минут." : "Результаты обновляются раз в 2 минуты.") : "Результаты обновляются автоматически."}
                {" Последняя связь: " + time(student.lastSeen)}
              </small>
              <button className="btn secondary" onClick={retry} disabled={!!action}>
                <RefreshCw size={16} /> Обновить результаты
              </button>
            </div>
            {dirty && (
              <p className="stu-alert">
                Приём ответов остановлен. Последние изменения остались в этой вкладке. Ниже показаны ответы,
                которые получил учитель.
              </p>
            )}
            {work.audioScripts?.length > 0 && <section className="surface pad stack student-scripts">
              <h3>Скрипты аудирования</h3>
              {work.audioScripts.map(script => <details key={script.number}>
                <summary>{script.number === 0 ? "Старая запись" : "Запись " + script.number}</summary>
                <VocabularyText script={script} className="student-script-text"/>
              </details>)}
            </section>}
            <Review work={work} student={student} submitted={!!student.submittedAt} />
          </>
        )}
        <button className="text-btn stu-exit" onClick={() => setDialog("logout")} disabled={!!action}>
          <LogOut size={16} /> Выйти из работы
        </button>
      </main>
      {view.celebration && <Celebration key={view.celebration.key} message={view.celebration.message} close={dismissCelebration} />}
      {Array.isArray(work.chat) && (
        <PupilChat key={student.id} endpoint={endpoint} studentId={student.id} initial={work.chat} />
      )}
      {audioGuide.open && <AudioGuide lang={audioGuide.lang} choose={audioGuide.choose} close={audioGuide.close} />}
      {dialog && (
        <Modal title={leaving ? "Выйти из работы?" : "Сдать работу?"} close={cancel}>
          <div className="stack">
            <p>
              {leaving
                ? dirty && (!editable || conflicts.length)
                  ? "Несохранённые изменения будут потеряны. Чтобы вернуться, введите то же имя и ПИН-код."
                  : "Ваши ответы сохранятся. Чтобы вернуться, откройте эту ссылку и введите то же имя и ПИН-код."
                : "Вы ответили на все вопросы. После сдачи изменить ответы можно будет только с разрешения учителя."}
            </p>
            <div className="row stu-options">
              <button className="btn secondary" onClick={cancel}>
                {leaving ? "Остаться" : "Проверить ещё раз"}
              </button>
              <button className="btn primary" onClick={confirm}>
                {leaving ? "Выйти" : "Сдать"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export default function Student({ code }) {
  const endpoint = "join/" + encodeURIComponent(code)
  const [data, setData] = useState(null)
  const [error, setError] = useState("")
  const [refresh, setRefresh] = useState(0)
  const reload = () => {
    setData(null)
    setError("")
    setRefresh((n) => n + 1)
  }
  useEffect(() => {
    let valid = true
    api(endpoint)
      .then((d) => {
        if (valid) setData(d)
      })
      .catch((e) => {
        if (valid) setError(e.message)
      })
    return () => {
      valid = false
    }
  }, [endpoint, refresh])
  useEffect(() => {
    document.title = (data?.work.title || "Вход для ученика") + " · English with Antony"
    window.scrollTo(0, 0)
  }, [data])
  if (data?.student)
    return <Attempt key={data.student.id} endpoint={endpoint} initial={data} onExit={reload} />
  return (
    <>
      <TopBar />
      {error ? (
        <main className="narrow stu-main">
          <Empty title="Не удалось открыть работу" icon={ClipboardList}>
            <p>{error}</p>
            <button className="btn secondary" onClick={reload}>
              Попробовать снова
            </button>
          </Empty>
        </main>
      ) : data ? (
        <Join endpoint={endpoint} work={data.work} onJoin={setData} />
      ) : (
        <Loading />
      )}
    </>
  )
}
