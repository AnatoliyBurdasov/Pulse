import React from "react"

export function PulseReviewAll({questions,change,disabled}){
 const h=React.createElement;
 const eligible=q=>q.review?.state==="manual"||q.review?.state==="reviewed";
 const items=questions.filter(eligible),total=items.length;
 if(!total)return null;
 const count=items.filter(q=>q.review.state==="reviewed").length;
 const all=count===total;
 function toggle(event){
   const state=event.target.checked?"reviewed":"manual";
   change({questions:questions.map(q=>eligible(q)&&q.review.state!==state?{...q,review:{...q.review,state}}:q)});
 }
 return h("label",{className:"bulk-review"+(all?" complete":"")},
    h("input",{id:"check-all-reviews",type:"checkbox",checked:all,disabled,onChange:toggle,ref:box=>{if(box)box.indeterminate=count>0&&!all}}),
    h("span",null,h("strong",null,"Я проверил все вопросы"),h("small",null,"Формулировки, ключи и объяснения")),
    h("b",{"aria-live":"polite","aria-label":"Подтверждено "+count+" из "+total},count+" / "+total));
}
