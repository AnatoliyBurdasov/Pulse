import React from "react"
import { go } from "./ui"

// Pages with their own HTML use only the header from this bundle.
export const pulseStandalone = document.getElementById("pulse-teacher-header")

export function pulseTeacherLinks(section){
 const h=React.createElement;
 const links=[
  ['/','Работы','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  ['/ai','AI Test Generator','M10 3l2.5 6.5L19 12l-6.5 2.5L10 21l-2.5-6.5L1 12l6.5-2.5Z M19 2v6 M16 5h6 M20 17v4 M18 19h4'],
  ['/audio.html','Аудирование','M4 14v-2a8 8 0 0 1 16 0v2 M4 14h3v6H4z M17 14h3v6h-3z'],
  ['/bank.html','Банк заданий','M4 4h5v16H4z M11 4h4v16h-4z M17 6l3-1 3 14-3 1z'],
  ['/students','Ученики','M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M12.5 7a4 4 0 1 0-8 0a4 4 0 0 0 8 0 M16 3.2a4 4 0 0 1 0 7.6 M18 15a4 4 0 0 1 4 4v2'],
  ['/reports','Отчёты','M4 4v16h17 M9 16v-5 M14 16V5 M19 16V9'],
  ['/knowledge.html','Динамика знаний','M3 18l6-7 4 4 8-10 M15 5h6v6'],
  ['/adaptive.html','Работа над ошибками','M3 10a9 9 0 1 1 1 7 M3 4v6h6 M8.5 12l2.5 2.5 5-5'],
  ['/desk.html','Оплаты','M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M2 10h20 M6 15h4'],
  ['/smart.html','Письменные ответы','M4 20l1-5L17 3a2.8 2.8 0 0 1 4 4L9 19z M14.5 5.5l4 4 M13 21h8'],
  ['/trash','Корзина','M3 6h18 M8 6V3h8v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7']
 ];
 return h('nav',{'aria-label':'Разделы преподавателя'},links.map(([href,label,path])=>{
  const active=section===href;
  const onClick=href.endsWith('.html')||pulseStandalone?undefined:event=>{
   if(event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   event.preventDefault();go(href)
  };
  return h('a',{key:href,href,onClick,className:active?'on':'','aria-current':active?'page':undefined},
   h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.75,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:path})),label)
 }))
}
