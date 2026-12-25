const assert=require('node:assert/strict'),{test}=require('node:test');
const W=require('./frontend/work-list');
const work=(id,kind,status='closed',updatedAt='2026-12-24T12:00:00Z',extra={})=>({id,title:id,kind,status,updatedAt,...extra});
test('listening is an overlapping category and never changes a work type; trash counts nowhere',()=>{
 const rows=[work('audio','test','active',undefined,{hasAudio:true}),work('script','homework','draft',undefined,{audioScripts:[{number:2,text:'Hi'}]}),work('plain','test'),work('trash','training','active',undefined,{hasAudio:true,trashedAt:'deleted'})];
 const original=JSON.stringify(rows);
 assert.deepEqual(W.ofType(rows,'listening').map(w=>w.id),['audio','script']);
 assert.deepEqual(W.ofType(rows,'test').map(w=>w.id),['audio','plain']);
 assert.equal(W.ofType(rows,'all').length,3);assert.equal(W.ofType(rows,'training').length,0);
 assert.deepEqual(W.visibleTabs(rows,'class').map(([k])=>k),['all','test','homework','class','listening']);
 assert.equal(JSON.stringify(rows),original);
});
test('a saved empty category opens All; unknown settings and unavailable storage are safe',()=>{
 const values=new Map(),store={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
 W.rememberFilters({kind:'listening',status:'active'},store);
 assert.deepEqual(W.restoreFilters([work('a','test',undefined,undefined,{hasAudio:true})],store),{kind:'listening',status:'active'});
 assert.deepEqual(W.restoreFilters([work('a','test')],store),{kind:'all',status:'active'});
 assert.deepEqual(W.restoreFilters([work('a','test',undefined,undefined,{hasAudio:true,trashedAt:'removed'})],store),{kind:'all',status:'active'});
 values.set('pulse-work-filters','{"kind":"unknown","status":"wrong"}');assert.deepEqual(W.restoreFilters([],store),{kind:'all',status:'all'});
 values.set('pulse-work-filters','broken json');assert.deepEqual(W.restoreFilters([],store),{kind:'all',status:'all'});
 const denied={getItem(){throw Error('denied')},setItem(){throw Error('denied')}};
 assert.deepEqual(W.restoreFilters([],denied),{kind:'all',status:'all'});assert.doesNotThrow(()=>W.rememberFilters({},denied));
});
test('groups use local modification dates, newest first, active first, without empty groups or input mutation',()=>{
 const previous=process.env.TZ;process.env.TZ='Europe/Moscow';
 try{
  const now=new Date('2026-12-24T12:00:00Z');
  const rows=[work('old','test','closed','2026-12-20T20:00:00Z'),work('today-early','test','draft','2026-12-23T22:30:00Z'),work('today-new','test','closed','2026-12-24T12:00:00Z'),work('week','homework','closed','2026-12-21T09:00:00Z'),work('live-old','class','active','2020-01-01'),work('live-new','training','active','2026-12-24T08:00:00Z'),work('trash','test','active','2026-12-24T12:00:00Z',{trashedAt:'deleted'})];
  const original=JSON.stringify(rows),groups=W.groupWorks(rows,now);
  assert.deepEqual(groups.map(g=>[g.title,g.works.map(w=>w.id)]),[['Сейчас идут',['live-new','live-old']],['Сегодня',['today-new','today-early']],['На этой неделе',['week']],['Раньше',['old']]]);
  assert.equal(JSON.stringify(rows),original);
  assert.deepEqual(W.groupWorks([],now),[]);
  assert.deepEqual(W.groupWorks(rows.filter(w=>w.id==='old'),now).map(g=>g.id),['earlier']);
  // Monday's preceding Sunday belongs to the earlier group, even at the year boundary.
  assert.deepEqual(W.groupWorks([work('sunday','test','closed','2027-01-03T20:59:59Z')],new Date('2027-01-04T12:00:00Z')).map(g=>g.id),['earlier']);
  process.env.TZ='America/New_York';
  assert.deepEqual(W.groupWorks([work('utc-today','test','closed','2026-12-24T01:00:00Z')],new Date('2026-12-24T15:00:00Z')).map(g=>g.id),['week']);
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous}
});
