"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const L=require("./ui_lab");

function storage(){const map=new Map();return {getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,String(v))};}
function globals(bundle){
  const compiled=L.load(bundle),claim=L.find(compiled,"pulse-celebrated-");
  const name=compiled.code.slice(claim.start,claim.end).match(/([\w$]+)\.kindOf\b/)[1];
  return {[name]:require("./frontend/kinds")};
}
function claimant(bundle,local=storage(),random=.1){
  const math=Object.create(Math);math.random=()=>random;
  return L.component(bundle,"pulse-celebrated-",{globals:{...globals(bundle),Math:math,
    window:{localStorage:local},sessionStorage:storage()}});
}

for(const bundle of ["app","pupil"]){
  test(bundle+": all approved phrases use the pupil name and ignore marks",()=>{
    const expected=["Миссия выполнена, Даша $&! 🎉 Английский побеждён!","Level up, Даша $&! 🚀 +100 к английскому","Well done, Даша $&! ⭐ Можно выдохнуть и налить чаю ☕"];
    for(const [i,random] of [0,.4,.9].entries()){
      const h=claimant(bundle,storage(),random);
      for(const score of [0,1]){
        const value=h.render({work:{title:"Test",kind:"test"},student:{id:String(score),name:"Даша $&",grades:[score]}},new Set());
        assert.equal(value.message,expected[i]);
      }
    }
  });

  test(bundle+": homework label supports assigned attempts, explicit type and automatic title",()=>{
    const h=claimant(bundle);
    for(const [i,work] of [{title:"Unit 8",kind:"homework"},{title:"Домашняя работа 5"},{title:"Generic",kind:"test"}].entries()){
      const value=h.render({work,student:{id:String(i),name:"Лена",...(i===2?{homeworkAttempt:1}:{})}},new Set());
      assert.equal(value.message,"Домашка сдана, Лена! 📚 Свобода!");
    }
  });

  test(bundle+": persistent marker covers a fresh tab and a new homework attempt has its own marker",()=>{
    const local=storage(),data={work:{title:"Unit"},student:{id:"pupil",name:"Ира",startedAt:"start",homeworkAttempt:1}};
    const first=claimant(bundle,local);assert.ok(first.render(data,new Set()));
    assert.equal(claimant(bundle,local).render(data,new Set()),null);
    const next=claimant(bundle,local).render({...data,student:{...data.student,homeworkAttempt:2}},new Set());
    assert.ok(next);assert.equal(next.message,"Домашка сдана, Ира! 📚 Свобода!");
  });

  for(const reduced of [false,true])test(bundle+": confetti lifetime and reduced motion "+reduced,()=>{
    let timer,listener,closed=0,shown=0;
    const dialog={showModal(){shown++},close(){closed++}};
    const preference={matches:reduced,addEventListener(n,f){listener=f},removeEventListener(){listener=null}};
    const h=L.component(bundle,"pulse-celebration-fall",{globals:{
      window:{matchMedia:()=>preference},document:{activeElement:null},
      setTimeout(fn,ms){timer={fn,ms};return 1},clearTimeout(){timer=null},
    }});
    h.react.render(()=>{h.react.React.useRef(null).current=dialog});
    let dismissed=0;const props={message:"Well done, Лена! ⭐ Можно выдохнуть и налить чаю ☕",close(){dismissed++}};
    const draw=()=>h.render(props);let tree=draw();
    assert.equal(shown,1);assert.equal(timer.ms,2600);
    const pieces=()=>L.all(tree,n=>n.type==="span");
    assert.equal(pieces().length,reduced?0:44);
    assert.equal(L.all(tree,n=>n.type==="audio").length,0);
    if(!reduced){preference.matches=true;listener();tree=draw();assert.equal(pieces().length,0);preference.matches=false;listener();tree=draw();assert.equal(pieces().length,44)}
    timer.fn();tree=draw();assert.equal(pieces().length,0);assert.match(L.text(tree),/Лена/);
    const button=L.all(tree,n=>n.type==="button")[0];button.props.onClick();assert.equal(dismissed,1);
    h.unmount();assert.equal(closed,1);assert.equal(timer,null);assert.equal(listener,null);
  });
}
