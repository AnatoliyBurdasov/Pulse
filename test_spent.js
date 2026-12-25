const test = require("node:test")
const assert = require("node:assert/strict")
const { duration, spent } = require("./frontend/spent")

test("durations are written in words", () => {
  assert.deepEqual([45, 60, 760, 3600, 7500, 90000].map(duration),
    ["45 с", "1 мин", "12 мин 40 с", "1 ч", "2 ч 5 мин", "1 дн 1 ч"])
})

test("time is known only for a handed-in attempt", () => {
  const startedAt = "2026-12-25T10:00:00+00:00"
  assert.equal(spent({ startedAt, submittedAt: null }), "")
  assert.equal(spent({ startedAt, submittedAt: "2026-12-25T10:12:40+00:00" }), "12 мин 40 с")
  assert.match(spent({ startedAt, submittedAt: "2026-12-25T10:01:00+00:00", finishedByTeacher: true }), /завершил учитель/)
})
