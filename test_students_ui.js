const {test}=require('node:test'),assert=require('node:assert/strict');
const {groupStudents}=require('./frontend/pupil-groups.js');
const helpers={total:w=>w.questions.length,score:s=>s.grades.reduce((a,g)=>a+(g||0),0),
  pending:s=>s.submittedAt&&s.grades.some(g=>g==null),online:()=>false};
const attempt=(id,name,day,answers,grades,extra={})=>({id,name,startedAt:day,submittedAt:day,answers,grades,...extra});
const work=(id,students,profiles)=>({id,status:'active',questions:[{},{}],students,participation:{profiles}});

test('one row per person: by profile, then by an unambiguous name',()=>{
  const people=groupStudents([
    work('w1',[attempt('a','Ёлка','2026-12-01',['x','y'],[1,1])],{a:'p'}),
    work('w2',[attempt('b','елка','2026-12-02',['',''],[0,0])],{}),
    work('w3',[attempt('c','Самира','2026-12-03',['x',''],[1,0])],{c:'one'}),
    work('w4',[attempt('d','Самира','2026-12-04',['x',''],[1,0])],{d:'two'}),
    work('w5',[attempt('e','Самира','2026-12-05',['x',''],[1,null])],{}),
    {...work('w6',[attempt('f','Черновик','2026-12-05',[],[])],{}),status:'draft'},
  ],helpers);
  assert.equal(people.length,4);
  const elka=people.find(p=>p.profile==='p');
  assert.equal(elka.attempts.length,2);
  assert.deepEqual([elka.average,elka.trend,elka.blank,elka.help],[50,'down',true,true]);
  const unknown=people.find(p=>p.name==='Самира'&&!p.profile);
  assert.deepEqual([unknown.review,unknown.average,unknown.help],[true,null,false]);
});

test('demo pupils never merge with real ones and unfinished work is marked',()=>{
  const people=groupStudents([work('w1',[attempt('a','Аня','2026-12-01',['x','y'],[1,1],{demo:true})],{}),
    work('w2',[{...attempt('b','Аня','2026-12-02',['x',''],[null,null]),submittedAt:null}],{})],helpers);
  assert.equal(people.length,2);
  assert.equal(people.filter(p=>p.unfinished).length,1);
});
