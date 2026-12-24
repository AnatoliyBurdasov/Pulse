// Teacher dashboard only. All calendar components use the browser's local timezone.
const months = ["янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."]
function parse(value) {
  if (typeof value !== "string" || !value.trim()) return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}
function dateLabel(value) {
  const date = parse(value)
  return date ? `${date.getDate()} ${months[date.getMonth()]} ${date.getFullYear()}` : "Дата неизвестна"
}
function participationRange(values) {
  const dates = values.map(parse).filter(Boolean).sort((a, b) => a - b)
  if (!dates.length) return "Дата неизвестна"
  const first = dates[0], last = dates[dates.length - 1]
  if (first.toDateString() === last.toDateString()) return dateLabel(first.toISOString())
  if (first.getFullYear() === last.getFullYear()) {
    if (first.getMonth() === last.getMonth()) return `${first.getDate()}–${dateLabel(last.toISOString())}`
    return `${first.getDate()} ${months[first.getMonth()]} – ${dateLabel(last.toISOString())}`
  }
  return `${dateLabel(first.toISOString())} – ${dateLabel(last.toISOString())}`
}
module.exports = { dateLabel, participationRange }
