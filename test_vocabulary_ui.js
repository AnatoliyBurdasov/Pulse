"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
(async()=>{
  const source=fs.readFileSync(__dirname+"/frontend/vocabulary.js","utf8");
  const {analyzeVocabulary}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
  const text="I buy A lot of clothes.\r\nI look good! Don't stop. [неразборчиво]";
  const vocab=[["I","я"],["buy","покупаю"],["a lot","много"],["a lot of","много"],["clothes","одежда"],["look good","хорошо выглядеть"],["don’t","не"],["gone","ушёл"]].map(([term,translation])=>({term,translation}));
  const a=analyzeVocabulary(text,vocab);
  assert.equal(a.chunks.map(c=>c.text).join(""),text);
  assert.equal(a.missing,1);
  assert.deepEqual(a.missingTerms,["stop"]);
  assert.deepEqual(a.unused.map(e=>e.term),["gone"]);
  assert.deepEqual(a.chunks.filter(c=>c.phrase).map(c=>c.text),["A lot of","look good"]);
  assert.equal(analyzeVocabulary("a, lot of",vocab).chunks.filter(c=>c.phrase).length,0);
  assert.equal(analyzeVocabulary("a lot\nof",vocab).chunks.filter(c=>c.phrase)[0].text,"a lot");
  assert.equal(analyzeVocabulary("Hello!",[]).missing,1);
  assert.equal(analyzeVocabulary("One word.",[{term:"one",translation:"один"},{term:"word",translation:"слово"}]).missing,0);
  const bigWords=Array.from({length:1000},(_,i)=>"word"+i);
  assert.equal(analyzeVocabulary(bigWords.join(" "),bigWords.map(term=>({term,translation:"слово"}))).missing,0);
  const {combine}=require("./public/batch.js");
  const part={questions:[],audioScripts:[{number:1,text,vocabulary:vocab}]};
  assert.deepEqual(combine([part,part],[1,1],"Combined").audioScripts,[part.audioScripts[0],{...part.audioScripts[0],number:2}]);
  console.log("Vocabulary UI segmentation, coverage, missing words, merge: OK");
})().catch(e=>{console.error(e);process.exitCode=1});

// Exercise the actual rebuilt components shared by teacher and pupil, with
// browser speech methods stubbed (the test never sends text outside the device).
const {test}=require("node:test"), L=require("./ui_lab");
for(const bundle of ["app","pupil","audio"]){
  test(bundle+": click phrase and missing word, pronounce locally, preserve selection on refresh",()=>{
    const spoken=[];
    const local={localService:true,lang:"en-US"}, remote={localService:false,lang:"en-US"};
    let voices=[remote,local];
    const window={SpeechSynthesisUtterance:class{constructor(text){this.text=text}},
      speechSynthesis:{getVoices:()=>voices,cancel(){},speak(u){spoken.push(u)}}};
    const h=L.component(bundle,"pulse-vocab-pop",{globals:{window,document:{addEventListener(){},removeEventListener(){}}}});
    const script={text:"I buy a lot of clothes.",vocabulary:[{term:"a lot of",translation:"много"}]};
    const draw=()=>h.render({script:JSON.parse(JSON.stringify(script))});
    const button=(tree,label)=>L.all(tree,n=>n.type==="button"&&L.text(n)===label)[0];
    let tree=draw();
    assert.equal(L.text(tree),script.text);
    L.all(tree,n=>n.props["aria-label"]==="Перевод: a lot of")[0].props.onClick();
    tree=draw();assert.match(L.text(tree),/много/);
    button(tree,"Произнести").props.onClick();
    assert.equal(spoken[0].text,"a lot of");assert.equal(spoken[0].voice,local);
    L.all(tree,n=>n.props["aria-label"]==="Перевод: clothes")[0].props.onClick();
    tree=draw();assert.match(L.text(tree),/Перевод пока не добавлен/);
    button(tree,"Произнести").props.onClick();assert.equal(spoken[1].text,"clothes");
    voices=[remote];button(draw(),"Произнести").props.onClick();
    assert.equal(spoken.length,2);assert.match(L.text(draw()),/Нет доступного локального английского голоса/);
    button(draw(),"Закрыть").props.onClick();
    assert.equal(L.text(draw()),script.text);
    h.unmount();
  });
}

test("audio review masks entire phrase, opens on click and highlights only the chosen occurrence",()=>{
  const window={speechSynthesis:{getVoices:()=>[]}}
  const h=L.component("audio","pulse-vocab-pop",{globals:{window,document:{addEventListener(){},removeEventListener(){}}}})
  const script={text:"I buy a lot of clothes. I buy a lot of shoes.",vocabulary:[{term:"a lot of",translation:"много"}]}
  let props={script,hideMode:"keywords",hideTerms:["a lot of"]}
  const draw=()=>h.render(props), blanks=tree=>L.all(tree,n=>n.props["aria-label"]==="Открыть пропуск")
  let tree=draw();assert.equal(blanks(tree).length,2)
  blanks(tree)[0].props.onClick()
  tree=draw();assert.equal(blanks(tree).length,1)
  props={...props,hideMode:"",evidenceRange:[script.text.lastIndexOf("a lot of"),script.text.lastIndexOf("a lot of")+8]}
  tree=draw();assert.equal(L.all(tree,n=>n.type==="mark").length,1)
  assert.equal(L.text(L.all(tree,n=>n.type==="mark")[0]),"a lot of")
  props={...props,evidenceRange:null,hideMode:"fifth"}
  tree=draw();tree=draw();assert.equal(blanks(tree).length,2)
  props={...props,hideMode:"manual"};tree=draw();tree=draw()
  L.all(tree,n=>n.props["aria-label"]==="Перевод: a lot of")[0].props.onClick()
  assert.equal(blanks(draw()).length,1)
  h.unmount()
})

for(const bundle of ["app","pupil","audio"]){
  test(bundle+": hideWords without a phrase translation never merge dictionary words or remove translations",()=>{
    const h=L.component(bundle,"pulse-vocab-pop",{globals:{window:{speechSynthesis:{getVoices:()=>[]}},document:{addEventListener(){},removeEventListener(){}}}})
    const script={text:"I look good.\nThey look good!",vocabulary:[{term:"look",translation:"выглядеть"},{term:"good",translation:"хорошо"}]}
    const unchanged=JSON.stringify(script)
    let props={script,hideMode:"",hideTerms:["look good"]}
    const draw=()=>h.render(props)
    let tree=draw();assert.equal(L.text(tree),script.text)
    assert.equal(L.all(tree,n=>n.props["aria-label"]==="Перевод: look good").length,0)
    L.all(tree,n=>n.props["aria-label"]==="Перевод: look")[0].props.onClick()
    assert.match(L.text(draw()),/выглядеть/)
    L.all(draw(),n=>n.props["aria-label"]==="Закрыть перевод")[0].props.onClick()
    props={...props,hideMode:"keywords"};draw();tree=draw()
    const blanks=L.all(tree,n=>n.props["aria-label"]==="Открыть пропуск")
    assert.equal(blanks.length,4)
    assert.equal(L.text(tree),"I ______ ______.\nThey ______ ______!")
    props={...props,hideMode:""};draw();tree=draw()
    assert.equal(L.text(tree),script.text)
    L.all(tree,n=>n.props["aria-label"]==="Перевод: good")[0].props.onClick()
    assert.match(L.text(draw()),/хорошо/)
    assert.equal(JSON.stringify(script),unchanged)
    h.unmount()
  })
}
