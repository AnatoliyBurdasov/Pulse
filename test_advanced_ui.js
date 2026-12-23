"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test"),vm=require("node:vm"),fs=require("node:fs");
const A=require("./public/advanced-formats.js"),Analytics=require("./public/analytics-core.js");
const React={createElement:(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(x=>x!==false&&x!=null)})};
const find=(node,pred)=>[...(node&&typeof node==="object"&&pred(node)?[node]:[]),...(node?.children||[]).flatMap(c=>find(c,pred))];
const label=(node,s)=>find(node,x=>x.props["aria-label"]===s)[0];
const text=n=>typeof n==="string"?n:(n?.children||[]).map(text).join("");
const btn=(node,s)=>find(node,x=>x.type==="button"&&text(x)===s)[0];
test("order editor uses correct sequence, allows duplicate tokens, inserts and removes without corrupting key",()=>{
 let q={type:"order",prompt:"Order",answer:"",...A.fresh("order")};
 const patch=p=>q={...q,...p};
 const edit=()=>A.editor(React,{q,patch,locked:false});
 ["the","cat","the"].forEach((s,i)=>label(edit(),"Фрагмент "+(i+1)).props.onChange({target:{value:s}}));
 assert.deepEqual(q.key.map(i=>q.options[i]),["the","cat","the"]);
 assert.equal(A.metaError(q),"");
 btn(edit(),"+ Добавить фрагмент").props.onClick();
 label(edit(),"Фрагмент 4").props.onChange({target:{value:"dog"}});
 assert.deepEqual(q.key.map(i=>q.options[i]),["the","cat","the","dog"]);
 label(edit(),"Удалить фрагмент 4").props.onClick();
 assert.deepEqual(q.key.map(i=>q.options[i]),["the","cat","the"]);
});
test("order pupil controls preserve state, support reorder, duplicate words and clear",()=>{
 const q={type:"order",options:["is","There","a cat."],prompt:"Order"};
 let v="";const draw=()=>A.answer(React,{q,value:v,onChange:x=>v=x,disabled:false});
 btn(draw(),"There").props.onClick();assert.equal(A.complete(q,v),false);
 btn(draw(),"a cat.").props.onClick();btn(draw(),"is").props.onClick();
 label(draw(),"Сдвинуть влево 3").props.onClick();
 assert.equal(A.readable(q,v),"There is a cat.");assert.equal(A.complete(q,v),true);
 label(draw(),"Убрать There (1)").props.onClick();assert.equal(A.complete(q,v),false);
 btn(draw(),"Очистить").props.onClick();assert.equal(v,"");
 assert.equal(A.complete(q,"[0,0,1]"),false);
});
test("multi-gap inline inputs save partial answers; full state, validation and display",()=>{
 const q={type:"gaps",prompt:"There ___ a book and there ___ two pens.",gaps:[["is"],["are","were"]]};
 let v="";const draw=()=>A.answer(React,{q,value:v,onChange:x=>v=x,disabled:false});
 label(draw(),"Пропуск 1").props.onChange({target:{value:"is"}});
 assert.equal(v,'["is",""]');assert.equal(A.complete(q,v),false);
 label(draw(),"Пропуск 2").props.onChange({target:{value:"are"}});
 assert.equal(A.complete(q,v),true);assert.equal(A.readable(q,v),"(1) is · (2) are");
 assert.equal(A.solution(q),"(1) is · (2) are / were");
 assert.equal(A.metaError(q),"");
 assert.ok(A.metaError({...q,gaps:[["is"],["are","ARE"]]}));
 assert.deepEqual(A.clean({...q,gaps:[["is"," "],["are"," were "]]}).gaps,[["is"],["are","were"]]);
});
test("correction key, variants, and matching shuffle with partial flag",()=>{
 let q={type:"correction",prompt:"He don't work.",answer:"He doesn't work.",alternatives:["He does not work."]};
 let value="";const element=A.answer(React,{q,value,onChange:x=>value=x,disabled:false});
 element.props.onChange({target:{value:"He does not work."}});assert.equal(A.complete(q,value),true);
 assert.equal(A.metaError(q),"");assert.match(A.solution(q),/He does not work/);
 let m={type:"match",options:["2","1","3"],key:[1,0,2],left:["one","two","three"]};
 const draw=()=>A.matchSettings(React,{q:m,patch:x=>m={...m,...x},locked:false});
 find(draw(),x=>x.type==="input"&&x.props.type==="checkbox")[0].props.onChange({target:{checked:true}});
 btn(draw(),"Перемешать правые варианты").props.onClick();assert.equal(m.partialCredit,true);
 assert.deepEqual(m.key.map(i=>m.options[i]),["1","2","3"]);
});
test("analytics uses complete advanced questions and human-readable keys",()=>{
 const qs=[{type:"gaps",prompt:"___ and ___",gaps:[["is"],["are"]],points:2},{type:"order",prompt:"Order",options:["B","A"],key:[1,0],points:1}];
 assert.equal(Analytics.complete(qs[0],'["is",""]'),false);
 assert.equal(Analytics.complete(qs[0],'["is","are"]'),true);
 assert.equal(Analytics.complete(qs[1],'[1]'),false);
 assert.equal(Analytics.readable(qs[1],'[1,0]'),"A B");
 assert.equal(Analytics.solution(qs[0]),"(1) is · (2) are");
 const r=Analytics.evaluation(qs[0],{answers:['["is","is"]'],grades:[1]},0);assert.equal(r.status,"partial");
});
test("shipped teacher and pupil bundles actually invoke advanced renderer and completion helper",()=>{
 for(const [f,c,r,a,react] of [["app","qa","Bt","Jh","Y"],["pupil","du","Do","rh","da"]]){
   const b=fs.readFileSync("public/"+f+".js","utf8");
   const start=b.indexOf("function "+c+"("),end=f==="pupil"?b.indexOf("var da,dh",start):b.indexOf("function ",b.indexOf("function "+a+"(")+1);
   const scope={PulseAdvanced:A,[react]:{default:React}};
   const code=b.slice(start,end);
   vm.runInNewContext(code+";globalThis.testHooks={complete:"+c+",readable:"+r+",answer:"+a+"}",scope);
   const q={type:"order",options:["b","a"],prompt:"Order"};
   assert.equal(scope.testHooks.complete(q,'[1]'),false);
   assert.equal(scope.testHooks.readable(q,'[1,0]'),"a b");
   const result=scope.testHooks.answer({q,value:"",onChange:()=>{},disabled:false});
   assert.ok(find(result,x=>x.props.className==="advanced-order-bank").length);
   assert.match(fs.readFileSync("public/"+(f==="app"?"index":"pupil")+".html","utf8"),/advanced-formats\.js/);
 }
});
