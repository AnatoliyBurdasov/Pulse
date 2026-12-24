"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const L=require("./ui_lab"),Advanced=require("./public/advanced-formats.js");

for(const bundle of ["app","pupil"]){
  test(bundle+": real student explanation is shown in results and repeat practice",()=>{
    const h=L.component(bundle,"ew-report",{globals:{window:{location:{search:"",hash:""}}}});
    const result=h.render(h.react.React,"answer",()=>true,(q,v)=>v,q=>q.answer,()=>"date",()=>"time");
    const note="После -ch добавляется -es: match → matches.\nПоэтому -s не подходит.";
    const q={type:"choice",prompt:"match → match___",options:["-s","-es"],answer:"-es",points:1,studentTip:note};
    const work={questions:[q]},student={id:"s",grades:[0],answers:["-s"],submittedAt:"date"};
    const unchanged=JSON.stringify(student);
    const draw=()=>h.react.render(()=>result({work,student}));let tree=draw();
    let why=L.all(tree,n=>n.props.className==="ew-why")[0];
    assert.match(L.text(why),/Разбор ответа/);assert.ok(L.text(why).includes(note));
    assert.doesNotMatch(L.text(why),/Сопоставь выбранный/);
    const repeat=L.all(tree,n=>n.type==="button"&&L.text(n)==="Повторить задание")[0];repeat.props.onClick();
    tree=draw();L.all(tree,n=>n.type==="button"&&L.text(n)==="Проверить")[0].props.onClick();
    tree=draw();why=L.all(tree,n=>n.props.className==="ew-why")[0];assert.ok(L.text(why).includes(note));
    assert.equal(JSON.stringify(student),unchanged);
  });

  test(bundle+": missing student explanation is labelled honestly rather than as an explanation",()=>{
    const h=L.component(bundle,"ew-report",{globals:{window:{location:{search:"",hash:""}}}});
    const result=h.render(h.react.React,"answer",()=>true,(q,v)=>v,q=>q.answer,()=>"date",()=>"time");
    const work={questions:[{type:"choice",prompt:"cliff → cliff___",answer:"-s",points:1}]};
    const tree=h.react.render(()=>result({work,student:{grades:[0],answers:["-es"],submittedAt:"date"}}));
    const why=L.all(tree,n=>n.props.className==="ew-why")[0];
    assert.match(L.text(why),/Как проверить ответ/);assert.match(L.text(why),/ещё не добавлено преподавателем/);
    assert.doesNotMatch(L.text(why),/Разбор ответа/);
  });
}

test("teacher can edit a public explanation after attempts without editing private notes",()=>{
  const compiled=L.load("app"),fn=L.find(compiled,"Объяснение для ученика"),source=compiled.code.slice(fn.start,fn.end);
  const extras=source.match(/\|\|([\w$]+)\[[\w$]+\.type\]/)[1];
  const types=source.match(/Object\.entries\(([\w$]+)\)/)[1];
  const symbols=source.match(/"Правильный ответ "\+([\w$]+)\[/)[1];
  const h=L.component("app","Объяснение для ученика",{globals:{PulseAdvanced:Advanced,[extras]:{},[types]:{choice:"Один вариант"},[symbols]:["A","B"]}});
  const changes=[];
  const q={type:"choice",prompt:"match → match___",options:["-s","-es"],answer:"-es",points:1,
    explanation:"PRIVATE teacher notes",review:{state:"reviewed"}};
  const draw=value=>h.render({q:value,n:0,size:1,locked:true,patch:p=>changes.push(L.json(p))});
  const tree=draw(q);
  const field=L.all(tree,n=>n.props.label==="Объяснение для ученика")[0];
  const input=L.all(field,n=>n.type==="textarea")[0];
  assert.notEqual(input.props.disabled,true);assert.equal(input.props.value,"");
  input.props.onChange({target:{value:"После -ch добавляется -es."}});
  assert.deepEqual(changes[0],{studentTip:"После -ch добавляется -es."});
  assert.equal(q.explanation,"PRIVATE teacher notes");
  const privateField=L.all(tree,n=>n.props.label==="Объяснение для преподавателя")[0];
  assert.equal(L.all(privateField,n=>n.type==="textarea")[0].props.disabled,true);
  const legacy=draw({...q,explanation:"Для ученика: Public legacy hint\nPRIVATE second line"});
  const legacyField=L.all(legacy,n=>n.props.label==="Объяснение для ученика")[0];
  assert.equal(L.all(legacyField,n=>n.type==="textarea")[0].props.value,"Public legacy hint");
});
