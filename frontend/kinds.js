// Picks a work's folder when the teacher has not chosen one. Nothing is written to the database.
const word = (list) => new RegExp("(^|[^a-zа-яё0-9])(" + list + ")", "i")
const homeworkWords = word("дз(?![а-яё])|д/з|домашка|домашку|домашн[а-яё]*[ -]+(?:задани|работ(?:а|у|ы|е|ой)?(?![а-яё]))|homework|hw(?![a-z])")
const trainingWords = word("работа над ошибками|тренировк|тренажёр|тренажер|practice(?![a-z])")
const classWords = word("разминк|классная работа|на уроке|classwork|warm-?up")
const testWords = word("тест|контрольн|экзамен|проверочн|test(?![a-z])|exam(?![a-z])|quiz(?![a-z])")

function guessKind(work) {
  const title = String(work.title || "")
  if (work.hasHomework || homeworkWords.test(title)) return "homework"
  if (trainingWords.test(title)) return "training"
  if (classWords.test(title)) return "class"
  if (work.control?.mode === "exam" || testWords.test(title)) return "test"
  return ""
}

module.exports = { guessKind, kindOf: (work) => work.kind || guessKind(work) }
