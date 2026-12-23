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
