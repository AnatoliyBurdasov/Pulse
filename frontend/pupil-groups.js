// Grouping of attempts for the «Ученики» page; kept apart from React so it can be tested.
// Same rule as the server: «Ёлка» and «елка» are one name.
const nameKey = (name) => name.trim().normalize("NFKC").toLowerCase().replace(/ё/g, "е")

// One person per row: attempts are joined by the permanent profile, otherwise by name.
function groupStudents(works, helpers) {
  const attempts = works
    .filter((w) => w.status !== "draft")
    .flatMap((w) => w.students.map((s) => ({ w, s, profile: w.participation?.profiles?.[s.id] || "" })))
  const byName = {}
  for (const a of attempts)
    if (a.profile) (byName[nameKey(a.s.name)] ||= new Set()).add(a.profile)
  const people = new Map()
  for (const a of attempts) {
    const name = nameKey(a.s.name), known = byName[name]
    // An unlinked attempt joins a profile only when the name points to exactly one.
    const profile = a.profile || (known?.size === 1 ? [...known][0] : "")
    const key = (a.s.demo ? "demo:" : "") + (profile ? "p:" + profile : "n:" + name)
    if (!people.has(key)) people.set(key, { key, profile, demo: !!a.s.demo, attempts: [] })
    people.get(key).attempts.push(a)
  }
  return [...people.values()].map((person) => summary(person, helpers)).sort((a, b) => a.name.localeCompare(b.name, "ru"))
}

const when = ({ s }) => s.submittedAt || s.startedAt || ""

function summary(person, { total, score, pending, online }) {
  const list = [...person.attempts].sort((a, b) => when(b).localeCompare(when(a)))
  const checked = list.filter(({ s, w }) => s.submittedAt && !pending(s) && total(w) > 0)
  const percents = checked.map(({ s, w }) => (100 * score(s)) / total(w))
  const average = percents.length ? Math.round(percents.reduce((a, b) => a + b, 0) / percents.length) : null
  const change = percents.length > 1 ? percents[0] - percents[1] : 0
  return {
    ...person,
    attempts: list,
    name: list[0].s.name,
    last: when(list[0]),
    average,
    trend: change >= 5 ? "up" : change <= -5 ? "down" : "",
    review: list.some(({ s }) => pending(s)),
    help: average != null && average < 60,
    blank: list.some((a) => a.s.submittedAt && a.w.questions.length && a.s.answers.every((x) => !String(x || "").trim())),
    unfinished: list.some(({ s }) => !s.submittedAt),
    online: list.some(({ s }) => !s.submittedAt && online(s)),
  }
}

module.exports = { groupStudents }
