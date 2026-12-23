(()=>{
 const add=()=>{
  const nav=document.querySelector('nav a[href="/smart.html"]')?.parentElement;
  if(!nav||nav.querySelector('a[href="/desk.html"]'))return;
  const a=document.createElement('a');a.href='/desk.html';a.textContent='Оплаты';a.title='Оплаты учеников';nav.insertBefore(a,nav.querySelector('a[href="/smart.html"]'));
 };
 new MutationObserver(add).observe(document.getElementById("root"),{childList:true,subtree:true});add();
})();
