import {createTable,getCoreRowModel,getSortedRowModel} from '@tanstack/table-core'
import {Virtualizer,observeElementRect,observeElementOffset,elementScroll} from '@tanstack/virtual-core'
import {animate} from 'motion/mini'
import {use,init} from 'echarts/core'
import {BarChart} from 'echarts/charts'
import {TooltipComponent,GridComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
use([BarChart,TooltipComponent,GridComponent,CanvasRenderer])
const cash=n=>n==null?'—':formatMoney(n/100)
const br=t=>!t?'—':/^\d{4}-\d\d-\d\d /.test(t)?t.split(' ')[0].split('-').reverse().join('/')+' '+t.slice(11,19):new Date(t).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})
const labels={pending:'Pendente',paid:'Aprovado',expired:'Expirado',refunded:'Reembolsado',adjustment:'Ajuste',manual_deposit:'Crédito manual',awaiting_defense:'Aguardando defesa',legal_analysis:'Em análise',closed:'Encerrada',reversed:'Revertido',canceled:'Cancelado',failed:'Falhou',sent:'Enviado',buyer:'Faltam dados',lead:'Sem origem'}
const state=k=>labels[k]||k||'—'
const dlg=document.querySelector('#inspect'),content=dlg.querySelector('article')
let from='',until=''
const day=t=>!t||!Number.isFinite(+new Date(t))?'':/^\d{4}-\d\d-\d\d /.test(t)?t.slice(0,10):new Date(+new Date(t)-10800000).toISOString().slice(0,10)
let seq=0,dispose=()=>{},requestId=0,search='',sort=[],status='',last='',directory=[],loaded=0
function sheet(title){
 dlg.querySelector('h2').textContent=title
 content.innerHTML='<p role="status" class="shine">Consultando registros…</p>'
 if(!dlg.open)dlg.showModal()
 dlg.scrollTop=0
 return ++seq
}
function line(a,v){return '<div class="ix-line"><span>'+escaped(a)+'</span><strong>'+escaped(v??'—')+'</strong></div>'}
async function detail(kind,id,name){
 const ticket=sheet(({network:'Acessos',connections:'Integrações',defense:'Contestação MED'})[kind])
 try{
  const r=await api('insights?view='+kind+'&id='+encodeURIComponent(id))
  if(ticket!==seq)return
  let html='<h3>'+escaped(name)+'</h3>'
  if(kind==='defense')html+=line('Situação',r.status)+line('Motivo',r.reason)+line('Prazo de defesa',br(r.deadline))+line('Perda automática',br(r.automatic))+r.timeline.map(e=>line(br(e.at),e.label)).join('')+r.responses.map(e=>line('Resposta · '+br(e.at),e.files+' anexos')).join('')
  else if(kind==='network')html+='<p>IPs distintos nos últimos 90 dias. A região é aproximada e pode variar com a rede. Horários de Brasília.</p>'+r.items.map(e=>'<section>'+line('IP',e.ip)+line('Local',e.place||'Indisponível')+line('Sistema',e.device||'Indisponível')+line('Primeiro registro',br(e.first))+line(e.event,br(e.at))+'</section>').join('')+(!r.items.length?'<p>Nenhum IP registrado.</p>':'')
  else html+=r.items.map(e=>'<section>'+line(e.name,e.enabled?'Configurado':'Inativo')+(e.name==='UTMify'?line('Consulta',e.query?'Ativa':'Inativa'):'')+line('Último evento',state(e.status))+line('Retorno',state(e.result))+line('Horário',br(e.at))+'</section>').join('')
  content.innerHTML=html
 }catch{if(ticket===seq)content.textContent='Consulta indisponível. Verifique as permissões e tente novamente.'}
}
function inspect(r){
 if(r.kind==='securityDesk'){navigateAdmin('settings');return}
 if(r.kind==='networks')return detail('network',r.merchant,r.name)
 if(['plugins','deliveries'].includes(r.kind))return detail('connections',r.merchant,r.name)
 if(r.kind){sheet(r.ref);content.innerHTML=line('Lojista',r.name)+line('Horário',br(r.at))+line('Estado',state(r.state))+(r.note?line('Região estimada',r.note):'')+(r.amount?line('Valor',cash(r.amount)):'');return}
 if(r.responded!==undefined)return detail('defense',r.provider,r.name)
 sheet('Detalhes do lançamento')
 content.innerHTML='<h3>'+escaped(r.name)+'</h3>'+line('Referência',r.ref)+line('Estado',state(r.state))+line('Valor',cash(r.amount))+line('Criação',br(r.at))+(r.local?line('Confirmação',br(r.paid))+line('Tarifa',cash(r.fee))+(r.split||[]).map(s=>line('Split · '+(s.email||'Recebedor'),cash(s.amount))).join('')+line('Comissão da venda',cash(r.credit))+line('ID Fuego',r.local)+line('ID da adquirente',r.provider)+line('ID externo',r.external):line('Motivo',r.note))
}
const tips={securityDesk:'Perfis e proteção da conta administrativa. A autenticação em duas etapas pode ser alterada em Configurações.',networks:'IPs por lojista nos últimos 90 dias. Novo indica o primeiro registro nas últimas 24 horas. Região aproximada.',checkouts:'Primeiro acesso por cobrança e vendas no checkout de hoje, no horário de Brasília.',plugins:'Situação da configuração por loja. Abra a linha para conferir as últimas entregas.',deliveries:'Último retorno de UTMify e Xtracky e até 20 eventos recentes da Vega por loja.',notifications:'Recibos de push de venda por dispositivo. O aceite do serviço não confirma a leitura.',orders:'Consulte IDs, tarifas e repasses. A comissão aparece apenas nas vendas aprovadas.',reconcile:'Verificação local de IDs, tarifas e distribuição dos valores. Nenhum saldo é alterado.',med:'Últimos 30 dias · BRL. Consulte o prazo e o histórico. Sem débito automático na loja.',refunds:'Devoluções registradas com estado reembolsado ou revertido no histórico local.',adjustments:'Créditos manuais e ajustes de saldo por lojista.',splits:'Abra uma venda para conferir cada destinatário e o valor do repasse.'}
function view(k){
 return '<section class="ix-page"><div class="heading"><h1>'+escaped(allSections.find(x=>x.key===k).label)+'</h1><p>'+tips[k]+'</p></div><div class="card ix-shell"><div class="ix-tools"><input id="ix-filter" type="search" aria-label="Buscar registro" placeholder="Loja, pedido, ID ou destino"><select id="ix-status" aria-label="Estado"></select><button id="ix-reload">Atualizar</button><button id="ix-export" class="primary">Exportar CSV</button></div><details class="ix-dates"><summary>Filtrar por data</summary><div class="ix-tools"><label>De<input id="ix-from" type="date"></label><label>Até<input id="ix-until" type="date"></label><button id="ix-clear">Limpar filtros</button></div></details><p role="status" id="ix-info"  class="shine">Consultando dados…</p><div id="ix-chart"></div><div id="ix-table"></div></div></section>'
}
async function load(k,manual=false){
 const host=document.querySelector('.ix-page')
 if(!host||section!==k)return
 const ticket=++requestId
 const $=v=>host.querySelector('#ix-'+v)
 if(last!==k){last=k;search=status=from=until='';sort=[]}
 $('filter').value=search
 $('reload').onclick=()=>load(k,true)
 $('reload').disabled=true
 try{
  const data=await api('insights?view='+k+(manual?'&fresh=1':''))
  if(!host.isConnected||ticket!==requestId)return

  const info=$('info'),list=$('table'),plot=$('chart'),input=$('filter'),select=$('status')
  const oldTop=list.querySelector('.ix-scroll')?.scrollTop||0
  dispose()
  const states=[...new Set(data.items.map(r=>r.state))]
  select.innerHTML='<option value="">Todos os estados</option>'+states.map(s=>'<option value="'+escaped(s)+'">'+escaped(state(s))+'</option>').join('')
  select.value=status=states.includes(status)?status:''
  info.classList.remove('shine')
  let clean=()=>{},chart,watch
  const names={name:'Lojista',ref:'Referência',state:'Estado',at:'Data • Brasília',amount:'Valor'}
  const net=k==='networks',currency=!['securityDesk','networks','plugins','deliveries','notifications'].includes(k)
  if(net){names.ref='IP';names.amount='Região'}
  else if(!currency){names.amount=k==='deliveries'?'Evento':'Consulta';names.ref='Serviço'}
  if(k==='securityDesk')Object.assign(names,{name:'Perfil',ref:'Recurso',at:'Leitura',amount:'Escopo'})
  const lastCell=r=>k==='securityDesk'?r.note:net?r.extra:currency?cash(r.amount):k==='deliveries'?state(r.note):'Ver detalhes ›'
  const columns=Object.keys(names).map(accessorKey=>({accessorKey,...(accessorKey==='amount'&&!currency?{accessorFn:lastCell,id:'amount'}:{})}))
  function draw(top=0){
   clean()
   const q=normalizedSearch(search)
   const rows=data.items.filter(r=>(!from||day(r.at)>=from)&&(!until||day(r.at)&&day(r.at)<=until)&&(!status||r.state===status)&&(!q||normalizedSearch([r.name,r.ref,r.extra,r.note,r.device,r.local,r.external,r.provider,r.split?.map(x=>x.email).join(' ')].join(' ')).includes(q)))
   info.textContent=(data.partial?'Consulta parcial · ':'')+rows.length+(rows.length===1?' registro':' registros')+(k==='reconcile'?' · '+data.checked+' vendas examinadas':'')+' · '+br(Date.now())
   const table=createTable({data:rows,columns,state:{sorting:sort,columnPinning:{left:[],right:[]}},getCoreRowModel:getCoreRowModel(),getSortedRowModel:getSortedRowModel(),renderFallbackValue:null,onStateChange(){}})
   const items=table.getRowModel().rows.map(r=>r.original)
   $('export').disabled=!items.length
   $('export').onclick=()=>{
    const cell=v=>'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"'
    const csv=[Object.values(names).concat(['ID Fuego','ID adquirente','ID externo','Tarifa','Comissão','Split']),...items.map(r=>[r.name,r.ref,state(r.state),br(r.at),lastCell(r),r.local,r.provider,r.external,cash(r.fee),cash(r.credit),r.split?.map(x=>x.email+' '+cash(x.amount)).join(' | ')])].map(r=>r.map(cell).join(';')).join('\r\n')
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv'}));a.download=k+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
   }
   const counts=new Map()
   for(const r of rows){const s=state(r.state);counts.set(s,(counts.get(s)||0)+1)}
   plot.hidden=!rows.length
   if(rows.length){
    if(!chart){chart=init(plot);watch=new ResizeObserver(()=>chart.resize());watch.observe(plot)}
    const color=getComputedStyle(document.body).getPropertyValue('--pl-dim').trim()
    chart.setOption({animation:!matchMedia('(prefers-reduced-motion:reduce)').matches&&!document.body.classList.contains('sf-still'),animationDuration:260,grid:{top:20,bottom:40,left:45,right:15},tooltip:{trigger:'axis',renderMode:'richText'},xAxis:{type:'category',data:[...counts.keys()],axisLabel:{color,overflow:'truncate',width:Math.max(54,plot.clientWidth/counts.size-15)}},yAxis:{type:'value',minInterval:1,axisLabel:{color},splitLine:{lineStyle:{color:'#a2968c33'}}},series:[{name:'Registros',type:'bar',barMaxWidth:54,itemStyle:{color:'#f99348',borderRadius:[8,8,0,0]},data:[...counts.values()]}]})
   }
   list.innerHTML='<div class="ix-head">'+Object.entries(names).map(([id,label])=>'<button data-sort="'+id+'">'+label+(sort[0]?.id===id?(sort[0].desc?' ↓':' ↑'):'')+'</button>').join('')+'</div><div class="ix-scroll"><div></div></div>'
   list.querySelectorAll('[data-sort]').forEach(b=>b.onclick=()=>{sort=[{id:b.dataset.sort,desc:sort[0]?.id===b.dataset.sort&&!sort[0].desc}];draw()})
   if(!items.length){list.innerHTML='<p>Nenhum registro encontrado para esta consulta.</p>';return}
   const sc=list.lastChild,inner=sc.firstChild
   const render=v=>{
    inner.style.height=v.getTotalSize()+'px'
    inner.innerHTML=v.getVirtualItems().map(({index,start})=>{
     const r=items[index]
     return '<button class="ix-row" data-row="'+index+'" style="top:'+start+'px"><b>'+escaped(r.name)+'</b><span>'+escaped(r.ref)+'</span><span>'+escaped(state(r.state))+'</span><small>'+escaped(br(r.at))+'</small><strong>'+escaped(lastCell(r))+'</strong></button>'
    }).join('')
   }
   const v=new Virtualizer({count:items.length,getScrollElement:()=>sc,estimateSize:()=>76,overscan:6,observeElementRect,observeElementOffset,scrollToFn:elementScroll,onChange:render,initialOffset:top})
   clean=v._didMount();v._willUpdate();render(v)
   sc.onclick=e=>{const row=e.target.closest('[data-row]');if(row)inspect(items[row.dataset.row])}
  }
  dispose=()=>{clean();watch?.disconnect();chart?.dispose()}
  $('from').value=from;$('until').value=until
  $('from').onchange=e=>{from=e.target.value;$('until').min=from;draw()}
  $('until').onchange=e=>{until=e.target.value;$('from').max=until;draw()}
  $('clear').onclick=()=>{input.value=select.value=$('from').value=$('until').value=$('from').max=$('until').min=from=until=search=status='';draw()}
  input.oninput=()=>{search=input.value;draw()};select.onchange=()=>{status=select.value;draw()}
  draw(oldTop);markUpdated(k)
 }catch(e){if(host.isConnected&&ticket===requestId){$('info').classList.remove('shine');$('info').textContent='Falha na atualização. Os registros anteriores podem estar desatualizados. Tente novamente.';markUpdateError(k)}}
 finally{if(ticket===requestId)$('reload').disabled=false}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-network],[data-connections]')
 if(b){const id=b.dataset.network||b.dataset.connections;detail(b.dataset.network?'network':'connections',id,merchants.find(x=>x.id===id)?.name||'Loja')}
})
const previous=new Map()
function highlight(){
 const nodes=document.querySelectorAll('.admin-overview-metric strong,.gateway-metrics strong')
 nodes.forEach((el,i)=>{
  const key=section+'/'+i,old=previous.get(key)
  if(old&&old!==el.textContent&&!document.body.classList.contains('sf-still')&&!matchMedia('(prefers-reduced-motion:reduce)').matches)animate(el,{opacity:[.45,1]},{duration:.32})
  previous.set(key,el.textContent)
 })
}
async function indexSearch(){
 if(Date.now()-loaded<30000)return
 let cursor='',rows=[]
 do{const r=await api('accounts?all=1&cursor='+encodeURIComponent(cursor));rows.push(...r.accounts);cursor=r.cursor}while(cursor&&searchDialog.open)
 if(cursor||!searchDialog.open)return
 directory=rows;loaded=Date.now();renderSectionSearch(searchInput.value)
}
window.Insights={view,load,highlight,indexSearch,stores:()=>directory,release:()=>{dispose();dispose=()=>{}},inspect,filter:q=>{search=q;status=from=until='';last='orders'}}
