// Deterministic longitudinal scoring; teacher-reviewed stored grades are authoritative.
(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;else root.PulseKnowledge=api;
})(typeof globalThis==="object"?globalThis:this,function(){
  "use strict";
  const norm=s=>String(s||"").normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
  const valid=i=>typeof i.grade==="number"&&Number.isFinite(i.grade)&&i.grade>=0&&i.grade<=i.maximum;
  function summary(items){
    let earned=0,possible=0,assigned=0,checked=0,wrong=0,partial=0,correct=0;
    const distinct=new Set(),difficulty=Object.create(null);
    for(const i of items){
      assigned+=i.maximum;
      if(!valid(i))continue;
      checked++;earned+=i.grade;possible+=i.maximum;
      distinct.add(i.fingerprint);
      if(i.grade===i.maximum)correct++;else if(i.grade===0)wrong++;else partial++;
      const level=norm(i.difficulty)||"не указана";
      difficulty[level]=(difficulty[level]||0)+1;
    }
    return {earned,possible,assigned,checked,total:items.length,wrong,partial,correct,
      distinct:distinct.size,ids:[...distinct],difficulty,percent:possible?earned/possible*100:null,
      full:items.length>0&&checked===items.length};
  }
  const attemptTime=a=>Date.parse(a.submittedAt);
  function subjects(history){
    const map=new Map();
    for(const a of history.filter(a=>a.submittedAt)) {
      const key=norm(a.subject);
      if(!map.has(key))map.set(key,a.subject||"Без предмета");
    }
    return [...map].map(([key,name])=>({key,name})).sort((a,b)=>a.name.localeCompare(b.name,"ru"));
  }
  function compare(points){
    if(points.length<2)return null;
    const first=points[0],last=points[points.length-1],a=first.score,b=last.score;
    if(!a.full||!b.full||a.distinct<3||b.distinct<3||a.percent===null||b.percent===null)return null;
    const prev=new Set(a.ids);
    return {delta:b.percent-a.percent,overlap:b.ids.filter(id=>prev.has(id)).length,
      first:first.id,last:last.id,latestDistinct:b.distinct,
      firstPercent:a.percent,lastPercent:b.percent};
  }
  function analyze(history, opts={}){
    const days=Number(opts.days)||0,now=opts.now??Date.now();
    const attempts=history.filter(a=>a.submittedAt&&norm(a.subject)===opts.subject&&
      (!days||attemptTime(a)>=now-days*86400000)).sort((a,b)=>attemptTime(a)-attemptTime(b)||a.id.localeCompare(b.id));
    const historyPoints=attempts.map(a=>({...a,score:summary(a.items)}));
    const topicMap=new Map();
    for(const a of attempts){
      const byTopic=new Map();
      for(const item of a.items){
        const key=item.topicKey;
        if(!byTopic.has(key))byTopic.set(key,[]);
        byTopic.get(key).push(item);
        if(!topicMap.has(key))topicMap.set(key,{key,name:item.topic||"Без темы",items:[],points:[],errorWorks:new Map()});
        const t=topicMap.get(key);
        t.items.push(item);
        if(valid(item)&&item.grade<item.maximum){
          if(!t.errorWorks.has(item.fingerprint))t.errorWorks.set(item.fingerprint,new Set());
          t.errorWorks.get(item.fingerprint).add(a.id);
        }
      }
      for(const [key,items] of byTopic){
        topicMap.get(key).points.push({id:a.id,workId:a.workId,title:a.title,submittedAt:a.submittedAt,
          score:summary(items)});
      }
    }
    const topics=[...topicMap.values()].map(t=>{
      const score=summary(t.items),last=t.points[t.points.length-1],comparison=compare(t.points);
      // Separate distinct questions from multiple exposures of the same item.
      const gradedTests=t.points.filter(p=>p.score.checked>0).length;
      let band="none";
      if(t.key&&score.percent!==null){
        if(score.distinct<3||last.score.distinct<3||gradedTests<2||!last.score.full)band="limited";
        else band=last.score.percent<60?"low":last.score.percent<80?"mid":"high";
      }
      return {key:t.key,name:t.name,score,last,points:t.points,comparison,gradedTests,
        repeatErrors:[...t.errorWorks.values()].filter(set=>set.size>=2).length,band};
    }).sort((a,b)=>(a.key?0:1)-(b.key?0:1)||(a.last.score.percent??Infinity)-(b.last.score.percent??Infinity)||a.name.localeCompare(b.name,"ru"));
    return {history:historyPoints,topics,overall:summary(attempts.flatMap(a=>a.items)),testCount:attempts.length,
      allComparison:compare(historyPoints)};
  }
  return {norm,summary,subjects,compare,analyze};
});
