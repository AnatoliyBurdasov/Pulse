// Pulse topic analytics: no network, storage, model or database mutation.
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PulseAnalytics = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const topicName = q => typeof q.topic === "string" ? q.topic.normalize("NFKC").trim().replace(/\s+/g, " ") : "";
  const topicKey = q => topicName(q).toLowerCase();
  function complete(q, a) {
    if (typeof a !== "string" || !a.trim()) return false;
    if(q.type==="gaps"){
      try{const v=JSON.parse(a);return Array.isArray(v)&&v.length===(q.prompt.match(/_{2,}/g)||[]).length&&v.every(x=>typeof x==="string"&&x.trim()&&x.length<=200)}catch{return false}
    }
    if(q.type==="correction")return a.length<=500;
    if (!["multi","match","order"].includes(q.type)) return true;
    try {
      const v = JSON.parse(a);
      if (!Array.isArray(v) || !v.length) return false;
      const valid = v.every(x => Number.isInteger(x) && x >= 0 && x < (q.options || []).length);
      return valid && new Set(v).size === v.length &&
        (q.type !== "match" || v.length === (q.left || []).length) && (q.type!=="order"||v.length===q.options.length);
    } catch { return false; }
  }
  function evaluation(q, s, i) {
    const answer = s.answers?.[i];
    const grade = s.grades?.[i];
    const answered = complete(q, answer);
    const valid = typeof grade === "number" && Number.isFinite(grade) && grade >= 0 && grade <= q.points;
    // Saved grade is authoritative, including an explicit manual grade without a complete answer.
    const status = valid ? (grade === q.points ? "correct" : grade === 0 ? "wrong" : "partial")
      : answered ? "pending" : "blank";
    return { index: i, answer, answered, grade: valid ? grade : null, status };
  }
  function summarize(questions, indices, students) {
    const result = { earned: 0, possible: 0, assigned: 0, checked: 0, answered: 0,
      correct: 0, wrong: 0, partial: 0, pending: 0, blank: 0, checkedQuestions: 0,
      opportunities: indices.length * students.length, gradedStudents: 0 };
    const checkedIndices = new Set();
    for (const s of students) {
      let hasGrade = false;
      for (const i of indices) {
        const q = questions[i], e = evaluation(q, s, i);
        result.assigned += q.points;
        result[e.status]++;
        if (e.answered) result.answered++;
        if (e.grade !== null) {
          result.checked++;
          result.earned += e.grade;
          result.possible += q.points;
          checkedIndices.add(i);
          hasGrade = true;
        }
      }
      if (hasGrade) result.gradedStudents++;
    }
    result.checkedQuestions = checkedIndices.size;
    const percent = result.possible ? 100 * result.earned / result.possible : null;
    result.earned = round(result.earned);
    result.percent = percent === null ? null : Math.max(0, Math.min(100, percent));
    result.coverage = result.opportunities ? result.checked / result.opportunities : 0;
    // Do not diagnose mastery based on one or two distinct checked questions.
    result.sparse = result.checkedQuestions < 3;
    result.band = percent === null ? "none" : result.sparse ? "limited" :
      percent < 60 ? "low" : percent < 80 ? "mid" : "high";
    return result;
  }
  function pool(work, opts = {}) {
    return (work.students || []).filter(s =>
      (opts.includeDemo || !s.demo) && (opts.all || !!s.submittedAt));
  }
  function analyze(work, opts = {}) {
    const students = pool(work, opts);
    const selected = opts.studentId ? students.filter(s => s.id === opts.studentId) : students;
    const questionGroups = new Map();
    work.questions.forEach((q, i) => {
      const key = topicKey(q);
      if (!questionGroups.has(key)) questionGroups.set(key, { key, name: topicName(q) || "Без темы", indices: [] });
      questionGroups.get(key).indices.push(i);
    });
    const topics = [...questionGroups.values()].map(t => ({
      ...t, group: summarize(work.questions, t.indices, selected),
      cells: students.map(s => summarize(work.questions, t.indices, [s]))
    })).sort((a, b) => (a.group.percent ?? Infinity) - (b.group.percent ?? Infinity) || a.name.localeCompare(b.name, "ru"));
    return { students, selected, topics,
      overall: summarize(work.questions, work.questions.map((_, i) => i), selected) };
  }
  function readable(q, answer) {
    if (!answer) return "—";
    if (!["match", "multi","order","gaps"].includes(q.type)) return String(answer);
    try {
      const arr = JSON.parse(answer);
      if (!Array.isArray(arr)) return String(answer);
      if(q.type==="order")return arr.map(i=>q.options[i]??"…").join(" ");
      if(q.type==="gaps")return arr.map((x,i)=>"("+(i+1)+") "+(x||"…")).join(" · ");
      if (q.type === "multi") return arr.map(i => q.options[i] ?? "…").join(", ") || "—";
      return q.left.map((l, i) => l + " → " + (arr[i] == null ? "…" : q.options[arr[i]] ?? "…")).join("\n");
    } catch { return String(answer); }
  }
  function solution(q) {
    if(q.type==="gaps")return (q.gaps||[]).map((v,i)=>"("+(i+1)+") "+v.join(" / ")).join(" · ");
    if (q.type === "open") return q.answer || "Ручная проверка";
    return Array.isArray(q.key) ? readable(q, JSON.stringify(q.key))
      : [q.answer, ...(q.alternatives || [])].filter(Boolean).join(" / ") || "—";
  }
  function csv(rows) {
    return "\uFEFF" + rows.map(row => row.map(value => {
      let v = String(value ?? "");
      // Protect spreadsheets from formulas in arbitrary student or topic names.
      if (typeof value === "string" && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(v)) v = "'" + v;
      return '"' + v.replace(/"/g, '""') + '"';
    }).join(";")).join("\r\n");
  }
  return { analyze, summarize, evaluation, complete, pool, readable, solution, csv, round };
});
