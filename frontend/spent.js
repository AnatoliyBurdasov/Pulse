// How long a pupil took: from the first entry into the test to handing it in.
function duration(seconds) {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return s + " с"
  const m = Math.floor(s / 60)
  if (m < 60) return m + " мин" + (s % 60 ? " " + (s % 60) + " с" : "")
  const h = Math.floor(m / 60)
  if (h < 24) return h + " ч" + (m % 60 ? " " + (m % 60) + " мин" : "")
  const d = Math.floor(h / 24)
  return d + " дн" + (h % 24 ? " " + (h % 24) + " ч" : "")
}
function spent(student) {
  const seconds = (Date.parse(student?.submittedAt) - Date.parse(student?.startedAt)) / 1000
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  // The teacher ended the test: the end is not the moment the pupil finished.
  return duration(seconds) + (student.finishedByTeacher ? " (завершил учитель)" : "")
}
module.exports = { duration, spent }
