// Preserve the exact script, including punctuation, spaces and line breaks.
const normalize = value => value.toLowerCase().replace(/’/g, "'").replace(/[‐‑]/g, "-").trim().replace(/\s+/g, " ")
const markupPattern = () => /\[неразборчиво\]|[\p{L}\p{N}]+(?:[’'‐‑-][\p{L}\p{N}]+)*/gu

function analyzeVocabulary(text, vocabulary = []) {
  const words = [...text.matchAll(markupPattern())].filter(m => m[0] !== "[неразборчиво]")
  const byFirst = new Map(), found = new Set(), used = new Map()
  for (const entry of vocabulary) {
    const key = normalize(entry.term), parts = key.split(" ")
    const candidates = byFirst.get(parts[0]) || []
    candidates.push({ entry, key, parts })
    byFirst.set(parts[0], candidates)
  }
  for (const candidates of byFirst.values()) candidates.sort((a,b) => b.parts.length - a.parts.length)
  function matches(i, candidate) {
    return candidate.parts.every((part,j) => {
      const w = words[i+j]
      if (!w || normalize(w[0]) !== part) return false
      if (!j) return true
      const prev = words[i+j-1]
      return /^[ \t]+$/.test(text.slice(prev.index + prev[0].length, w.index))
    })
  }
  for (let i=0;i<words.length;i++) {
    const candidates = byFirst.get(normalize(words[i][0])) || []
    for (const candidate of candidates) if (matches(i,candidate)) {
      found.add(candidate.key)
      if (!used.has(i)) used.set(i,candidate)
    }
  }
  let cursor=0, missing=0
  const chunks=[], missingTerms=new Map()
  for (let i=0;i<words.length;) {
    const w=words[i], choice=used.get(i), count=choice?.parts.length || 1
    const endWord=words[i+count-1], end=endWord.index+endWord[0].length
    if (cursor<w.index) chunks.push({ text:text.slice(cursor,w.index) })
    const chunk={ text:text.slice(w.index,end), word:true, phrase:count>1, translation:choice?.entry.translation || "" }
    chunks.push(chunk)
    if (!chunk.translation) { missing++; missingTerms.set(normalize(w[0]),w[0]) }
    cursor=end; i+=count
  }
  if (cursor<text.length) chunks.push({text:text.slice(cursor)})
  return {chunks, total:words.length, missing, missingTerms:[...missingTerms.values()], unused:vocabulary.filter(e=>!found.has(normalize(e.term)))}
}

export { analyzeVocabulary, normalize }
