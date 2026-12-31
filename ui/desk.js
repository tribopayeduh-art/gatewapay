import {animate} from 'motion/mini'
import {QueryClient} from '@tanstack/query-core'
import {createElement,PanelLeft,SlidersHorizontal,Activity,Eye,EyeOff,Globe,ArrowUpRight,Search,Inbox,LayoutDashboard,ArrowLeftRight,Wallet,ChartNoAxesColumn,Settings,Users,Layers,ShoppingCart,Receipt,Bell,Undo2} from 'lucide'
const doc=document,body=doc.body,admin=body.classList.contains('admin-ui')
const $=(selector,host=doc)=>host.querySelector(selector)
const host=$(admin?'#admin':'#page')
const key='sf3-ui-'+(admin?'admin':body.dataset.accountScope)
const defaults={pulse:true,trends:true,recent:true,activity:false,motion:true,compact:false,privacy:false,rail:false}
let state={...defaults}
try{state={...defaults,...JSON.parse(localStorage.getItem(key)||'{}')}}catch{}
body.classList.add("sf-ready")
const cache=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:60000,staleTime:18000}}})
window.sfRadar=(read,force)=>cache.fetchQuery({queryKey:['radar',key],queryFn:read,staleTime:force?0:18000})
addEventListener('pagehide',()=>cache.clear())
const reduced=()=>!state.motion||matchMedia('(prefers-reduced-motion:reduce)').matches
const glyph=g=>createElement(g,{width:19,height:19,'stroke-width':1.8,'aria-hidden':'true'})
const btn=(title,g,run)=>{
 const b=doc.createElement('button')
 b.type='button';b.title=title;b.setAttribute('aria-label',title);b.className='sf-control'
 b.append(glyph(g));b.onclick=run;return b
}
let lib
const options=()=>lib??=import('./options.jsx')
function toast(text){options().then(m=>m.message(text)).catch(()=>{const t=$('.toast');if(t){t.hidden=false;t.textContent=text;setTimeout(()=>t.hidden=true,3000)}})}
window.sfToast=toast
function apply(){
 for(const k of Object.keys(defaults))body.classList.toggle('sf-'+k,!!state[k])
 body.classList.toggle('sf-still',!state.motion)
 if(!admin){
  const mask=$('.sf-mask')
  if(mask){mask.replaceChildren(glyph(state.privacy?EyeOff:Eye));mask.setAttribute('aria-pressed',String(state.privacy));mask.title=state.privacy?'Mostrar valores da visão geral':'Ocultar valores da visão geral';mask.setAttribute('aria-label',mask.title)}
  body.classList.toggle('sf-home',host.dataset.screen==='overview')
 }
 const rail=$('.sf-collapse')
 if(rail){rail.setAttribute('aria-expanded',String(!state.rail));rail.title=state.rail?'Expandir menu':'Recolher menu';rail.setAttribute('aria-label',rail.title)}
}
function commit(next){
 state=next;apply()
 try{localStorage.setItem(key,JSON.stringify(state))}catch{toast('Preferências aplicadas apenas nesta aba.')}
 refreshChart()
}
function edit(){options().then(m=>m.edit({settings:state,admin,commit})).catch(()=>toast('Recarregue a página para personalizar.'))}
const icons=[LayoutDashboard,ArrowLeftRight,Receipt,ShoppingCart,Users,Wallet,ChartNoAxesColumn,Undo2,Layers,Bell,Settings]
function nav(){
 const links=doc.querySelectorAll(admin?'#admin-navigation button[data-section]':'aside .nav button[data-page]')
 links.forEach((b,i)=>{
 if(b.dataset.sfIcon)return
 b.dataset.sfIcon='1';b.title=b.textContent.trim();b.setAttribute('aria-label',b.title)
 if(!admin&&icons[i]){const g=glyph(icons[i]);g.classList.add('icon');$('svg',b)?.replaceWith(g)}
 })
 if(admin&&!body.classList.contains('admin-active'))return
 const top=$(admin?'.console-tools':'.topbar')
 if(!top||$('.sf-collapse',top))return
 const collapse=btn('Recolher menu',PanelLeft,()=>commit({...state,rail:!state.rail}))
 collapse.classList.add('sf-collapse');top.prepend(collapse)
 if(admin){const b=btn('Personalizar painel',SlidersHorizontal,edit);top.prepend(b)}
}
function tools(){
 if(admin||host.dataset.screen!=='overview'||$('.sf-actions',host))return
 const block=doc.createElement('div');block.className='sf-actions'
 const mask=btn('Ocultar valores da visão geral',Eye,()=>commit({...state,privacy:!state.privacy}))
 mask.classList.add('sf-mask')
 const activity=btn('Atividade recente',Activity,()=>{
 if(!state.activity)commit({...state,activity:true})
 const target=$('.sf-stream');target?.scrollIntoView({behavior:reduced()?'instant':'smooth',block:'center'});target?.focus({preventScroll:true})
 })
 const customize=btn('Personalizar painel',SlidersHorizontal,edit)
 block.append(mask,activity,customize)
 const title=$('#merchant-financial-title',host)
 if(title){const head=doc.createElement('div');head.className='sf-heading';title.before(head);head.append(title,block)}
}
function stream(){
 if(admin||host.dataset.screen!=='overview')return
 const list=$('.transactions.recent',host)
 if(!list)return
 const section=doc.createElement('section');section.className='sf-stream';section.tabIndex=-1
 const title=doc.createElement('h2');title.textContent='Atividade recente';section.append(title)
 const rows=[...charges.map(r=>({when:r[6],name:r[1],status:r[4],amount:r[3],open:()=>{const sale=livePix.sales.find(s=>s.id===r[5]);if(sale)openLiveSale(sale);else navigate('Transações')}})),
 ...withdrawals.map(w=>({when:w.created_at,name:'Saque Pix',status:withdrawalStatus(w.status),amount:w.amount_cents/100,open:()=>openWithdrawal(w)}))]
 .filter(r=>Number.isFinite(Date.parse(r.when))).sort((a,b)=>Date.parse(b.when)-Date.parse(a.when)).slice(0,8)
 for(const row of rows){
 const line=btn('Ver detalhes de '+row.name,ArrowUpRight,row.open)
 line.className='sf-event';const left=doc.createElement('span'),sub=doc.createElement('small'),amount=doc.createElement('strong')
 left.textContent=row.name;sub.textContent=saleDate(row.when)+' · '+row.status;left.append(sub);amount.textContent=money(row.amount)
 line.prepend(left,amount);section.append(line)
 }
 if(!rows.length){const p=doc.createElement('p');p.textContent=financials?'Nenhuma movimentação recente.':'Consultando movimentações…';section.append(p)}
 list.before(section)
}
let chart,lastChart,pendingChart
function refreshChart(){
 if(admin)return
 const node=$('.trends svg.trend')
 if(lastChart===node&&node?.hasAttribute('hidden')&&!state.privacy)return
 lastChart=node
 if(!node||state.privacy&&body.classList.contains('sf-home')||!state.trends&&body.classList.contains('sf-home')){chart?.draw(null);return}
 pendingChart?.disconnect()
 const visible=pendingChart=new IntersectionObserver(([entry])=>{
 if(!node.isConnected){visible.disconnect();return}
 if(!entry.isIntersecting)return
 visible.disconnect()
 import('./chart.js').then(m=>{chart=m;if(node.isConnected&&node===lastChart&&!node.hasAttribute('hidden')&&!(state.privacy&&body.classList.contains('sf-home')))m.draw(node,window.sfSeries)}).catch(()=>{})
 })
 visible.observe(node)
}
let current='',previous=[]
function sync(){
 const heading=$('h1',host),pageName=heading?.textContent||''
 nav();tools();apply()
 if(!admin&&!$('.sf-stream',host))stream()
 if(!admin&&host.dataset.screen==='sales'){
  for(const [k,name] of Object.entries({method:'Método',status:'Status',period:'Período'}))$('select[data-filter="'+k+'"]',host)?.setAttribute('aria-label',name)
 }
 if(!reduced()&&heading&&pageName!==current){
 animate(heading,{opacity:[.45,1],transform:['translateY(5px)','translateY(0)']},{duration:.22})
 }
 current=pageName
 if(!admin&&host.dataset.screen==='overview'&&financials){
 const stats=[...host.querySelectorAll('.merchant-summary-metrics .stat strong,.mobile-overview-balance .stat strong')]
 stats.forEach((e,i)=>{
 const raw=e.textContent,from=previous[i];previous[i]=raw
 if(reduced()||state.privacy||!raw.includes('R$')||!from?.includes('R$')||from===raw)return
 const val=s=>Number(s.replace(/[^0-9,-]/g,'').replace(',','.')),start=performance.now()
 const step=t=>{if(!e.isConnected)return;const f=Math.min(1,(t-start)/300);e.textContent=f===1?raw:money(val(from)+(val(raw)-val(from))*(1-(1-f)**3));if(f<1)requestAnimationFrame(step)}
 requestAnimationFrame(step)
 })
 }
 refreshChart()
}
let queued=false
function schedule(){if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;sync()})}}
new MutationObserver(schedule).observe(host,{childList:true})
if(!admin)new MutationObserver(m=>{if(m.some(r=>r.target.classList?.contains('trends')))refreshChart()}).observe(host,{subtree:true,childList:true})
new MutationObserver(()=>{chart?.draw(null);lastChart=null;refreshChart()}).observe(doc.documentElement,{attributes:true,attributeFilter:['class']})
sync()
let globeBox,updateMap,points=[]
function wireMap(){
 const card=$('.pl-globe')
 if(!card||$('.sf-globe-mode',card))return
 const spin=$('[data-spin]',card)
 const change=btn('Alternar visualização 3D',Globe,async()=>{
 if(globeBox){globeBox.remove();globeBox=null;updateMap=null;card.classList.remove('sf-3d');change.setAttribute('aria-pressed','false');return}
 change.disabled=true
 try{
 const {create}=await import('./map.js')
 globeBox=doc.createElement('div');globeBox.className='sf-world'
 spin.closest('.pl-head').after(globeBox)
 updateMap=create(globeBox);updateMap(points);card.classList.add('sf-3d');change.setAttribute('aria-pressed','true')
 }catch{globeBox?.remove();globeBox=null;toast('Este dispositivo suporta apenas o mapa padrão.')}
 finally{change.disabled=false}
 })
 change.classList.add('sf-globe-mode');spin.before(change)
}
addEventListener('sf-points',e=>{points=e.detail;wireMap();updateMap?.(points)})
new MutationObserver(wireMap).observe(host,{childList:true,subtree:true});wireMap()
