"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const A = require("./public/analytics-core.js");
const q = (topic,points=1,type="choice") => ({topic,points,type,options:["A","B"],answer:"A",prompt:"Example"});
const student = (id,grades,answers=grades.map(x=>x==null?"":"A"),extra={})=>({id,name:id,grades,answers,submittedAt:"2026-01-01",demo:false,...extra});
const work=(questions,students)=>({questions,students});
test("group by normalized whitespace/case; retain unnamed questions",()=>{
  const w=work([q(" There is "),q("THERE  IS"),q(undefined),q("   "),q("Some / Any")],[]);
  const r=A.analyze(w);
  assert.equal(r.topics.length,3);
  assert.deepEqual(r.topics.find(t=>t.key==="there is").indices,[0,1]);
  assert.deepEqual(r.topics.find(t=>t.key==="").indices,[2,3]);
  assert.equal(r.overall.percent,null);
});
test("weighted fractional teacher grading",()=>{
  const w=work([q("A",2),q("A",1),q("A",3)], [student("A",[2,0.02,0]),student("B",[0,1,3])]);
  const g=A.analyze(w).overall;
  assert.equal(g.earned,6.02);assert.equal(g.possible,12);
  assert.ok(Math.abs(g.percent-50.16666666666667)<1e-9);
  assert.equal(g.correct,3); assert.equal(g.wrong,2);assert.equal(g.partial,1);
  assert.equal(g.band,"low");assert.equal(g.checked,6);
});
test("no response, awaiting manual verification and zero are distinct",()=>{
  const w=work([q("A"),q("A",2,"open"),q("A",3),q("A",4)],[
    student("A",[null,null,0,4],["","Essay","A","A"],{submittedAt:null})
  ]);
  const g=A.analyze(w,{all:true}).overall;
  assert.equal(g.blank,1);assert.equal(g.pending,1);assert.equal(g.wrong,1);assert.equal(g.correct,1);
  assert.equal(g.checked,2);assert.equal(g.possible,7);assert.equal(g.assigned,10);assert.equal(g.earned,4);
  assert.equal(g.band,"limited");
});
test("exclude unfinished and demo by default; independently filter",()=>{
  const w=work([q("A")],[student("done",[1]),student("working",[0],["B"],{submittedAt:null}),student("demo",[0],["B"],{demo:true})]);
  assert.equal(A.analyze(w).overall.percent,100);
  assert.equal(A.analyze(w,{all:true}).overall.percent,50);
  assert.equal(A.analyze(w,{includeDemo:true}).overall.percent,50);
  assert.equal(A.analyze(w,{all:true,includeDemo:true}).overall.percent,100/3);
  assert.equal(A.analyze(w,{all:true,studentId:"working"}).overall.percent,0);
  assert.equal(A.analyze(w,{studentId:"working"}).overall.percent,null);
});
test("sample threshold uses distinct checked questions, not duplicate pupils",()=>{
  let w=work([q("A"),q("A")],Array.from({length:25},(_,i)=>student(String(i),[1,1])));
  assert.equal(A.analyze(w).overall.band,"limited");
  w=work([q("A"),q("A"),q("A")],[student("x",[1,1,1])]);
  assert.equal(A.analyze(w).overall.band,"high");
  w.students[0].grades=[1,1,0];
  assert.equal(A.analyze(w).overall.band,"mid");
  w.students[0].grades=[0,0,0];
  assert.equal(A.analyze(w).overall.band,"low");
});
test("all seven question types handled, partial match is not complete",()=>{
  const types=["choice","multi","tf","blank","match","short","open"];
  const qs=types.map(x=>({...q("A",1,x),left:["a","b"]}));
  const answers=["A","[0,1]","A","hello","[0,null]","hi","essay"];
  const r=A.analyze(work(qs,[student("x",[1,1,1,1,null,1,null],answers)]));
  assert.equal(r.overall.checked,5);assert.equal(r.overall.pending,1);assert.equal(r.overall.blank,1);
  assert.equal(r.overall.percent,100);assert.equal(r.overall.opportunities,7);
  assert.equal(A.complete(qs[4],"[0,1]"),true);assert.equal(A.complete(qs[4],"[1,1]"),false);
  assert.equal(A.complete(qs[1],"[]"),false);
});
test("valid manual grade remains authoritative even without answer; invalid/missing ignored",()=>{
  const qs=[q("A"),q("A"),q("A"),q("A"),q("A")];
  const g=A.analyze(work(qs,[student("x",[0.02,null,-1,2,NaN],["","A","","A","A"])] )).overall;
  assert.equal(g.checked,1);assert.equal(g.earned,0.02);assert.equal(g.possible,1);assert.equal(g.percent,2);
  assert.equal(g.partial,1);assert.equal(g.pending,3);assert.equal(g.blank,1);
});
test("students and topics with zero grades aren't falsely assigned 0%",()=>{
  const r=A.analyze(work([q("A")],[student("x",[null],["A"])]));
  assert.equal(r.overall.percent,null);assert.equal(r.overall.band,"none");assert.equal(r.overall.pending,1);
});
test("100 questions and 36 pupils, group totals match per-student cells",()=>{
  const qs=Array.from({length:100},(_,i)=>q("Topic "+i%12,1+i%4));
  const students=Array.from({length:36},(_,i)=>student("x"+i,qs.map((q,j)=>(i+j)%7===0?0.02:(i+j)%3===0?0:q.points)));
  const r=A.analyze(work(qs,students));
  assert.equal(r.topics.length,12);assert.equal(r.overall.checked,3600);
  assert.equal(r.overall.possible,9000);
  assert.equal(A.round(r.topics.reduce((sum,t)=>sum+t.group.earned,0)),r.overall.earned);
  for (const t of r.topics) {
    assert.equal(A.round(t.cells.reduce((sum,c)=>sum+c.earned,0)),t.group.earned);
    assert.equal(t.cells.reduce((sum,c)=>sum+c.possible,0),t.group.possible);
  }
});
test("CSV quotes fields, supports Cyrillic, neutralizes formula injection",()=>{
  const value=A.csv([["Тема", "=1+1","\t@evil","text;with\"quote",0.02,null]]);
  assert.equal(value,'\uFEFF"Тема";"\'=1+1";"\'\t@evil";"text;with""quote";"0.02";""');
});
test("teacher-facing readable key and actual answers",()=>{
  const m={type:"match",left:["a","b"],options:["one","two"],key:[1,0]};
  assert.equal(A.solution(m),"a → two\nb → one");
  assert.equal(A.readable(m,"[null,0]"),"a → …\nb → one");
});
