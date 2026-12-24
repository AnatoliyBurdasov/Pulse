const test = require("node:test");
const assert = require("node:assert");
const { pair, combine } = require("./public/batch.js");

test("recordings are paired with tests by file name", () => {
  const tests = ["pets.json", "Clothes.json", "weekend.json", "unit 1.json"];
  const sounds = ["PETS.mp3", "clothes.m4a", "weekend 1.mp3", "weekend_2.wav", "weekend (3).mp3", "unit 1.mp3", "shop.mp3", "pets-story.mp3"];
  assert.deepStrictEqual(pair(tests, sounds), [0, 1, 2, 2, 2, 3, -1, -1]);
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
