'use strict';
(()=>{
const $=id=>document.getElementById(id);
const el=(tag,cls='',txt='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=txt;return e};
const div=(cls,txt)=>el('div',cls,txt);
const button=(txt,fn,cls='link')=>{let b=el('button',cls,txt);b.type='button';b.onclick=fn;return b};
const action=(txt,fn)=>button(txt,fn,'btn primary');
const input=(type='text',v='',max=240)=>{let e=el('input');e.type=type;e.value=v;e.maxLength=max;return e};
const quantity=(v,max=100)=>{let e=input('number',v);e.min=1;e.max=max;return e};
const field=(label,node)=>{let e=el('label','field',label);e.append(node);return e};
const check=(label,node)=>{let e=el('label');e.append(node,label);return e};
const flex=(...xs)=>{const d=div('flex');d.append(...xs);return d};
const grid=(cls,...xs)=>{const g=div(cls);g.append(...xs);return g};
const options=(e,list)=>{let prev=e.value;e.replaceChildren(...list.map(([v,l])=>new Option(l,v)));if(list.some(([v])=>v===prev))e.value=prev;return e};
const select=(list)=>options(el('select'),list);
const unique=a=>[...new Set(a)].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}));
const levels='A1 A2 B1 B2 C1 C2'.split(' ').map(x=>[x,x]);
const diffs={Easy:'Легко',Medium:'Средне',Hard:'Сложно'};
const kinds={choice:'Один ответ',multi:'Несколько ответов',tf:'True / False',short:'Короткий ответ',open:'Развёрнутый ответ',blank:'Один пропуск',match:'Сопоставление',...PulseAdvanced.kinds};
const topicOf=r=>r.q.topic||'Без темы';
const full='btn secondary',small='btn secondary mini';
let data,idx=new Map(),picked=[],show=20,busy=false,planFilter=()=>true;
let testTitle='',group='',planTopics=new Map(),planSettings={};
const dlg=$('dlg'),body=$('body'),foot=$('foot');
function open(title,...buttons){
 $('heading').textContent=title;body.replaceChildren();foot.replaceChildren(...buttons);$('error').textContent='';
 if(!dlg.open)dlg.showModal();
 body.scrollTop=0;
}
function close(){if(!busy)dlg.close()}
dlg.querySelector('.close').onclick=close;dlg.oncancel=e=>{if(busy)e.preventDefault()};
function notice(msg,bad=false){$('note').textContent=msg;$('note').className=bad?'bad':''}
function fail(s){if(dlg.open)$('error').textContent=s;else{notice(s,true);$('note').scrollIntoView({block:'center'})}}
async function call(action,fields={},ids=[]){
 if(busy)return;
 busy=true;$('bank').setAttribute('aria-busy','true');$('error').textContent='';
 try{
 const v=Object.fromEntries(ids.map(k=>[k,idx.get(k).version]));
 const res=await fetch('/api/bank',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...fields,ids,versions:v})});
 if(res.status===401||res.status===403){location.replace('/');return}
 const json=await res.json();if(!res.ok)throw Error(json.error||'Проверьте настройки.');
 if(action==='draft'){picked=[];dlg.close();$('workspace').hidden=true;notice('Черновик создан. Открываю редактор…');location.replace('/edit/'+json.id);return}
 data=json;idx=new Map(data.items.map(r=>[r.id,r]));
 picked=picked.filter(k=>idx.has(k)&&!idx.get(k).hidden);
 if(action==='add'){reset(false);$('search').value=fields.q.prompt.trim().slice(0,80).split('\n')[0]}
 if(dlg.open)dlg.close();setup();notice({sync:'',add:'Задание сохранено в банке.',tag:'Метки обновлены. Исходные работы сохранены без изменений.',hide:fields.hidden?'Задание в архиве. Вернуть его можно через «Фильтры».':'Задание снова доступно.'}[action]);
 }catch(e){fail(e.message||'Не удалось связаться с сервером. Обновите страницу.')}
 finally{busy=false;$('bank').removeAttribute('aria-busy')}
}
const working=()=>data.items.filter(r=>!r.hidden);
function setup(){
 const list=working(),topics=unique(data.items.map(topicOf)),duplicates=list.reduce((n,r)=>n+Math.max(0,r.sources.length-1),0);
 $('stats').textContent='Заданий в банке · '+list.length+'     /     Тем · '+new Set(list.map(topicOf).filter(t=>t!=='Без темы')).size+'     /     В архиве · '+(data.items.length-list.length)+(duplicates?'     /     Объединено повторов · '+duplicates:'');
 options($('topic'),[['','Все темы'],...topics.map(x=>[x,x])]);
 options($('topics'),topics.filter(x=>x!=='Без темы').map(x=>[x,x]));
 options($('groups'),data.groups.map(x=>[x,x]));
 options($('level'),[['','Все уровни'],...levels,['?','Без уровня']]);
 options($('diff'),[['','Сложность'],...Object.entries(diffs),['?','Не указана']]);
 options($('kind'),[['','Все типы'],...Object.entries(kinds)]);
 options($('source'),[['','Все работы'],...Object.entries(data.works),['own','Вне текущих работ']]);
 $('workspace').hidden=false;$('build').disabled=!list.length;$('newQ').disabled=false;
 render()
}
const norm=s=>String(s).toLowerCase().replace(/\s+/g,' ').trim();
const recent=r=>r.last&&Date.parse(r.last)>Date.now()-30*86400000;
const match=(r,l,d)=>(!l||(l==='?'?!r.levels.length:r.levels.includes(l)))&&(!d||(d==='?'?!r.q.difficulty:r.q.difficulty===d));
function solution(q){
 if(q.type==='match')return q.left.map((x,i)=>x+' → '+q.options[q.key[i]]).join('\n');
 if(q.type==='multi')return q.key.map(i=>q.options[i]).join(' · ');
 return PulseAdvanced.solution(q)||'Свободный ответ. Проверяет преподаватель.'
}
function filtered(){
 const s=norm($('search').value),src=$('source').value,t=$('topic').value;
 const list=data.items.filter(r=>{
 const q=r.q;
 return r.hidden===$('archive').checked&&(!t||t===topicOf(r))&&match(r,$('level').value,$('diff').value)&&
 (!$('kind').value||q.type===$('kind').value)&&(!src||(src==='own'?!r.sources.length:r.sources.includes(src)))&&
 (!$('fresh').checked||!recent(r))&&(!$('wrongs').checked||r.errors>0)&&
 (!s||norm([q.prompt,q.topic,q.instruction,...q.options||[],...q.left||[],solution(q),q.explanation,q.review?.focus].join(' ')).includes(s))
 });
 if($('sort').value==='errors')list.sort((a,b)=>b.errors-a.errors);
 if($('sort').value==='last')list.sort((a,b)=>a.last.localeCompare(b.last));
 if($('sort').value==='copies')list.sort((a,b)=>b.sources.length-a.sources.length);
 return list
}
function tags(r){
 const q=r.q,t=div('tags');
 const tag=(x,c='')=>t.append(el('span','tag '+c,x));
 tag(topicOf(r),'topic');tag(r.levels.join(' / ')+(r.inferred?'*':'')||'Без уровня');
 if(r.inferred)t.lastChild.title='Уровень по названию или группе работы. Можно уточнить в «Метки».';
 if(q.difficulty)tag(diffs[q.difficulty]||q.difficulty,q.difficulty==='Easy'?'ok':q.difficulty==='Hard'?'warm':'');
 tag(kinds[q.type]);tag(q.points+' б.');
 if(q.review?.state==='manual')tag('Проверить ключ','warm');
 return t
}
function detail(r){
 const q=r.q,d=el('details');d.append(el('summary','','Варианты и ответ'));
 if(q.instruction)d.append(div('meta',q.instruction));
 if(q.left?.length)d.append(div('sub',q.left.join('  ·  ')));
 if(q.options?.length)d.append(div('sub',q.options.join('  ·  ')));
 d.append(div('solution',solution(q)));
 if(q.explanation)d.append(div('sub',q.explanation));
 if(q.review?.focus)d.append(div('meta','Цель · '+q.review.focus));
 d.append(div('meta','Источник · '+(r.sources.map(k=>data.works[k]).join(' / ')||r.origin)));
 if(r.inferred)d.append(div('meta','* Уровень взят из названия или группы теста. Метки можно уточнить.'));
 return d
}
function toggle(k){
 if(picked.includes(k))picked=picked.filter(x=>x!==k);
 else if(picked.length<100)picked.push(k);
 else return fail('В тест можно добавить до 100 вопросов.');
 render()
}
function card(r){
 const k=r.id,on=picked.includes(k),d=div('box item'+(on?' picked':''));
 const status=[r.total?'Ошибок · '+r.errors+' из '+r.total:'Пока нет оценок',r.last?'В работе · '+new Date(r.last).toLocaleDateString('ru'):'Нет опубликованных работ',r.sources.length>1?'Работ · '+r.sources.length:''].filter(Boolean).join('   /   ');
 const buttons=flex(button('Метки',()=>tagEditor([k])),button(r.hidden?'Вернуть':'В архив',()=>call('hide',{hidden:!r.hidden},[k])));
 if(!r.hidden)buttons.append(button(on?'✓ В тесте':'＋ В тест',()=>toggle(k),on?'btn mini chosen':small));
 d.append(tags(r),div('prompt',r.q.prompt),detail(r),grid('flex between bottom',div('meta',status),buttons));return d
}
function render(){
 const list=filtered(),rest=list.filter(r=>!picked.includes(r.id));
 $('found').textContent=($('archive').checked?'В архиве':'Найдено')+' · '+list.length;
 $('items').replaceChildren(...list.slice(0,show).map(card));
 if(!list.length){
 const e=div('box');e.append(el('h3','',data.items.length?'Нет совпадений':'Здесь появятся ваши вопросы'));
 if(data.items.length)e.append(button('Сбросить фильтры',()=>reset()));
 else{const a=el('a','link','Импортировать тест');a.href='/import.html';e.append(div('sub','Сохраните работу в редакторе или добавьте задание вручную. Демонстрационные работы пропускаются.'),a)}
 $('items').append(e)
 }
 $('all').hidden=$('archive').checked||!rest.length||picked.length===100;
 $('all').textContent=rest.length+picked.length>100?'Добавить первые '+(100-picked.length):'Добавить все · '+rest.length;
 $('page').hidden=list.length<=show;
 $('extra').textContent='Фильтры'+(['source','sort','wrongs','fresh','archive'].some(id=>$(id).type==='checkbox'?$(id).checked:$(id).value)?' •':'');
 basket()
}
function basket(){
 const n=picked.length,counts=new Map();let sum=0;
 for(const k of picked){const r=idx.get(k),t=topicOf(r);sum+=r.q.points;counts.set(t,(counts.get(t)||0)+1)}
 $('badge').textContent=n+' / 100';$('summary').textContent=n?'Тем · '+counts.size+'   /   Баллов · '+sum:'Пока пусто. Нажмите «＋ В тест» у вопроса или «Подобрать по темам».';
 $('mix').replaceChildren(...[...counts].map(([t,c])=>grid('',el('span','',t),el('b','',c))));
 $('actions').hidden=!n;$('preview').disabled=!n;$('openMobile').textContent=n?'Мой тест · '+n+'   →   Проверить состав':''
}
function reset(refresh=true){
 for(const id of ['topic','kind','diff','level','source','search','sort'])$(id).value='';
 for(const id of ['archive','wrongs','fresh'])$(id).checked=false;
 show=20;if(refresh)render()
}
$('reset').onclick=()=>reset();
for(const id of ['topic','kind','diff','level','search','source','sort','archive','wrongs','fresh'])$(id).oninput=()=>{show=20;render()};
$('extra').onclick=()=>{$('more').hidden=!$('more').hidden;$('extra').setAttribute('aria-expanded',String(!$('more').hidden))};
$('page').onclick=()=>{show+=20;render()};
$('all').onclick=()=>{for(const r of filtered())if(!picked.includes(r.id)&&picked.length<100)picked.push(r.id);render()};
$('empty').onclick=()=>{if(confirm('Очистить состав теста? Задания останутся в банке.')){picked=[];render()}};
$('batch').onclick=()=>tagEditor([...picked]);
function topicInput(v=''){const e=input('text',v);e.setAttribute('list','topics');e.placeholder='Например, There is / There are';return e}
function tagEditor(ids){
 const t=topicInput(),l=select([['','Оставить как есть'],...levels,['-','Убрать уровень']]),d=select([['','Оставить как есть'],...Object.entries(diffs),['-','Убрать сложность']]);
 const clear=input('checkbox');
 open('Метки заданий · '+ids.length,button('Отмена',close,full),action('Сохранить метки',()=>{
 const tags={};
 if(clear.checked||t.value.trim())tags.topic=clear.checked?'':t.value.trim();
 if(l.value)tags.levels=l.value==='-'?[]:[l.value];
 if(d.value)tags.difficulty=d.value==='-'?'':d.value;
 if(!Object.keys(tags).length)return fail('Укажите хотя бы одну метку.');
 call('tag',{tags},ids)
 }));
 if(ids.length===1)body.append(tags(idx.get(ids[0])),div('prompt',idx.get(ids[0]).q.prompt));
 clear.onchange=()=>t.disabled=clear.checked;
 body.append(div('hint','Изменятся только выбранные метки в банке. Вопросы в старых работах останутся прежними.'),field('Новая тема',t),check('Убрать тему',clear),grid('pair',field('Уровень',l),field('Сложность',d)))
}
$('newQ').onclick=()=>{
 const type=select(['short','choice','tf','blank','correction','open'].map(k=>[k,kinds[k]])),prompt=el('textarea'),topic=topicInput(),choices=el('textarea'),ans=el('textarea'),tf=select([['True','True'],['False','False']]),points=quantity(1),diff=select([['','Без оценки'],...Object.entries(diffs)]),level=select([['','Без уровня'],...levels]),ex=el('textarea');
 prompt.rows=3;choices.rows=4;choices.placeholder='Один вариант на строку';prompt.maxLength=4000;ex.maxLength=1400;
 const choiceField=field('Варианты ответа',choices),a=field('Правильный ответ',ans),f=field('Правильный ответ',tf);
 type.onchange=()=>{choiceField.hidden=type.value!=='choice';f.hidden=type.value!=='tf';a.hidden=!f.hidden;
 ans.placeholder=type.value==='choice'?'Точно как в списке вариантов':type.value==='open'?'Образец ответа (необязательно)':'';
 prompt.placeholder=type.value==='blank'?'Обозначьте один пропуск символами ___':'Текст задания'};
 type.onchange();
 open('Новое задание',button('Отмена',close,full),action('Добавить в банк',()=>{
 const q={type:type.value,prompt:prompt.value,points:Number(points.value),answer:type.value==='tf'?tf.value:ans.value,topic:topic.value,difficulty:diff.value,explanation:ex.value};
 if(type.value==='choice')q.options=choices.value.split('\n').map(x=>x.trim()).filter(Boolean);
 if(type.value==='tf')q.options=['True','False'];
 call('add',{q,level:level.value})
 }));
 const link=el('a','link','Все 10 типов — в редакторе работ ↗');link.href='/new';link.target='_blank';link.rel='noopener';
 body.append(grid('pair',field('Тип',type),field('Тема',topic)),field('Вопрос',prompt),choiceField,a,f,grid('trio',field('Уровень',level),field('Сложность',diff),field('Баллы',points)),field('Объяснение (по желанию)',ex),link,div('meta','После сохранения работы откройте банк заново.'))
};
function shuffle(a){
 for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
 return a
}
function builder(){
 const list=working(),all=unique(list.map(topicOf));
 const l=select([['','Все уровни'],...levels,['?','Без уровня']]),d=select([['','Любая'],...Object.entries(diffs),['?','Не указана']]),fresh=input('checkbox'),errors=input('checkbox'),random=input('checkbox');
 l.value=planSettings.level??$('level').value;d.value=planSettings.diff??$('diff').value;fresh.checked=planSettings.fresh??$('fresh').checked;errors.checked=planSettings.errors??false;random.checked=planSettings.random??true;
 const needed=quantity(Math.min(10,list.length)),rows=div(''),status=div('hint'),tally=div('small');
 const chosen=new Map(),controls=new Map();
 let pool=new Map(),total=0;
 function count(){
 total=0;let bad='';
 for(const [t,c] of controls){
 const n=pool.get(t)?.length||0;
 c.note.textContent='из '+n;c.box.disabled=!n&&!c.box.checked;
 c.num.disabled=c.box.disabled;
 if(!c.box.checked)c.num.value=0;
 if(!c.box.checked)continue;
 const k=Number(c.num.value);
 if(!Number.isInteger(k)||k<1||k>n){if(!bad)bad='«'+t+'» — доступно '+n+'. Измените количество или снимите галочку.'}
 else total+=k;
 }
 if(total>100)bad='В тесте может быть до 100 вопросов.';
 tally.textContent='Выбрано · '+total+' / 100';$('error').textContent=bad;submit.disabled=!!bad||!total;
 submit.textContent='Проверить состав'+(total?' · '+total:'')+' →'
 }
 function fits(r){return match(r,l.value,d.value)&&(!fresh.checked||!recent(r))}
 function refresh(){
 pool=new Map();let n=0;
 for(const r of list)if(fits(r)){let t=topicOf(r);if(!pool.has(t))pool.set(t,[]);pool.get(t).push(r);n++}
 status.textContent=n?'Доступно заданий · '+n+'. Выберите темы ниже.':'Подходящих вопросов нет. Измените уровень, сложность или ограничение по дате.';
 count()
 }
 const distribute=button('Распределить поровну',()=>{
 let active=[...controls].filter(([t,c])=>c.box.checked);
 if(!active.length)active=shuffle([...controls].filter(([t])=>pool.has(t)));
 const n=Number(needed.value);
 if(!Number.isInteger(n)||n<1||n>100)return fail('Выберите от 1 до 100 вопросов.');
 const cap=active.reduce((s,[t])=>s+(pool.get(t)?.length||0),0);
 if(cap<n)return fail('По этим темам доступно '+cap+'. Уменьшите количество или добавьте темы.');
 if([...controls.values()].some(c=>c.box.checked)&&n<active.length)return fail('Укажите хотя бы по одному заданию на отмеченную тему.');
 const counts=new Map();let left=n;
 while(left>0)for(const [t] of active){
 const k=counts.get(t)||0;
 if(k<(pool.get(t)?.length||0)&&left){counts.set(t,k+1);left--}
 }
 for(const [t,c] of controls){c.box.checked=counts.has(t);c.num.value=counts.get(t)||1}
 count()
 },small);
 const submit=action('Проверить состав',()=>{
 count();if(submit.disabled)return;
 const result=[];
 for(const [t,c] of controls)if(c.box.checked){
 let chunk=shuffle([...pool.get(t)]);
 if(errors.checked)chunk.sort((a,b)=>b.errors-a.errors);
 const n=Number(c.num.value);chosen.set(t,n);result.push(...chunk.slice(0,n).map(r=>r.id))
 }
 if(picked.length&&!confirm('Заменить текущий набор из '+picked.length+' вопросов новой подборкой? Сохранённые работы останутся без изменений.')){chosen.clear();return}
 const lvl=l.value,df=d.value,skip=fresh.checked;
 planFilter=r=>match(r,lvl,df)&&(!skip||!recent(r));
 planTopics=chosen;planSettings={level:lvl,diff:df,fresh:skip,errors:errors.checked,random:random.checked};
 picked=random.checked?shuffle(result):result;
 render();preview(true)
 });
 open('Подбор по темам',tally,button('Назад',close,full),submit);
 body.append(div('sub','Подбор по всему банку. Здесь можно отдельно выбрать уровень и сложность.'),grid('pair',field('Уровень',l),field('Сложность',d)),flex(check('Исключить последние 30 дней',fresh),check('Сначала частые ошибки',errors),check('Перемешать вопросы',random)),status);
 const quick=div('flex','Быстрый подбор');needed.style.width='82px';needed.setAttribute('aria-label','Сколько вопросов распределить');
 quick.append(needed,distribute);
 body.append(quick,div('meta','Отметьте темы и нажмите «Распределить поровну» или введите числа в строках. Без галочек используются все темы.'),rows);
 for(const t of all){
 const num=quantity(planTopics.get(t)||1),box=input('checkbox'),note=el('span');
 box.checked=planTopics.size?planTopics.has(t):$('topic').value===t;
 num.setAttribute('aria-label','Вопросов · '+t);num.min='0';num.oninput=()=>{box.checked=num.value!==''&&num.value!=='0';if(!num.value){box.checked=true}count()};
 box.onchange=()=>{num.value=box.checked?1:0;count()};
 rows.append(grid('plan',check(t,box),num,note));controls.set(t,{num,box,note})
 }
 l.onchange=d.onchange=fresh.onchange=refresh;refresh()
}
$('build').onclick=builder;
function preview(auto=false){
 if(!picked.length)return close();
 const name=input('text',testTitle||'Проверочная работа · '+new Date().toLocaleDateString('ru'),160),g=input('text',group,60);
 g.placeholder='Например, Kids 1';g.setAttribute('list','groups');name.oninput=()=>testTitle=name.value;g.oninput=()=>group=g.value;
 const submit=action('Создать черновик →',()=>{
 if(!name.value.trim())return fail('Введите название работы.');
 call('draft',{title:name.value,group:g.value},[...picked])
 });
 const back=button('К банку',close,full);
 open('Состав теста · '+picked.length,back,submit);
 body.append(grid('pair',field('Название теста',name),field('Группа (необязательно)',g)),div('hint'));
 const tool=flex(button('Перемешать',()=>{shuffle(picked);preview(auto)}),button('Метки для всех выбранных',()=>tagEditor([...picked])));
 if(auto)tool.append(button('Изменить подбор',builder));
 body.append(tool);
 const questions=div('');body.append(questions);
 function draw(){
 questions.replaceChildren();$('heading').textContent='Состав теста · '+picked.length;
 body.querySelector('.hint').textContent='Баллов · '+picked.reduce((n,k)=>n+idx.get(k).q.points,0)+'. После создания откроется редактор. Там можно изменить текст, ключи и опубликовать работу. Поле «Группа» не отправляет тест ученикам.';
 const candidates=new Map(),used=new Set(picked);
 for(const x of working())if(!used.has(x.id)&&(!auto||planFilter(x))){
 const t=topicOf(x);if(!candidates.has(t))candidates.set(t,[]);candidates.get(t).push(x)
 }
 for(const [i,k] of picked.entries()){
 const r=idx.get(k),q=r.q,line=div('review');
 const shift=j=>{[picked[i],picked[j]]=[picked[j],picked[i]];render();draw()};
 const up=button('↑ Выше',()=>shift(i-1)),down=button('↓ Ниже',()=>shift(i+1));up.disabled=!i;down.disabled=i===picked.length-1;
 const alt=(candidates.get(topicOf(r))||[]).slice();
 const swap=button('Заменить',()=>{picked[i]=shuffle(alt)[0].id;render();draw()});swap.disabled=!alt.length;swap.title=alt.length?'Случайный вопрос той же темы':'Нет свободных вопросов этой темы';
 const remove=button('Убрать',()=>{picked.splice(i,1);render();if(!picked.length)close();else draw()});
 line.append(tags(r),div('prompt',(i+1)+'. '+q.prompt),detail(r),flex(up,down,swap,remove));questions.append(line)
 }
 }
 draw()
}
$('preview').onclick=$('openMobile').onclick=()=>preview();
$('guide').onclick=()=>{
 open('От вопроса до теста',action('Понятно',close));
 for(const [head,desc] of [
 ['1. Найдите задания','При открытии банк сохраняет вопросы из ваших работ и черновиков. Повторы с тем же ключом объединяются. Архив скрывает вопрос в банке и сохраняет его в работах.'],
 ['2. Проверьте метки','Звёздочка означает уровень из названия или группы теста. Для уточнения нажмите «Метки». Для нескольких вопросов добавьте их в «Мой тест» и выберите «Уточнить тему и уровень».'],
 ['3. Соберите тест','Нажмите «Подобрать по темам» и выберите количество по каждой теме. Для ручного подбора нажимайте «＋ В тест». Новая автоматическая подборка заменяет ручную после подтверждения.'],
 ['4. Проверьте состав','Откройте ответы, замените лишние вопросы и создайте черновик. В редакторе проверьте ключи и нажмите «Опубликовать», когда будете готовы.'],
 ['Как считаются ошибки','Учитываются сданные ответы с оценкой ниже максимума, включая частичные баллы. Давность определяется по последнему изменению активной или завершённой работы. Тексты ответов учеников в банк не попадают.']
 ])body.append(grid('intro',el('b','',head),div('sub',desc)))
};
window.addEventListener('beforeunload',e=>{if(picked.length){e.preventDefault();e.returnValue=''}});
$('newQ').disabled=true;call('sync');
})();
