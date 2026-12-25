const assert=require('node:assert/strict');
const {test}=require('node:test');
const L=require('./ui_lab');
test('live policy confirmation shows current counts, excludes demos and supports cancellation',()=>{
 let message,accepted=false;
 const h=L.component('app','Изменить контроль в этой работе?',{globals:{window:{confirm:text=>{message=text;return accepted}}}});
 const work={status:'active',controlRevision:4,students:[{submittedAt:null},{submittedAt:'done'},{demo:true,submittedAt:null}]};
 assert.equal(h.render(work),null);
 assert.match(message,/Сейчас выполняют: 1/);assert.match(message,/Уже сдали: 1/);
 accepted=true;
 assert.deepEqual(L.json(h.render(work)),{expectedControlRevision:4,controlCounts:{working:1,submitted:1}});
 assert.deepEqual(L.json(h.render({...work,status:'closed'})).controlCounts,{working:0,submitted:1});
});
