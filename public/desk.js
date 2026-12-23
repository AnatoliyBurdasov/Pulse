'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const pad=n=>String(n).padStart(2,'0');
 function today(){const d=new Date();return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')}
 const now=()=>today().slice(0,7);
 const ru='Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь'.split(' ');
 const short='Янв Фев Мар Апр Май Июн Июл Авг Сен Окт Ноя Дек'.split(' ');
 const names={UZS:'сум',KZT:'₸',USD:'$'};
 const title=m=>ru[Number(m.slice(5))-1]+' '+m.slice(0,4);
 const period=r=>r.billingMonth||(r.paid||r.month).slice(0,7);
 const money=(n,cc)=>Number(n/100).toLocaleString('ru-RU',{maximumFractionDigits:2})+'\u00a0'+names[cc];
 let selected=now(),data={rows:[],profiles:[]},profiles=new Map(),editing=null,busy=false,groupOnly=false;
 function message(text,bad=false){$('message').textContent=text;$('message').className=bad?'fail':''}
 function option(value,text){const o=document.createElement('option');o.value=value;o.textContent=text;return o}
 function stateOptions(){return [option('wait','Ожидает'),option('paid','Оплачено')]}
 function visibleName(p){return p.name+(p.group?' · '+p.group:'')}
 function account(p){
  return visibleName(p)+(data.profiles.some(q=>q.id!==p.id&&visibleName(q)===visibleName(p))?' №'+p.id.slice(-4):'')
 }
 function shift(m,n){
  const k=Number(m.slice(0,4))*12+Number(m.slice(5))-1+n;
  return Math.floor(k/12)+'-'+pad(k%12+1)
 }
 function groupKey(p){return p.group?'g:'+p.group:'none'}
 function applies(r){
  const key=$('groupFilter').value;
  return !key||key===groupKey(profiles.get(r.pid))
 }
 const hues=new Map();
 function palette(g){
  if(hues.has(g))return hues.get(g);
  let h=0;
  for(const c of g.toLowerCase())h=(h*31+c.codePointAt(0)*137)%360;
  const used=[...hues.values()];
  for(let n=0;n<24&&used.some(x=>Math.min(Math.abs(h-x),360-Math.abs(h-x))<Math.min(38,190/(used.length+1)));n++)h=(h+137)%360;
  hues.set(g,h);
  return h
 }
 function populate(){
  const groups=$('groupFilter'),prev=groups.value;
  const list=[...new Set(data.profiles.map(p=>p.group).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}));
  list.forEach(palette);
  groups.replaceChildren(option('','Все группы'),...list.map(g=>option('g:'+g,g)),option('none','Без группы'));
  groups.value=prev;
  if(groups.selectedIndex<0)groups.selectedIndex=0
 }
 function sum(rows){
  const sums={};
  for(const r of rows)sums[r.currency]=(sums[r.currency]||0)+r.amount;
  return Object.keys(names).filter(c=>sums[c]).map(c=>money(sums[c],c)).join(' · ')||'0'
 }
 function compact(n){
  if(n===0)return '0';
  for(const [unit,suffix] of [[1e9,' млрд'],[1e6,' млн'],[1e3,' тыс.']]){
   if(n>=unit)return (n/unit).toLocaleString('ru-RU',{maximumFractionDigits:2})+suffix
  }
  return n.toLocaleString('ru-RU',{maximumFractionDigits:2})
 }
 function chart(year,paid,scope){
  const currency=$('chartCurrency'),last=currency.value;
  const codes=Object.keys(names).filter(c=>paid.some(r=>r.currency===c));
  if(!codes.length)codes.push(scope[0]?.currency||'UZS');
  currency.replaceChildren(...codes.map(c=>option(c,c)));
  if(codes.includes(last))currency.value=last;
  currency.hidden=codes.length===1;
  const cc=currency.value,values=Array(12).fill(0);
  for(const r of paid)if(r.currency===cc)values[Number(r.paid.slice(5,7))-1]+=r.amount;
  const max=Math.max(1,...values);
  let selectedLabel='';
  [...$('months').children].forEach((b,i)=>{
   const label=ru[i]+' '+year+' · '+money(values[i],cc);
   b.title=label;b.setAttribute('aria-label',label);
   const active=b.value===selected.slice(5);
   b.setAttribute('aria-pressed',String(active));
   if(active)selectedLabel=label;
   b.children[0].textContent=compact(values[i]/100);
   b.children[1].firstElementChild.style.height=values[i]?Math.max(3,100*values[i]/max)+'%':'0%';
   b.onmouseenter=b.onfocus=()=>{$('exact').textContent=label};
   b.onmouseleave=b.onblur=()=>{$('exact').textContent=selectedLabel}
  });
  $('exact').textContent=selectedLabel
 }
 function card(id,rows){
  const target=$(id),parts=sum(rows).split(' · ');
  target.replaceChildren();
  parts.forEach((part,i)=>{
   const line=document.createElement('span');
   line.textContent=part;target.append(line)
  })
 }
 function dashboard(){
  const year=selected.slice(0,4),scope=data.rows.filter(applies);
  const annual=scope.filter(r=>r.paid&&r.paid.startsWith(year+'-'));
  const received=annual.filter(r=>r.paid.startsWith(selected));
  const waiting=scope.filter(r=>!r.paid&&period(r)===selected);
  $('year').value=year;$('period').textContent=title(selected);
  $('prev').disabled=year==='2000';$('next').disabled=year==='2100';
  $('earlier').disabled=selected==='2000-01';$('later').disabled=selected==='2100-12';
  $('current').hidden=selected===now();
  $('monthTitle').textContent='Выручка · '+title(selected).toLowerCase();
  $('yearTitle').textContent='Выручка за '+year+' год';
  $('waitTitle').textContent='Ожидается · '+title(selected).toLowerCase();
  card('monthMoney',received);card('waitMoney',waiting);card('yearMoney',annual);
  chart(year,annual,scope);
  const active=selected===now()||selected===shift(now(),1);
  const unusual=received.some(r=>period(r)!==selected)||scope.some(r=>r.paid&&period(r)===selected&&!r.paid.startsWith(selected));
  $('rollHint').textContent=(active?'Список переносится из предыдущего месяца. Сумму можно изменить. ':'')+(unusual?'В таблице показан месяц занятий. Выручка учитывается по дате получения денег.':'');
  $('rollHint').hidden=!$('rollHint').textContent
 }
 async function request(action){
  const res=await fetch('/api/journal/payments',{method:action?'POST':'GET',cache:'no-store',
   headers:{'Content-Type':'application/json'},body:action?JSON.stringify({rev:data.rev,...action}):undefined});
  if(res.status===401||res.status===403){location.replace('/');throw Error('Войди как преподаватель.')}
  const d=await res.json();
  if(!res.ok)throw Error(d.error||'Обнови страницу.');
  data=d;profiles=new Map(data.profiles.map(p=>[p.id,p]));populate()
 }
 function render(){dashboard();table()}
 function table(){
  const q=$('find').value.toLowerCase().trim(),status=$('statusFilter').value;
  const rows=data.rows.filter(r=>period(r)===selected&&applies(r)&&(!status||status===(r.paid?'paid':'wait'))&&visibleName(profiles.get(r.pid)).toLowerCase().includes(q));
  const filtered=!!(q||status||$('groupFilter').value);
  $('reset').hidden=!filtered;
  $('subtotal').hidden=!filtered;
  $('subtotal').textContent='Записей по фильтру · '+rows.length+'     /     Оплачено · '+sum(rows.filter(r=>r.paid))+'     /     Ожидается · '+sum(rows.filter(r=>!r.paid));
  rows.sort((a,b)=>(b.paid||'').localeCompare(a.paid||'')||profiles.get(a.pid).name.localeCompare(profiles.get(b.pid).name,'ru'));
  $('empty').hidden=rows.length>0;
  $('empty').textContent=filtered?'По выбранным фильтрам записей нет.':'Записей за этот месяц пока нет. Нажми «Добавить ученика».';
  $('rows').replaceChildren();
  for(const r of rows){
   const p=profiles.get(r.pid),tr=document.createElement('tr');
   function cell(text){const td=document.createElement('td');td.textContent=text;tr.append(td);return td}
   const first=cell(p.name);
   if(r.carried&&!r.paid){
    const small=document.createElement('small');small.textContent='Перенесено';first.append(small)
   }
   const info=account(p).slice(visibleName(p).length).trim();
   if(info){const small=document.createElement('small');small.textContent=info;first.append(small)}
   const group=document.createElement('button');
   group.className=p.group?'groupName':'groupName unset';
   group.textContent=p.group||'＋ Указать';
   group.setAttribute('aria-label','Группа · '+account(p));
   group.title='Изменить группу ученика';
   if(p.group)group.style.setProperty('--h',String(palette(p.group)));
   group.onclick=()=>edit(r,true);
   cell('').append(group);
   cell(money(r.amount,r.currency));cell(r.paid?r.paid.split('-').reverse().join('.'):'—');
   const st=document.createElement('select');st.append(...stateOptions());st.value=r.paid?'paid':'wait';st.className=st.value;st.setAttribute('aria-label','Статус · '+account(p));
   st.onchange=()=>{
    const next={...r,month:period(r),billingMonth:period(r),paid:st.value==='paid'?today():null};
    if(!next.paid&&!confirm('Вернуть запись в «Ожидает»? Дата очистится, сумма уйдёт из выручки.')){st.value='paid';return}
    save({op:'edit',...next},period(next),next.paid?'Оплачено · '+next.paid.split('-').reverse().join('.')+'. Дату можно изменить.':'Статус изменён на «Ожидает».')
   };
   cell('').append(st);
   const b=document.createElement('button');b.textContent='Изменить';b.className='edit';b.onclick=()=>edit(r);cell('').append(b);
   $('rows').append(tr)
  }
 }
 async function save(action,m,notice){
  if(busy)return;busy=true;$('pay').inert=true;$('save').disabled=true;$('remove').disabled=true;$('error').textContent='';
  try{
   await request(action);
   if($('modal').open)$('modal').close();
   selected=m;
   if(action.op==='add'){
    $('find').value='';$('statusFilter').value='';
    if(!applies(data.rows[data.rows.length-1]))$('groupFilter').value=''
   }
   render();message(notice)
  }catch(e){
   if($('modal').open)$('error').textContent=e.message;
   else{render();message(e.message,true)}
  }finally{busy=false;$('pay').inert=false;$('save').disabled=false;$('remove').disabled=false}
 }
 function newName(){
  const fresh=!$('student').value;
  $('newName').hidden=!fresh;$('pupil').required=fresh;
  $('group').value=profiles.get($('student').value)?.group||''
 }
 function paymentDate(){
  const paid=$('state').value==='paid';
  $('dateBox').hidden=!paid;$('date').disabled=!paid;$('date').required=paid;
  $('waitLabel').textContent=paid?'Выручка учитывается по дате оплаты. Строка остаётся в месяце занятий.':'Платёж появится в выручке после смены статуса на «Оплачено».';
  if(paid&&!$('date').value)$('date').value=today()
 }
 function edit(r,onlyGroup=false){
  editing=r;groupOnly=onlyGroup;
  $('paymentFields').hidden=groupOnly;$('paymentFields').disabled=groupOnly;
  $('knownGroups').replaceChildren(...Array.from(new Set(data.profiles.map(p=>p.group).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'ru')).map(g=>option(g,g)));
  $('formTitle').textContent=groupOnly?'Группа · '+profiles.get(r.pid).name:r?'Изменить запись':'Добавить ученика';
  $('error').textContent='';$('pick').hidden=groupOnly||!data.profiles.length;
  $('student').replaceChildren(option('','＋ Новый ученик'),...data.profiles.map(p=>option(p.id,account(p))));
  $('student').value=r?.pid||'';$('pupil').value='';
  $('billing').value=r?period(r):selected;$('date').max=today();$('date').value=r?.paid||'';
  $('amount').value=r?String(r.amount/100):'';$('currency').value=r?.currency||'UZS';
  $('state').value=r?.paid?'paid':'wait';$('remove').hidden=groupOnly||!r;
  newName();if(!r&&$('groupFilter').value.startsWith('g:'))$('group').value=$('groupFilter').value.slice(2);
  paymentDate();$('modal').showModal();$(groupOnly?'group':r?'amount':'pupil').focus()
 }
 $('student').onchange=newName;$('state').onchange=paymentDate;
 $('add').onclick=()=>edit(null);$('close').onclick=()=>{if(!busy)$('modal').close()};
 $('modal').oncancel=e=>{if(busy)e.preventDefault()};
 $('remove').onclick=()=>{
  if(editing&&confirm('Удалить запись за этот месяц? Она не вернётся при автопереносе. Карточка ученика останется.'))save({op:'remove',id:editing.id},selected,'Запись удалена.')
 };
 $('entry').onsubmit=e=>{
  e.preventDefault();
  const pid=$('student').value;
  const previousGroup=profiles.get(pid)?.group||'';
  const group=$('group').value.trim().replace(/\s+/g,' ');
  if(groupOnly){
   if(group===previousGroup){$('modal').close();return}
   save({op:'group',pid,group,previousGroup},selected,group?'Группа сохранена.':'Группа убрана из карточки.');
   return
  }
  const raw=$('amount').value.replace(/\s/g,'').replace(',','.');
  const amount=Math.round(Number(raw)*100);
  if(!/^\d{1,12}(\.\d{1,2})?$/.test(raw)||amount<=0||amount>1e13){$('error').textContent='Укажи сумму больше нуля, до двух знаков после запятой.';return}
  const row={op:editing?'edit':'add',id:editing?.id,pid:$('student').value,name:$('pupil').value.trim(),amount,
    paid:$('state').value==='paid'?$('date').value:null,month:$('billing').value,currency:$('currency').value};
  if(!/^(20[0-9]{2}|2100)-(0[1-9]|1[012])$/.test(row.month)){$('error').textContent='Укажи месяц в формате ГГГГ-ММ.';return}
  row.billingMonth=row.month;
  if(group!==previousGroup)Object.assign(row,{group,previousGroup});
  if(!row.pid&&!row.name){$('error').textContent='Введи имя ученика.';return}
  if(data.rows.some(r=>r.id!==row.id&&r.pid===row.pid&&r.amount===row.amount&&r.currency===row.currency&&r.paid===row.paid&&period(row)===period(r))&&!confirm('Похожая запись уже есть. Сохранить ещё одну?'))return;
  save(row,period(row),period(row)===selected?'Сохранено.':'Запись сохранена · '+title(period(row)))
 };
 let knownMonth=now();
 async function go(m){
  if(busy||$('modal').open)return;
  busy=true;$('pay').inert=true;
  try{
   await request({op:'openMonth',month:m});
   selected=m;render();$('content').hidden=false;$('add').disabled=false;
   message(data.added?'Перенесено из предыдущего месяца · '+data.added+'. Статус «Ожидает».':'')
  }catch(e){
   $('year').value=selected.slice(0,4);
   message('Не удалось открыть месяц. '+e.message,true)
  }finally{busy=false;$('pay').inert=false}
 }
 function rollover(){
  if(!busy&&!document.hidden&&!$('modal').open&&knownMonth!==now()){
   const follow=selected===knownMonth||selected===now();
   knownMonth=now();go(follow?knownMonth:selected)
  }
 }
 document.addEventListener('visibilitychange',rollover);
 setInterval(rollover,60000);
 $('earlier').onclick=()=>go(shift(selected,-1));$('later').onclick=()=>go(shift(selected,1));
 for(let y=2000;y<=2100;y++)$('year').append(option(y,y));
 $('year').onchange=()=>go($('year').value+selected.slice(4));
 $('prev').onclick=()=>go((Number($('year').value)-1)+selected.slice(4));
 $('next').onclick=()=>go((Number($('year').value)+1)+selected.slice(4));
 $('current').onclick=()=>go(now());
 short.forEach((name,i)=>{
  const b=document.createElement('button');b.value=pad(i+1);
  const val=document.createElement('span'),area=document.createElement('span'),fill=document.createElement('span'),label=document.createElement('span');
  val.className='barValue';area.className='chartArea';label.className='monthLabel';label.textContent=name;
  area.append(fill);b.append(val,area,label);
  b.onclick=()=>go(selected.slice(0,5)+b.value);$('months').append(b)
 });
 $('find').oninput=table;$('statusFilter').onchange=table;
 $('groupFilter').onchange=render;$('chartCurrency').onchange=dashboard;
 $('reset').onclick=()=>{$('find').value='';$('groupFilter').value='';$('statusFilter').value='';render()};
 go(selected)
})();
