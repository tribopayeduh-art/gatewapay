;(()=>{
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search),admin=!!$('gallery')&&q.get('role')==='admin'
let reportDay='',demo=admin&&q.has('demo'),events=null,hide=false,paused=false,seq=0,goal=1000
const money=v=>hide?'••••':(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const clock=t=>new Date(t-10800000).getUTCHours()
const globe=planet(document.querySelector('canvas'),pick)
$('home').href=$('back').href=admin?'/admin':'/painel'
$('scope').textContent=admin?'Administração':'Checkout Pix'
function pick(p){
 $('place').textContent=p.label+' · '+p.views+(p.views===1?' acesso · ':' acessos · ')+p.sales+(p.sales===1?' venda':' vendas')+' · '+money(p.sum)
 if(p.lat!=null)globe.focus(p)
}
function sample(){
 const cities=[['São Paulo · SP',-23.5,-46.6],['Teresina · PI',-5.1,-42.8],['Fortaleza · CE',-3.7,-38.5],['Rio de Janeiro · RJ',-22.9,-43.2],['Manaus · AM',-3.1,-60],['Lisboa · PT',38.7,-9.1],['Curitiba · PR',-25.4,-49.3]]
 const list=[]
 for(let i=0;i<($('day').value==='1'?86:124);i++){
 const [label,lat,lon]=cities[(i*i+i%5)%7],t=Date.UTC(2026,1,1,3+Math.floor(Math.sqrt((i*37%127)/127)*24))
 list.push({city:label.split(' · ')[0],country:label.endsWith('PT')?'PT':'BR',uf:label.endsWith('PT')?'':label.slice(-2),label,lat,lon,t,cents:0})
 if(i%3)list.push({city:label.split(' · ')[0],country:label.endsWith('PT')?'PT':'BR',uf:label.endsWith('PT')?'':label.slice(-2),label,lat,lon,t,cents:900+(i*733)%15400})
 }
 return list
}
let names={},expanded=false,limit=12,lastUF=''
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n}
const bins=()=>Array(24).fill(0)
const peakAt=arr=>{const n=Math.max(...arr);return n?String(arr.indexOf(n)).padStart(2,'0')+'h · '+n:'—'}
function cityID(e){
 return e.city?[e.country||'BR',e.uf||'',e.city.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase()].join('|'):'?'
}
function syncCities(selected){
 const cities=new Map(),control=$('city')
 for(const e of events||[]){
  if(selected&&selected!==(e.uf||'?'))continue
  cities.set(cityID(e),e.city?e.city+' · '+(e.uf||e.country||'Sem UF'):'Sem cidade')
 }
 const options=[...cities].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'))
 const signature=JSON.stringify(options)
 if(events&&control.dataset.signature!==signature){
  const previous=control.value
  control.replaceChildren(new Option('Todas as cidades',''))
  for(const [key,label] of options)control.add(new Option(label,key))
  control.value=cities.has(previous)?previous:''
  control.dataset.signature=signature
 }
 return control.value
}
function stateReport(){
 const sel=$('uf'),selected=sel.value
 const city=syncCities(selected)
 const rows=new Map()
 function add(id){rows.set(id,{id,name:names[id]||'Sem UF',views:0,sales:0,sum:0,v:bins(),s:bins()})}
 for(const id in names)add(id)
 if(sel.options.length!==Object.keys(names).length+2&&Object.keys(names).length){
  sel.replaceChildren(new Option('Todos os estados',''))
  for(const id in names)sel.add(new Option(names[id]+' · '+id,id))
  sel.add(new Option('Sem UF','?'));sel.value=selected
 }
 const filtered=[],v=bins(),s=bins()
 for(const e of events||[]){
  const id=e.uf||'?',h=clock(e.t)
  if(!rows.has(id))add(id)
  const r=rows.get(id)
  if(e.cents){r.sum+=e.cents;r.sales++;r.s[h]++}else{r.views++;r.v[h]++}
  if(selected&&selected!==id)continue
  if(city&&cityID(e)!==city)continue
  filtered.push(e);if(e.cents)s[h]++;else v[h]++
 }
 const located=filtered.filter(e=>e.city)
 const distinct=new Set(located.map(cityID)).size
 $('city-summary').textContent=events?distinct+(distinct===1?' cidade identificada':' cidades identificadas')+' · '+(filtered.length-located.length)+' sem cidade':'Consultando origens…'
 const sort=$('ranking').value
 const list=[...rows.values()].sort((a,b)=>b[sort]-a[sort]||a.name.localeCompare(b.name,'pt-BR'))
 const active=list.filter(r=>r.views||r.sales)
 const top=active.filter(r=>r.id!=='?'&&r.sales).sort((a,b)=>b.sales-a.sales||b.sum-a.sum)[0]
 const cards=$('highlights');cards.replaceChildren()
 for(const [label,val,detail] of [
 ['Líder em vendas',top?.name||'—',top?top.sales+(top.sales===1?' venda':' vendas')+' no período':'Sem vendas com UF'],
 ['Pico de vendas',peakAt(s),'Hora · vendas confirmadas'],
 ['Pico de acessos',peakAt(v),'Hora · acessos'],
 ['Cidades',events?distinct:'—',filtered.length?Math.round(100*located.length/filtered.length)+'% dos eventos com cidade':'Sem eventos'],
 ['UF identificada',filtered.length?Math.round(100*filtered.filter(e=>e.uf).length/filtered.length)+'%':'—','Dos eventos selecionados']
 ]){
  const box=node('section','');box.append(node('small',label),node('b',val),node('small',detail));cards.append(box)
 }
 const table=$('states');table.replaceChildren()
 if(!events||!active.length&&!expanded)table.textContent=events?'Nenhuma movimentação neste período.':'Aguardando dados…'
 if(events)for(const r of expanded?list:active){
  const b=node('button','');b.className='state-row';b.setAttribute('aria-pressed',selected===r.id)
  const first=node('span',r.name),bar=node('i','')
  bar.style.width=(list[0][sort]&&!hide?r[sort]*100/list[0][sort]:0)+'%';first.append(bar);b.append(first)
  for(const [label,value] of [['Acessos',r.views],['Vendas',r.sales],['Faturamento',money(r.sum)],['Pico de vendas',peakAt(r.s)],['Pico de acessos',peakAt(r.v)]]){
   const cell=node('span','');cell.append(node('small',label),node('b',value));b.append(cell)
  }
  b.onclick=()=>{sel.value=selected===r.id?'':r.id;sel.onchange();sel.scrollIntoView({block:'center'})}
  table.append(b)
 }
 $('expandUF').hidden=!events||list.length===active.length
 $('expandUF').textContent=expanded?'Somente com atividade':'Mostrar todas as UFs'
 const feed=$('activity'),type=$('eventType').value
 const recent=filtered.filter(e=>!type||!!e.cents===(type==='sale')).sort((a,b)=>b.t-a.t)
 feed.replaceChildren()
 for(const e of recent.slice(0,limit)){
  const b=node('button',''),stamp=new Date(e.t-10800000).toISOString().slice(11,19)
  b.append(node('small',stamp),node('span',e.cents?'Venda':'Acesso'),node('b',e.uf?e.label:'Sem UF · '+e.label),node('b',e.cents?money(e.cents):'—'))
  b.className=e.cents?'sold':'visit'
  b.onclick=()=>{pick({...e,sales:e.cents?1:0,views:e.cents?0:1,sum:e.cents});document.querySelector('.world').scrollIntoView({block:'center'})}
  feed.append(b)
 }
 if(!recent.length)feed.textContent=events?'Nenhum evento neste filtro.':'Aguardando dados…'
 $('moreEvents').hidden=recent.length<=limit
 return {filtered,v,s,list}
}
$('expandUF').onclick=()=>{expanded=!expanded;render()}
$('moreEvents').onclick=()=>{limit+=20;render()}
$('chartBy').onchange=$('ranking').onchange=render
$('eventType').onchange=$('city').onchange=()=>{limit=12;render()}
$('uf').onchange=()=>{$('city').value='';limit=12;render()}

function render(){
 const {filtered,v:hourViews,s:hourSales,list:states}=stateReport()
 const group=new Map(),hours=Array(24).fill(0)
 let views=0,sales=0,sum=0
 for(const e of filtered){
 const key=e.city?cityID(e):e.label+'|'+e.lat+'|'+e.lon
 if(!group.has(key))group.set(key,{...e,views:0,sales:0,sum:0})
 const p=group.get(key)
 if((e.level||0)>(p.level||0))Object.assign(p,{level:e.level,label:e.label,lat:e.lat,lon:e.lon})
 if(e.cents){hours[clock(e.t)]+=e.cents;sales++;sum+=e.cents;p.sales++;p.sum+=e.cents}else{views++;p.views++}
 }
 $('money').textContent=events?money(sum):'—'
 $('views').textContent=events?views:'—';$('sales').textContent=events?sales:'—'
 $('ticket').textContent=sales?money(Math.round(sum/sales)):'—'
 const series={sum:hours,sales:hourSales,views:hourViews}[$('chartBy').value],peak=Math.max(...series)
 $('trend').textContent=peak?'Pico às '+series.indexOf(peak)+'h':''
 $('hour').textContent='Selecione uma hora para ver o total.'
 series.forEach((v,i)=>{
 let b=$('bars').children[i]
 if(!b){b=document.createElement('button');b.append(document.createElement('i'));$('bars').append(b)}
 b.firstChild.style.height=(v?v/peak*100:2)+'%';b.firstChild.style.opacity=v?1:.23
 b.title=i+'h · '+hourViews[i]+' acessos · '+hourSales[i]+' vendas · '+(events?money(hours[i]):'—');b.setAttribute('aria-label',b.title);b.onclick=b.onfocus=()=>$('hour').textContent=b.title
 })
 const mode=$('kind').value
 const list=[...group.values()].filter(p=>mode==='all'||(mode==='sales'?p.sales:p.views)).sort((a,b)=>mode==='visits'?b.views-a.views:b.sum-a.sum||b.views-a.views)
 globe.set(mode==='visits'?list.map(p=>({...p,sales:0})):list)
 const selection=$('uf').value+'|'+$('city').value
 if(events&&lastUF!==selection){lastUF=selection;const point=list.find(p=>p.lat!=null);if(point)globe.focus(point)}
 $('place').textContent=list.some(p=>p.lat!=null)?'Arraste o globo ou selecione uma região':'Sem pontos geográficos no período'
 $('rows').replaceChildren()
 if(!list.length)$('rows').textContent=events?'Nenhum evento neste filtro.':'Sem dados disponíveis.'
 const largest=list.reduce((max,p)=>Math.max(max,mode==='visits'?p.views:p.sum),0)
 for(const p of list){
 const btn=document.createElement('button'),span=document.createElement('span'),small=document.createElement('small'),b=document.createElement('b')
 span.textContent=p.label;small.textContent=p.views+(p.views===1?' acesso · ':' acessos · ')+p.sales+(p.sales===1?' venda':' vendas');span.append(small)
 if(largest&&(mode==='visits'||!hide)){
  const bar=node('i','')
  bar.style.width=(mode==='visits'?p.views:p.sum)*100/largest+'%'
  span.append(bar)
 }
 b.textContent=money(p.sum);btn.append(span,b);btn.onclick=()=>pick(p);$('rows').append(btn)
 }
 $('csv').disabled=!events?.length||hide
 $('csv').onclick=()=>{
 const csv=['Região;Acessos;Vendas;Valor BRL',...list.map(p=>[p.label.replace(/^[^\p{L}]+/u,''),p.views,p.sales,(p.sum/100).toFixed(2).replace('.',',')].join(';'))]
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv.join('\n')],{type:'text/csv;charset=utf-8'}));a.download='radar-'+(demo?'demo-':'')+$('day').value+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
 }
 $('archive').disabled=!list.length||hide
 $('archive').onclick=async()=>{
 const btn=$('archive'),version=seq
 if(!list.length||hide)return
 btn.disabled=true;btn.textContent='Preparando…'
 try{
 if(!window.SFZip)await new Promise((resolve,reject)=>{
 const script=document.createElement('script');script.onload=resolve;script.onerror=reject;script.src='/sfzip.js';document.head.append(script)
 })
 if(version!==seq||hide)return
 const zip=new window.SFZip()
 const regions=['Região;Acessos;Vendas;Valor em centavos',...list.map(p=>[p.label.replace(/^[^\p{L}]+/u,''),p.views,p.sales,p.sum].join(';'))]
 const slots=['Hora de Brasília;Vendas em centavos',...hours.map((v,h)=>h+';'+v)]
 const ufRows=['Estado;Acessos;Vendas;Centavos;Pico de vendas;Pico de acessos',...states.map(r=>[r.name,r.views,r.sales,r.sum,peakAt(r.s),peakAt(r.v)].join(';'))]
 zip.file('estados.csv','\ufeff'+ufRows.join('\r\n'))
 zip.file('regioes-filtradas.csv','\ufeff'+regions.join('\r\n'))
 zip.file('horas-selecao.csv','\ufeff'+slots.join('\r\n'))
 zip.file('leia-me.txt',(demo?'DEMONSTRAÇÃO · Dados fictícios':'Fuego Pay · '+reportDay)+'\n'+$('status').textContent+'\nRegiões conforme filtro selecionado. Horas da seleção atual. Ranking com todas as UFs. Localização aproximada do checkout. Valores em centavos.')
 const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'})
 if(version!==seq||hide)return
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Fuego-'+(demo?'demo':reportDay)+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
 }catch{$('status').textContent='Falha ao montar ZIP. Tente exportar em CSV.'}
 finally{btn.textContent='Baixar ZIP';btn.disabled=!events?.length||hide}
 }
 $('goal').oninput=()=>{
 const limit=Number($('goal').value),percent=limit>0?sum/limit:0
 document.querySelector('progress').value=Math.min(percent,100)
 $('progress').textContent=!events||hide?'—':limit>0?percent.toFixed(1).replace('.',',')+'% da meta':'Informe uma meta positiva.'
 }
 $('goal').oninput()
}
async function load(reset=false){
 const id=++seq
 if(reset){events=null;lastUF='';render()}
 if(admin){$('gallery').hidden=!demo
 $('live').setAttribute('aria-pressed',!demo);$('demo').setAttribute('aria-pressed',demo)}
 if(demo){if(!Object.keys(names).length)names={SP:'São Paulo',PI:'Piauí',CE:'Ceará',RJ:'Rio de Janeiro',AM:'Amazonas',PR:'Paraná'};events=sample();$('status').textContent='Demonstração · Dados fictícios';render();return}
 $('status').textContent='Consultando checkout…'
 try{
 const r=await fetch('/api/radar?role='+(admin?'admin':'merchant')+'&day='+$('day').value,{cache:'no-store',signal:AbortSignal.timeout(12000)})
 if(id!==seq)return
 if(r.status===401){events=null;render();$('status').textContent='Entre pelo painel para ver seus dados.';return}
 if(!r.ok)throw Error()
 const data=await r.json();if(id!==seq)return
 reportDay=data.date;names=data.states||{};events=data.events;render()
 $('status').textContent=(data.partial?'Dados parciais · ':paused?'Pausado · ':'Atualizado às ')+new Date().toLocaleTimeString('pt-BR')
 }catch{if(id===seq)$('status').textContent='Falha na consulta. '+(events?'Última leitura mantida. ':'')+'Tente atualizar.'}
}
$('rotate').textContent=globe.auto?'Pausar giro':'Girar'
$('rotate').onclick=()=>$('rotate').textContent=globe.toggle()?'Pausar giro':'Girar'
$('day').onchange=()=>load(true);$('kind').onchange=render
if(admin)$('live').onclick=()=>{demo=false;load(true)}
if(admin)$('demo').onclick=()=>{demo=true;load(true)}
$('refresh').onclick=()=>load()
$('pause').onclick=()=>{paused=!paused;$('pause').textContent=paused?'Retomar atualização':'Pausar atualização';if(!paused)load()}
$('hide').onclick=()=>{hide=!hide;$('hide').textContent=hide?'Mostrar valores':'Ocultar valores';render();calc()}
$('full').onclick=()=>{const big=document.body.classList.toggle('big');$('full').textContent=big?'Restaurar':'Ampliar painel';(big?document.querySelector('.toolbar .tools'):document.querySelector('.extras section:last-child')).append($('full'));scrollTo(0,0)}
function calc(){const a=Math.round(100*Number($('total').value)),r=Number($('rate').value),b=Math.round(a*r/100);$('result').textContent=a>=0&&r>=0&&r<=100?'Repasse '+money(b)+' · Loja '+money(a-b):'Revise os valores.'}
$('total').oninput=$('rate').oninput=calc;calc()
setInterval(()=>{if(!document.hidden&&!paused&&!demo)load()},20000)
document.addEventListener('visibilitychange',()=>{if(document.hidden){events=null;seq++;render()}else load()})
document.querySelectorAll('[data-scene]').forEach((btn,i)=>btn.onclick=()=>{
 $('kind').value=['all','visits','sales','all'][i]
 render()
 document.querySelectorAll('[data-scene]').forEach(el=>el.classList.toggle('chosen',el===btn))
 const target=document.querySelector(['.metrics','.world','.places','.extras'][i])
 target.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
 if(i===1)globe.focus({lat:-12,lon:-53})
})
load(true)
})()
