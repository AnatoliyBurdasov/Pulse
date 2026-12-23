const test = require("node:test");
const assert = require("node:assert");
const { pair } = require("./public/batch.js");

test("recordings are paired with tests by file name", () => {
  const tests = ["pets.json", "Clothes.json", "weekend.json", "unit 1.json"];
  const sounds = ["PETS.mp3", "clothes.m4a", "weekend 1.mp3", "weekend_2.wav", "weekend (3).mp3", "unit 1.mp3", "shop.mp3", "pets-story.mp3"];
  assert.deepStrictEqual(pair(tests, sounds), [0, 1, 2, 2, 2, 3, -1, -1]);
});

test("a name typed on a Mac still matches", () => {
  assert.deepStrictEqual(pair(["\u0439.json"], ["\u0438\u0306.mp3"]), [0]);
});
