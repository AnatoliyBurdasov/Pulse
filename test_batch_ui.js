const test = require("node:test");
const assert = require("node:assert");
const { pair, combine } = require("./public/batch.js");

test("recordings are paired with tests by file name", () => {
  const tests = ["pets.json", "Clothes.json", "weekend.json", "unit 1.json"];
  const sounds = ["PETS.mp3", "clothes.m4a", "weekend 1.mp3", "weekend_2.wav", "weekend (3).mp3", "unit 1.mp3", "shop.mp3", "pets-story.mp3"];
  assert.deepStrictEqual(pair(tests, sounds), [0, 1, 2, 2, 2, 3, -1, -1]);
});

test("a second download of a JSON keeps its recordings", () => {
  assert.deepStrictEqual(pair(["pets(1).json", "city (2).json"], ["pets.mp3", "city 1.mp3", "city 2.wav"]), [0, 1, 1]);
  // Two copies of one test are ambiguous; an exact name still wins.
  assert.deepStrictEqual(pair(["pets(1).json", "pets(2).json"], ["pets.mp3"]), [-1]);
  assert.deepStrictEqual(pair(["pets(1).json", "pets.json"], ["pets.mp3"]), [1]);
});

test("a name typed on a Mac still matches", () => {
  assert.deepStrictEqual(pair(["\u0439.json"], ["\u0438\u0306.mp3"]), [0]);
});

test("several tests become one, and instructions name the right recording", () => {
  const doc = (title, ...instructions) => ({ format: "pulse-test", version: 1, title, showResults: true,
    questions: instructions.map((instruction) => ({ instruction, prompt: title })) });
  const one = combine([doc("a", "Listen.", ""), doc("b", "Listen."), doc("c", "Read."), doc("d", "Listen.")], [1, 2, 0, 1], "All");
  assert.strictEqual(one.title, "All");
  assert.deepStrictEqual(one.questions.map((q) => q.instruction),
    ["Recording 1. Listen.", "Recording 1.", "Recordings 2\u20133. Listen.", "Read.", "Recording 4. Listen."]);
  assert.deepStrictEqual(one.questions.map((q) => q.prompt), ["a", "a", "b", "c", "d"]);
});

test('merged scripts retain exact text and follow recording offsets',()=>{
 const a={format:'pulse-test',version:1,title:'A',questions:[{prompt:'A'}],audioScripts:[{number:1,text:'  A: hello.\r\nB: Hi!\n'}]};
 const b={...a,title:'B',audioScripts:[{number:2,text:'C: [неразборчиво]'}]};
 const merged=combine([a,b],[1,2],'Combined');
 assert.deepStrictEqual(merged.audioScripts,[a.audioScripts[0],{number:3,text:b.audioScripts[0].text}]);
 assert.strictEqual(a.audioScripts[0].number,1);assert.strictEqual(b.audioScripts[0].number,2);
 const pending=combine([a,b],[0,0],'Pending');
 assert.deepStrictEqual(pending.audioScripts,merged.audioScripts);
 assert.throws(()=>combine([a,b],[1,0],'Partial'),/добавьте все записи/);
});

{
 const {combine}=require("./public/batch.js");
 const part={questions:[{prompt:"x",evidence:{audioScriptNumber:1,phrase:"hello",occurrence:1}}],audioScripts:[{number:1,text:"hello hello",hideWords:{verbs:[],keywords:["hello"]}}]};
 const work=combine([part,part],[1,1],"Review");
 require("node:assert/strict").equal(work.questions[1].evidence.audioScriptNumber,2);
 require("node:assert/strict").deepEqual(work.audioScripts[1].hideWords,part.audioScripts[0].hideWords);
}

test('combined title uses a shared title and falls back for different or incomplete files',()=>{
 const {combinedTitle}=require('./public/batch.js');
 assert.strictEqual(combinedTitle([{title:'Общий тест'},{title:'Общий тест'}],''),'Общий тест');
 assert.strictEqual(combinedTitle([{title:'One'},{title:'Two'}],''),'Аудирование: общий тест');
 for(const docs of [[],[{title:'One'}],[{title:'One'},undefined],[{title:''},{title:''}]])
  assert.strictEqual(combinedTitle(docs,''),'Аудирование: общий тест');
 assert.strictEqual(combinedTitle([{title:'One'},{title:'one'}],''),'Аудирование: общий тест');
});

// Run the real event handlers, including asynchronous file validation. No DOM library needed.
function batchTitlePage(){
 const vm=require('node:vm'),fs=require('node:fs');
 class Element {
  constructor(){this.value='';this.checked=false;this.children=[];this.listeners={};this.disabled=false;}
  append(...children){this.children.push(...children)}
  replaceChildren(...children){this.children=[...children]}
  setAttribute(){}
  addEventListener(name,fn){this.listeners[name]=fn}
 }
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id)};
 get('batch-name').value='Аудирование: общий тест';get('batch-combine').checked=true;
 const imported=[];
 vm.runInNewContext(fs.readFileSync(__dirname+'/public/batch.js','utf8'),{
  document:{getElementById:get,createElement:()=>new Element()},window:{addEventListener(){}},TextDecoder,
  Option:class extends Element{},
  fetch:async(path,options)=>{
   const data=JSON.parse(options.body),doc=JSON.parse(data.text);
   if(path.endsWith('/import-preview'))return {ok:true,json:async()=>({work:doc,warnings:[]})};
   imported.push(doc);return {ok:true,json:async()=>({id:'combined'})};
  }
 });
 return {get,imported,async choose(titles){
  const files=titles.map((title,i)=>{const bytes=Buffer.from(JSON.stringify({format:'pulse-test',version:1,title,questions:[{prompt:'Question '+i}]}));return {name:i+'.json',size:bytes.length,arrayBuffer:async()=>bytes}});
  await get('batch-files').listeners.change({target:{files}});
 },edit(value){get('batch-name').value=value;get('batch-name').listeners.input()}};
}

test('real batch handlers refresh an untouched suggestion when files change',async()=>{
 const page=batchTitlePage();
 await page.choose(['Same','Same']);assert.strictEqual(page.get('batch-name').value,'Same');
 await page.choose(['One','Two']);assert.strictEqual(page.get('batch-name').value,'Аудирование: общий тест');
 await page.choose(['New','New']);assert.strictEqual(page.get('batch-name').value,'New');
 await page.get('batch-create').listeners.click();assert.strictEqual(page.imported[0].title,'New');
});

test('manual batch title survives new files and combine toggles, including a cleared field',async()=>{
 const page=batchTitlePage();await page.choose(['Same','Same']);page.edit('Мой тест');
 await page.choose(['Different','Titles']);assert.strictEqual(page.get('batch-name').value,'Мой тест');
 page.get('batch-combine').checked=false;page.get('batch-combine').listeners.change();
 page.get('batch-combine').checked=true;page.get('batch-combine').listeners.change();
 assert.strictEqual(page.get('batch-name').value,'Мой тест');
 await page.choose(['New','New']);assert.strictEqual(page.get('batch-name').value,'Мой тест');
 await page.get('batch-create').listeners.click();assert.strictEqual(page.imported[0].title,'Мой тест');
 page.edit('');await page.choose(['Other','Other']);assert.strictEqual(page.get('batch-name').value,'');assert.strictEqual(page.get('batch-create').disabled,true);
});

test('manually entered default title is preserved even before selecting files',async()=>{
 const page=batchTitlePage();page.edit('Аудирование: общий тест');await page.choose(['Same','Same']);
 assert.strictEqual(page.get('batch-name').value,'Аудирование: общий тест');
});
