const page=document.documentElement
const theme=document.querySelector('#theme')
function paint(light){
 page.dataset.theme=light?'light':'dark'
 theme.textContent=light?'☾':'☼'
 document.querySelector('meta[name=theme-color]').content=light?'#fefbf9':'#0b0b0b'
}
try{paint(localStorage.getItem('sf-night')==='0')}catch{paint(false)}
theme.onclick=()=>{paint(page.dataset.theme==='dark');try{localStorage.setItem('sf-night',page.dataset.theme==='dark'?'1':'0')}catch{}}
const toggle=document.querySelector('#toggle'),links=document.querySelector('#sections')
function menu(open){links.classList.toggle('show',open);toggle.setAttribute('aria-expanded',String(open))}
toggle.onclick=()=>menu(!links.classList.contains('show'))
const $=id=>document.getElementById(id)
const all=s=>Array.from(document.querySelectorAll(s))
function closeMenus(skip){
 for(const item of all('#sections details'))if(item!==skip)item.open=false
}
document.addEventListener('click',e=>{
 const detail=e.target.closest('#sections details')
 closeMenus(detail)
 if(!toggle.contains(e.target)&&(!detail||e.target.closest('a'))){menu(false);closeMenus()}
})
document.addEventListener('keydown',e=>{if(e.key==='Escape'){menu(false);closeMenus()}})
const br=v=>v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const write=(id,text)=>$(id).textContent=text
function calculate(){
 const str=$('fc-in').value.trim().replace(/\.(?=\d{3}(?:\D|$))/g,'').replace(',','.')
 const v=/^\d{1,9}(\.\d{1,2})?$/.test(str)?Math.round(Number(str)*100):0
 const fee=Math.round(v*.17)
 write('fc-gross',br(v/100));write('fc-fee','− '+br(fee/100));write('fc-net',br((v-fee)/100))
 write('fc-note',v?'Tarifa padrão de 17%. Sem split nem saque.':'Digite um valor positivo com até duas casas decimais.')
}
$('fc-in').oninput=calculate
all('#feecalc button').forEach(b=>b.onclick=()=>{$('fc-in').value=b.textContent.replace(/[^0-9]/g,'')+',00';calculate()})
calculate()
function month(){
 const v=Number($('vol').value)*1000,t=Number($('tkt').value)
 write('volv',br(v));write('tktv',br(t));write('o1',Math.round(v/t).toLocaleString('pt-BR'));write('o2',br(v*.17));write('o3',br(v*.83))
}
$('vol').oninput=$('tkt').oninput=month;month()
all('[data-rail]').forEach(b=>b.onclick=()=>{
 const rail=$(b.dataset.rail)
 rail.scrollBy({left:(rail.firstElementChild.offsetWidth+17)*Number(b.dataset.dir),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
})
$('rw').onscroll=()=>{$('rwp').style.width=100*($('rw').scrollLeft+$('rw').clientWidth)/$('rw').scrollWidth+'%'}
$('ba-range').oninput=e=>$('ba').style.setProperty('--x',e.target.value+'%')
$('ba').style.setProperty('--x','50%')
all('.rw-eye').forEach(b=>b.onclick=()=>{
 const view=$('award').querySelector('div')
 view.replaceChildren(b.closest('article').querySelector('.award').cloneNode(true))
 view.append('Conceito ilustrativo. Programa indisponível para resgate.')
 $('award').showModal()
})
$('award').querySelector('button').onclick=()=>$('award').close()
const answers=['Exemplo de ontem: 10 pagamentos de R$ 100,00 somam R$ 1.000,00 em vendas aprovadas.','Compare aprovados e pendentes no mesmo período. Com 8 aprovados e 2 pendentes, a aprovação é de 80%.','No painel, abra Cobranças, informe R$ 297,00 e compartilhe o link. Esta demonstração não gera cobrança.']
all('#sugg button').forEach((b,i)=>b.onclick=()=>write('msgs',answers[i]))
write('msgs','Escolha uma pergunta para ver uma resposta de exemplo.')
const url='https://fuegopay.space/api/v1/pix/charges'
const body=JSON.stringify({reference:'pedido-exemplo-01',amount_cents:10000,description:'Pedido de exemplo'})
const samples={
 curl:`curl -X POST "${url}" -H "Authorization: Bearer $FUEGO_TOKEN" -H "Content-Type: application/json" -d '${body}'`,
 js:`const resposta = await fetch("${url}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer " + process.env.FUEGO_TOKEN,
    "Content-Type": "application/json"
  },
  body: JSON.stringify(${body})
})
console.log(await resposta.json())`,
 py:`import os, requests
resposta = requests.post("${url}",
    headers={"Authorization": "Bearer " + os.environ["FUEGO_TOKEN"]},
    json=${body}, timeout=20)
print(resposta.json())`
}
write('code',samples.curl)
all('[data-l]').forEach(b=>b.onclick=()=>{
 all('[data-l]').forEach(v=>v.classList.toggle('on',v===b));write('code',samples[b.dataset.l])
})
$('copy').onclick=async()=>{
 try{await navigator.clipboard.writeText($('code').textContent);write('copy','Copiado!')}catch{write('copy','Selecione o texto')}
 setTimeout(()=>write('copy','Copiar'),2200)
}
function fitDemo(){
 for(const prefix of ['pl','vd']){
 const box=$(prefix+'-scale'),app=$(prefix+'-app')
 const ratio=prefix==='vd'&&innerWidth<=740?1:Math.min(1,box.clientWidth/(prefix==='pl'?375:1200))
 app.style.transform='scale('+ratio+')'
 if(prefix==='vd')box.style.height=Math.ceil(app.offsetHeight*ratio)+'px'
 }
}
addEventListener('resize',fitDemo);addEventListener('load',fitDemo);fitDemo()
const pay=$('pl-btn')
pay.setAttribute('role','button');pay.tabIndex=0
pay.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();pay.click()}}
pay.onclick=()=>{$('pl-app').classList.add('done');setTimeout(()=>$('pl-app').classList.remove('done'),3200)}
let series=0
function chart(){
 const points=Array.from({length:30},(_,n)=>[n*34,185-3*n+Math.sin(n*1.8+series)*31+Math.cos(n+series)*26])
 $('vd-chart').innerHTML='<polyline points="'+points.map(p=>p.join(',')).join(' ')+'" fill="none" stroke="var(--acc)" stroke-width="4"/>'
}
all('[data-m]').forEach((b,i)=>b.onclick=()=>{all('[data-m]').forEach(v=>v.classList.toggle('on',b===v));series=i;chart()})
$('vd-refresh').onclick=()=>{series++;chart();write('vd-upd','Exemplo atualizado às '+new Date().toLocaleTimeString('pt-BR'))}
chart()
const recap=document.createElement('p')
recap.className='fnote'
$('lead').querySelector('button').before(recap)
$('lead').onchange=()=>{
 recap.textContent=[...all('#lead select').filter(x=>x.selectedIndex>0).map(x=>x.selectedOptions[0].text),...all('#lead input:checked').map(x=>x.value)].join(' · ')
}
$('lead').onsubmit=e=>{e.preventDefault();location.assign('/acesso?modo=cadastro')}
function plotFlow(){
 const svg=$('flowSvg'),rect=svg.getBoundingClientRect()
 const center=node=>{const r=node.getBoundingClientRect();return [r.left+r.width/2-rect.left,r.top+r.height/2-rect.top]}
 const start=center(document.querySelector('.fn.n-vx'))
 svg.innerHTML=all('#flow .fn:not(.n-vx)').map(n=>'<path d="M'+start.join(' ')+' L'+center(n).join(' ')+'" stroke="var(--acc)" stroke-dasharray="4 8" opacity=".6" fill="none"/>').join('')
}
addEventListener('load',plotFlow);addEventListener('resize',plotFlow);plotFlow()
let phase=0
const steps=all('#flowSteps li')
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)setInterval(()=>{
 if(document.hidden||$('flow').getBoundingClientRect().bottom<0||$('flow').getBoundingClientRect().top>innerHeight)return
 steps.forEach((node,i)=>node.classList.toggle('lit',i<=phase))
 write('fstat',phase===5?'PAID':'PENDING')
 phase=(phase+1)%6
},1400)
