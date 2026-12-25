// Texts and storage of the pupil's listening guide. Nothing here touches answers or the server.
const guide = {
  ru: {
    title: "🎧 КАК ДЕЛАТЬ ЗАДАНИЕ С АУДИО",
    steps: [
      { icon: "🔗", text: "Открой ссылку от учителя в браузере (Safari или Chrome)." },
      { icon: "🔑", text: "Войди: персональный код или имя и ПИН-код." },
      { icon: "🎧", text: "Надень наушники и найди тихое место." },
      { icon: "▶️", text: "Нажми «Загрузить запись», потом ▶.", buttons: ["Загрузить запись", "▶"] },
      { icon: "👀", text: "Сначала быстро прочитай вопросы. Потом выбери удобный способ:", options: [
        "Отвечай во время прослушивания: вопросы идут по порядку записи. Пропустил ответ? Не останавливайся, слушай дальше и вернись потом.",
        "Или сначала послушай всю запись, а потом отвечай."] },
      { icon: "☑️", text: "Читай задание внимательно: иногда нужно выбрать не один, а два правильных ответа или больше. Отметь все подходящие." },
      { icon: "🔁", text: "Послушай ещё раз и проверь свои ответы." },
      { icon: "⏪", text: "Не успеваешь? Нажми «Назад 5 секунд» или выбери скорость 0.75×.", buttons: ["Назад 5 секунд", "0.75×"] },
      { icon: "🏁", text: "Задание «Обо всей записи» делай в конце." },
      { icon: "🔢", text: "Записей несколько: вверху кнопки «Запись 1, 2, 3…». Номер меняется вместе с вопросом.", buttons: ["1", "2", "3"] },
      { icon: "✅", text: "Ответь на все вопросы и нажми «Сдать».", buttons: ["Сдать"] },
    ],
    warnings: [
      "Не закрывай страницу и не переходи в другие приложения, пока не сдашь.",
      "Запись не загружается? Проверь интернет и нажми ещё раз.",
    ],
    hint: "Назад 5 секунд: послушать снова · 0.75×: медленнее · 1×: обычная скорость",
  },
  uz: {
    title: "🎧 AUDIO TOPSHIRIQNI QANDAY BAJARISH KERAK",
    steps: [
      { icon: "🔗", text: "Oʻqituvchi yuborgan havolani brauzerda oching (Safari yoki Chrome)." },
      { icon: "🔑", text: "Kiring: shaxsiy kod yoki ism va PIN-kod bilan." },
      { icon: "🎧", text: "Quloqchin taqing va tinch joyga oʻtiring." },
      { icon: "▶️", text: "«Загрузить запись» (yozuvni yuklash) tugmasini, keyin ▶ ni bosing.", buttons: ["Загрузить запись", "▶"] },
      { icon: "👀", text: "Avval savollarni tezda oʻqib chiqing. Keyin oʻzingizga qulay usulni tanlang:", options: [
        "Tinglab turib javob bering: savollar yozuv tartibida keladi. Javobni oʻtkazib yubordingizmi? Toʻxtamang, tinglashda davom eting va keyin qaytib keling.",
        "Yoki avval yozuvni oxirigacha tinglab, keyin javob bering."] },
      { icon: "☑️", text: "Topshiriqni diqqat bilan oʻqing: baʼzan bitta emas, ikkita yoki undan koʻp toʻgʻri javobni tanlash kerak. Mos keladigan hammasini belgilang." },
      { icon: "🔁", text: "Yana bir marta tinglang va javoblaringizni tekshiring." },
      { icon: "⏪", text: "Ulgurmayapsizmi? «Назад 5 секунд» (5 soniya orqaga) tugmasini bosing yoki 0.75× tezlikni tanlang.", buttons: ["Назад 5 секунд", "0.75×"] },
      { icon: "🏁", text: "«Обо всей записи» (butun yozuv boʻyicha) topshirigʻini oxirida bajaring." },
      { icon: "🔢", text: "Yozuvlar bir nechta boʻlsa, yuqorida «Запись 1, 2, 3…» tugmalari bor. Raqam savolga qarab oʻzi almashadi.", buttons: ["1", "2", "3"] },
      { icon: "✅", text: "Hamma savolga javob bering va «Сдать» (topshirish) tugmasini bosing.", buttons: ["Сдать"] },
    ],
    warnings: [
      "Topshirmaguningizcha sahifani yopmang va boshqa ilovalarga oʻtmang.",
      "Yozuv yuklanmayaptimi? Internetni tekshiring va yana bosing.",
    ],
    hint: "Назад 5 секунд: qayta tinglash · 0.75×: sekinroq · 1×: oddiy tezlik",
  },
}

// Remembered per pupil name, so a classmate on a shared computer sees the guide too.
const storageKey = (name) => "pulse-audio-guide:" + String(name || "").trim().toLowerCase()
function readGuide(name, storage) {
  try {
    const value = JSON.parse((storage ?? globalThis.localStorage).getItem(storageKey(name)) || "null")
    return { seen: value?.seen === true, lang: value?.lang === "uz" ? "uz" : "ru" }
  } catch {
    return { seen: false, lang: "ru" }
  }
}
function saveGuide(name, value, storage) {
  try {
    ;(storage ?? globalThis.localStorage).setItem(storageKey(name), JSON.stringify(value))
  } catch {}
}
module.exports = { guide, storageKey, readGuide, saveGuide }
