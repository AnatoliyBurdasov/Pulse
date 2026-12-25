const test = require("node:test")
const assert = require("node:assert/strict")
const { guide, readGuide, saveGuide } = require("./frontend/audio-guide")

const memory = () => {
  const data = new Map()
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) }
}

test("both languages have the same steps, buttons and warnings", () => {
  assert.equal(guide.ru.steps.length, 11)
  assert.equal(guide.uz.steps.length, 11)
  assert.deepEqual(guide.uz.steps.map((s) => s.buttons), guide.ru.steps.map((s) => s.buttons))
  assert.equal(guide.uz.warnings.length, guide.ru.warnings.length)
})

test("the choice is remembered for each pupil separately", () => {
  const storage = memory()
  saveGuide("Даня", { seen: true, lang: "uz" }, storage)
  assert.deepEqual(readGuide(" даня ", storage), { seen: true, lang: "uz" })
  assert.deepEqual(readGuide("Макар", storage), { seen: false, lang: "ru" })
})

test("a browser that cannot store still opens the work", () => {
  const broken = { getItem() { throw Error() }, setItem() { throw Error() } }
  assert.deepEqual(readGuide("A", broken), { seen: false, lang: "ru" })
  assert.doesNotThrow(() => saveGuide("A", { seen: true, lang: "ru" }, broken))
})
