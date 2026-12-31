;(()=>{
 const root=document.documentElement
 let dark=!['/','/landing.html'].includes(location.pathname)
 try{if(localStorage.getItem('sf-night')!==null)dark=localStorage.getItem('sf-night')==='1'}catch{}
 function apply(){
 root.classList.toggle('night',dark)
 document.querySelectorAll('.sf-mode').forEach(b=>{
 b.title=dark?'Usar tema claro':'Usar tema escuro'
 b.setAttribute('aria-label',b.title)
 b.innerHTML='<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'+(dark?'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1"/>':'<path d="M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z"/>')+'</svg>'
 b.onclick=()=>{dark=!dark;apply();try{localStorage.setItem('sf-night',dark?'1':'0')}catch{}}
 })
 document.querySelector('meta[name=theme-color]')?.setAttribute('content',dark?'#141310':'#ffffff')
 }
 window.addEventListener('sf-initial-theme',e=>{dark=e.detail===true;apply()})
 apply()
 document.addEventListener('DOMContentLoaded',apply)
 addEventListener('storage',e=>{if(e.key==='sf-night'){dark=e.newValue==='1';apply()}})
})()
