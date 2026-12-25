// Shared labels and explicit confirmation for a live policy change.
export function controlLabel(config) {
  return config ? ({free:"Свободный",watch:"Контролируемый",exam:"Экзаменационный"}[config.mode] || "не записан") : "не записан"
}
export function sameControl(a,b) {
  const normalized = c => {
    const mode=c?.mode||"free"
    return [mode,...["tabs","copy","paste","full","shuffle"].map(k=>mode!=="free"&&(c?.[k]??(["tabs","copy","paste"].includes(k)||(k==="full"&&mode==="exam"))))]
  }
  return JSON.stringify(normalized(a))===JSON.stringify(normalized(b))
}
export function controlConfirmation(work) {
  const pupils=work.students.filter(s=>!s.demo)
  const controlCounts={working:work.status==="active"?pupils.filter(s=>!s.submittedAt).length:0,submitted:pupils.filter(s=>s.submittedAt).length}
  if(!window.confirm(`Изменить контроль в этой работе?\nСейчас выполняют: ${controlCounts.working}. Уже сдали: ${controlCounts.submitted}.\nНовые правила применятся к открытым ученикам автоматически. При смене правил контроля счётчики нового периода начнутся заново, прежняя пауза снимется; история событий сохранится.\nПеремешивание действует только на новые попытки. Ответы и баллы сдавших сохранятся.`))return null
  return {expectedControlRevision:work.controlRevision||0,controlCounts}
}
