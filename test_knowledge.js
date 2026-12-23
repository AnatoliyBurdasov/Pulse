const {test}=require("node:test"), assert=require("node:assert/strict");
const K=require("./public/knowledge-core.js");
const item=(id,grade,maximum=1,topic="some / any",difficulty="Easy")=>({fingerprint:id,grade,maximum,topic,topicKey:K.norm(topic),difficulty});
const work=(id,items,date="2026-12-01T12:00:00Z",subject="Английский язык")=>({id,workId:id,title:id,subject,submittedAt:date,items});
const opts={subject:"английский язык",now:Date.parse("2026-12-19T12:00:00Z")};
test("weighted points, manual partial grade, pending not counted, full coverage separate",()=>{
 const s=K.summary([item("a",0.02),item("b",2,2),item("c",null,4),item("d",0,2)]);
 assert.equal(s.earned,2.02);assert.equal(s.possible,5);assert.equal(s.assigned,9);
 assert.equal(s.checked,3);assert.equal(s.total,4);assert.equal(s.distinct,3);assert.equal(s.partial,1);assert.equal(s.wrong,1);assert.equal(s.full,false);
 assert.ok(Math.abs(s.percent-40.4)<1e-8);
});
test("chronological cumulative result, latest trend, distinct repetition and repeated errors",()=>{
 const a=work("a",[item("1",0),item("2",1),item("3",0),item("4",1)]);
 const b=work("b",[item("1",0),item("5",1),item("6",1),item("7",1)],"2026-12-10T12:00:00Z");
 const x=K.analyze([b,a],opts),t=x.topics[0];
 assert.equal(x.history[0].id,"a");assert.equal(t.score.percent,62.5);assert.equal(t.last.score.percent,75);
 assert.equal(t.score.distinct,7);assert.equal(t.comparison.delta,25);assert.equal(t.comparison.overlap,1);
 assert.equal(t.repeatErrors,1);assert.equal(t.band,"mid");
});
test("only one assessment or repeated question insufficient; incomplete latest suppresses trend",()=>{
 const a=work("a",[item("1",1),item("1",1),item("1",1)]);
 assert.equal(K.analyze([a],opts).topics[0].band,"limited");
 const b=work("b",[item("1",1),item("2",1),item("3",null)],"2026-12-11T12:00:00Z");
 const r=K.analyze([a,b],opts);assert.equal(r.topics[0].band,"limited");assert.equal(r.topics[0].comparison,null);
});
test("subject and period filters exclude reopened, ungraded, other subject",()=>{
 const t=work("a",[item("1",1)],"2026-11-01T12:00:00Z");
 const u=work("b",[item("2",0)],"2026-12-18T12:00:00Z");
 const v=work("c",[item("3",1)],"2026-12-19T12:00:00Z","Math");
 const w=work("d",[item("4",1)],null);
 const x=K.analyze([t,u,v,w],{...opts,days:30});
 assert.equal(x.testCount,1);assert.equal(x.overall.percent,0);assert.equal(x.history[0].id,"b");
 assert.equal(K.subjects([t,u,v,w]).length,2);
});
test("no topic is never diagnosed; question tags normalized, not synonyms",()=>{
 const a=work("a",[item("1",0,1,""),item("2",0,1,"Some / Any"),item("3",0,1,"SOME / ANY"),item("4",1,1,"Quantifiers")]);
 const x=K.analyze([a],opts);
 assert.equal(x.topics.length,3);assert.equal(x.topics.find(t=>!t.key).band,"none");
 assert.equal(x.topics.find(t=>t.key==="some / any").score.checked,2);
});
test("0% is valid but no grades has no percentage",()=>{
 assert.equal(K.summary([item("x",0)]).percent,0);
 assert.equal(K.summary([item("x",null)]).percent,null);
});
