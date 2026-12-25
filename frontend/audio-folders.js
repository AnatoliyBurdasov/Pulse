// View helpers only: no saved work or recording data is changed here.
export const hasListeningMedia = (work, numbers = []) => numbers.length > 0 || (work.audioScripts?.length || 0) > 0
export const recordingPreview = text => String(text || "").replace(/\s+/g, " ").trim().slice(0, 140)
export function pauseOtherRecordings(root, keep = null) {
  root?.querySelectorAll("audio").forEach(audio => { if (audio !== keep) audio.pause() })
}
