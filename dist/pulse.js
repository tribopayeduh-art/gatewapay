/*!
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
;(()=>{const shapes={"Globe":[["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"}],["path",{"d":"M2 12h20"}]],"ArrowUpRight":[["path",{"d":"M7 7h10v10"}],["path",{"d":"M7 17 17 7"}]],"Pause":[["rect",{"x":"14","y":"3","width":"5","height":"18","rx":"1"}],["rect",{"x":"5","y":"3","width":"5","height":"18","rx":"1"}]],"Play":[["path",{"d":"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"}]],"Eye":[["path",{"d":"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"}],["circle",{"cx":"12","cy":"12","r":"3"}]],"EyeOff":[["path",{"d":"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"}],["path",{"d":"M14.084 14.158a3 3 0 0 1-4.242-4.242"}],["path",{"d":"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"}],["path",{"d":"m2 2 20 20"}]],"RefreshCw":[["path",{"d":"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"}],["path",{"d":"M21 3v5h-5"}],["path",{"d":"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"}],["path",{"d":"M8 16H3v5"}]],"Clock":[["circle",{"cx":"12","cy":"12","r":"10"}],["path",{"d":"M12 6v6l4 2"}]],"ChartNoAxesColumn":[["path",{"d":"M5 21v-6"}],["path",{"d":"M12 21V3"}],["path",{"d":"M19 21V9"}]],"Search":[["path",{"d":"m21 21-4.34-4.34"}],["circle",{"cx":"11","cy":"11","r":"8"}]],"X":[["path",{"d":"M18 6 6 18"}],["path",{"d":"m6 6 12 12"}]]}
const icon=n=>'<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">'+shapes[n].map(([k,o])=>'<'+k+' '+Object.entries(o).map(([a,b])=>a+'="'+b+'"').join(' ')+'/>').join('')+'</svg>'
const admin=document.body.classList.contains('admin-ui'),url='/radar'+(admin?'?role=admin':''),scope=document.body.dataset.accountScope
const root=document.createElement('section'),$=s=>root.querySelector(s)
root.className='pulse'
root.innerHTML='<div class="pl-card"><div class="pl-head"><h2>Vendas no checkout</h2><div><button type="button" data-mask></button><button type="button" data-refresh aria-label="Atualizar checkout">'+icon('RefreshCw')+'</button></div></div><div class="pl-total">—</div><small class="pl-state" role="status">Consultando o dia de hoje…</small><div class="pl-bars"></div><div class="pl-axis"><span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>23h</span></div><small class="pl-hint">Toque em uma hora para consultar as vendas.</small><div class="pl-stats"><div>Vendas<strong>—</strong></div><div>Ticket médio<strong>—</strong></div><div>Pico<strong>—</strong></div></div></div><div class="pl-card pl-globe"><div class="pl-head"><h2>Origem das vendas</h2><button type="button" data-spin></button></div><canvas aria-label="Globo com localizações aproximadas dos acessos ao checkout"></canvas><small class="pl-city"></small><div class="pl-head"><small><i>●</i> Acesso　<em>●</em> Venda</small><a href="'+url+'">Abrir Radar '+icon('ArrowUpRight')+'</a></div></div>'
let mask=false,report=null,active=-1,last=0,busy=false,started=false,spinning=false
const money=n=>mask?'••••••':(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const ball=planet($('canvas'),p=>{ball.focus(p);$('.pl-city').textContent=p.label+' · '+p.views+(p.views===1?' acesso · ':' acessos · ')+p.sales+(p.sales===1?' venda':' vendas')})
spinning=ball.auto
function label(el,n,title){el.innerHTML=icon(n);el.title=title;el.setAttribute('aria-label',title)}
function spin(){label($('[data-spin]'),spinning?'Pause':'Play',spinning?'Pausar giro':'Girar globo')}
spin()
$('[data-spin]').onclick=()=>{spinning=ball.toggle();spin()}
$('[data-mask]').onclick=()=>{mask=!mask;paint()}
$('[data-refresh]').onclick=()=>load(true)
for(let i=0;i<24;i++){
 const b=document.createElement('button')
 b.type='button';b.append(document.createElement('span'))
 b.onpointerenter=b.onclick=b.onfocus=()=>{active=i;hint()}
 $('.pl-bars').append(b)
}
function hint(){
 if(active<0)return
 $('.pl-hint').textContent=$('.pl-bars').children[active].title
 Array.from($('.pl-bars').children).forEach((b,i)=>b.classList.toggle('chosen',i===active))
}
const userKey='sf-ui-v4.'+(admin?'admin':scope)
function readPref(k,base){try{return JSON.parse(localStorage.getItem(userKey+k))??base}catch{return base}}
function persist(k,value){try{localStorage.setItem(userKey+k,JSON.stringify(value))}catch{window.sfToast?.('Alteração válida apenas nesta aba.')}}
const goal=document.createElement('details')
goal.className='sf-goal'
goal.innerHTML='<summary><i aria-hidden="true"></i><span>Meta do checkout</span><strong></strong></summary><form><label>Meta diária neste navegador (R$)<input type="number" required min="1" max="999999999" step="0.01" inputmode="decimal"></label><button class="primary">Salvar</button></form><small>Considera as vendas de hoje no checkout. Não altera os alertas de venda.</small>'
$('.pl-stats').after(goal)
const heat=document.createElement('details')
heat.className='sf-heat'
heat.innerHTML='<summary>Mapa de calor por hora</summary><small>Vendas no checkout · horário de Brasília</small><div></div>'
goal.after(heat)
for(let i=0;i<24;i++){
 const cell=document.createElement('span')
 heat.querySelector('div').append(cell)
}
let target=Number(readPref('.daily',100000))||100000
goal.querySelector('input').value=target/100
goal.querySelector('form').onsubmit=e=>{
 e.preventDefault()
 target=Math.round(goal.querySelector('input').valueAsNumber*100)
 persist('.daily',target);goal.open=false;paint()
}
function paint(){
 label($('[data-mask]'),mask?'EyeOff':'Eye',mask?'Mostrar valores do checkout':'Ocultar valores do checkout')
 const hours=Array(24).fill(0),counts=Array(24).fill(0),places=new Map()
 let total=0,count=0
 for(const e of report?.events||[]){
 const key=[e.lat,e.lon,e.label].join('|'),p=places.get(key)||{...e,views:0,sales:0}
 if(e.cents>0){let h=new Date(e.t-10800000).getUTCHours();total+=e.cents;count++;hours[h]+=e.cents;counts[h]++;p.sales++}
 else p.views++
 places.set(key,p)
 }
 const rate=Math.floor(total*100/target)
 goal.hidden=heat.hidden=mask
 const high=Math.max(1,...counts)
 Array.from(heat.querySelector('div').children).forEach((cell,h)=>{
  cell.style.setProperty('--density',Math.round(counts[h]/high*60)+'%')
  cell.textContent=h+'h · '+(report?counts[h]:'—')
 })
 goal.querySelector('strong').textContent=report?(report.partial?'Parcial · ':'')+rate+'% de '+money(target):'—'
 goal.style.setProperty('--arc',(report?Math.min(100,rate)*3.6:0)+'deg')
 const peak=Math.max(...hours)
 $('.pl-total').textContent=report?money(total):'—'
 root.querySelectorAll('.pl-stats strong').forEach((s,i)=>s.textContent=[report?count:'—',count?money(Math.round(total/count)):'—',peak?hours.indexOf(peak)+'h':'—'][i])
 const visible=[...places.values()].filter(p=>p.lat!=null).sort((a,b)=>b.sales-a.sales||b.views-a.views)
 ball.set(visible)
 window.dispatchEvent(new CustomEvent("sf-points",{detail:visible}))
 if(!started&&visible.length){ball.focus(visible[0]);started=true}
 $('.pl-city').textContent=visible.length?visible[0].label+' · '+visible[0].views+(visible[0].views===1?' acesso · ':' acessos · ')+visible[0].sales+(visible[0].sales===1?' venda':' vendas'):report?.events.length?(Array.from(places.values()).some(p=>p.views)?'Acesso registrado sem coordenadas':'Venda sem visita localizada'):'Sem pontos no mapa'
 Array.from($('.pl-bars').children).forEach((b,i)=>{
 b.title=i+'h · '+(report?counts[i]+' vendas · '+money(hours[i]):'Sem dados')
 b.setAttribute('aria-label',b.title)
 b.firstChild.style.height=(hours[i]?Math.max(4,hours[i]/peak*100):1)+'%'
 b.classList.toggle('empty',!hours[i])
 })
 hint()
}
async function load(force=false){
 if(busy||!root.isConnected||document.hidden||!force&&Date.now()-last<19500)return
 busy=true;last=Date.now()
 const ctrl=$('[data-refresh]');ctrl.disabled=true
 try{
 const read=async()=>{
 const r=await fetch('/api/radar?role='+(admin?'admin':'merchant'),{headers:admin?{}:{'X-Fuego-Account':scope},cache:'no-store',signal:AbortSignal.timeout(10000)})
 if(!r.ok)throw Error()
 return r.json()
 }
 const d=await (window.sfRadar?window.sfRadar(read,force):read())
 if(!root.isConnected||document.hidden)return
 report=d;paint()
 $('.pl-state').textContent=(d.partial?'Resumo parcial · ':'')+'Hoje · Brasília · '+new Date().toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'})
 }catch{if(report)report.partial=true;paint();$('.pl-state').textContent=report?'Dados anteriores · atualização indisponível':'Consulta indisponível. Toque em atualizar.'}
 finally{busy=false;ctrl.disabled=false}
}
paint()
const host=admin?document.querySelector('#admin'):document.querySelector('#page')
let lastTitle=''
function arrange(slot){
 const trends=slot.parentElement.querySelector(':scope > .trends')
 if(!trends||admin)return
 const first=readPref('.chartFirst',true)
 if(first)trends.after(slot)
 else trends.before(slot)
 const shift=document.createElement('button')
 shift.type='button';shift.className='sf-shift'
 const label=()=>{shift.textContent=slot.previousElementSibling===trends?'Mover checkout para cima':'Mover checkout para baixo'}
 label()
 shift.onclick=()=>{
  const lower=slot.previousElementSibling!==trends
  if(lower)trends.after(slot)
  else trends.before(slot)
  persist('.chartFirst',lower);label();shift.focus({preventScroll:true})
 }
 slot.append(shift)
}
function mount(){
 const heading=host.querySelector('main h1,.heading h1')
 if(heading&&heading.textContent!==lastTitle){
 lastTitle=heading.textContent
 heading.parentElement.classList.add('pl-arrive')
 }

 const slot=host.querySelector('[data-pulse-host]')
 if(slot&&!slot.contains(root)){slot.append(root);arrange(slot);load()}
}
if(host){new MutationObserver(mount).observe(host,{childList:true,subtree:true});mount()}
setInterval(()=>load(),20000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)load(true)})
if(!admin){
 const find=document.createElement('dialog')
 find.className='pl-find'
 find.innerHTML='<div class="pl-head"><h2>Ir para</h2><button type="button" aria-label="Fechar">'+icon('X')+'</button></div><input type="search" aria-label="Buscar seção" placeholder="Seção, pedido ou referência" autofocus><div class="pl-options"></div>'
 document.body.append(find)
 const input=find.querySelector('input'),options=find.querySelector('.pl-options')
 const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
 let pins=readPref('.pins',[]),history=readPref('.recent',[])
 if(!Array.isArray(pins))pins=[]
 if(!Array.isArray(history))history=[]
 document.addEventListener('click',e=>{
  const key=e.target.closest('[data-page]')?.dataset.page
  if(key){history=[key,...history.filter(k=>k!==key)].slice(0,4);persist('.recent',history)}
 },true)
 function results(){
 options.replaceChildren()
 const rank=k=>pins.includes(k)?0:history.includes(k)?1+history.indexOf(k):8
 const list=[...document.querySelectorAll('aside .nav [data-page]')].sort((x,y)=>rank(x.dataset.page)-rank(y.dataset.page))
 for(const item of [...list,document.querySelector('.sf-radar')]){
 if(!item||!norm(item.textContent).includes(norm(input.value)))continue
 const a=document.createElement('button');a.textContent=item.textContent.trim();a.onclick=()=>{find.close();item.click()};const key=item.dataset.page
 if(!key){options.append(a);continue}
 const row=document.createElement('div'),fav=document.createElement('button')
 row.className='sf-choice'
 if(rank(key)>0&&rank(key)<8)a.append(' · Recente')
 fav.type='button';fav.textContent=pins.includes(key)?'★':'☆'
 fav.setAttribute('aria-label','Favoritar '+key);fav.setAttribute('aria-pressed',String(pins.includes(key)))
 fav.onclick=()=>{pins=pins.includes(key)?pins.filter(k=>k!==key):[key,...pins];persist('.pins',pins);results();options.querySelectorAll('.sf-choice button:last-child')[Array.from(options.querySelectorAll('.sf-choice button:last-child')).findIndex(b=>b.getAttribute('aria-label')==='Favoritar '+key)]?.focus()}
 row.append(a,fav);options.append(row)
 }
 if(input.value.trim()&&typeof charges!=='undefined'){
  for(const row of charges.filter(r=>norm([r[1],r[7],r[5]].join(' ')).includes(norm(input.value.trim()))).slice(0,8)){
   const b=document.createElement('button');b.textContent=row[1]+' · '+row[4]
   b.onclick=()=>{find.close();const sale=livePix.sales.find(s=>s.id===row[5]);sale?openLiveSale(sale):navigate('Transações')}
   options.append(b)
  }
 }
 if(!options.children.length)options.textContent='Nenhuma seção encontrada.'
 }
 find.querySelector('button').onclick=()=>find.close()
 input.oninput=results;input.onkeydown=e=>{if(e.key==='Enter')options.querySelector('button')?.click()}
 function showFind(){if(document.querySelector('dialog[open]'))return;input.value='';results();find.showModal();input.focus()}
 document.addEventListener('keydown',e=>{if(document.querySelector('.sf-editor'))return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();showFind()}})
 document.addEventListener('click',e=>{if(e.target.closest('.topbar [data-action="search"]')){e.preventDefault();e.stopImmediatePropagation();showFind()}},true)
 const tools=document.querySelector('aside .sf-tools')
 if(tools){const b=document.createElement('button');b.type='button';b.title='Ir para uma seção (Ctrl K)';b.setAttribute('aria-label',b.title);b.innerHTML=icon('Search');b.onclick=showFind;tools.append(b)}
}
})()
