import React, {useRef,useState} from "react"

export function ListeningPlayer({src,label,student=false,hint=""}) {
  const audio=useRef(null)
  const [speed,setSpeed]=useState(1)
  return <div className="listening-controls">
    <audio ref={audio} controls controlsList={student?"nodownload":undefined} src={src} aria-label={label} onRateChange={e=>setSpeed(e.currentTarget.playbackRate)}/>
    <div className="row listening-buttons">
      <button type="button" className="btn secondary" onClick={()=>{const a=audio.current;if(a?.readyState)a.currentTime=Math.max(0,a.currentTime-5)}}>Назад 5 секунд</button>
      {[0.75,1].map(rate=><button key={rate} type="button" className="btn secondary" aria-pressed={speed===rate} onClick={()=>{if(audio.current)audio.current.playbackRate=rate;setSpeed(rate)}}>{rate}×</button>)}
    </div>
    {hint&&<small className="listening-hint">{hint}</small>}
  </div>
}
