;(()=>{
 const labels={awaiting_defense:'Aguardando defesa',legal_analysis:'Em análise',closed:'Encerrada',OPENED:'Aberta',AWAITING_RESPONSE:'Aguardando defesa',RESPONDED:'Defesa enviada',WON:'Defesa aceita',LOST:'Defesa rejeitada',CANCELED:'Cancelada',refunded:'Reembolsada',reversed:'Estornada'}
 const status=s=>Object.hasOwn(labels,s)?labels[s]:'Em atualização'
 const esc=value=>escapeHtml(String(value??''))
 const cents=value=>Number.isSafeInteger(value)?money(value/100):'—'
 function instant(value){
  if(typeof value!=='string')return NaN
  const iso=value.replace(' ','T')
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(iso)?iso:iso+'-03:00')
 }
 const human=t=>Number.isFinite(instant(t))?new Date(instant(t)).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}):'—'
 const errors={MED_PERMISSION:'Consulta de contestações sem permissão. Peça ao suporte para habilitar o acesso.',MED_LIMIT:'Limite temporário de consultas. Aguarde um minuto e tente novamente.',MED_NOT_FOUND:'Contestação indisponível para esta venda.',ACCOUNT_CHANGED:'A conta ativa mudou. Recarregue o painel.',NOT_SIGNED_IN:'Sessão encerrada. Entre novamente.'}
 const prefs={med:{period:'30d',filter:'all',search:'',sort:'priority'},refunds:{period:'30d',filter:'all',search:'',sort:'newest'}}
 const cache=new Map()
 async function get(params){
  const r=await fetch('/api/merchant/med?'+new URLSearchParams(params),{cache:'no-store',headers:{'X-Fuego-Account':accountScope},signal:AbortSignal.timeout(45000)})
  const data=await r.json()
  if(!r.ok)throw Error(data.error||'MED_UNAVAILABLE')
  return data
 }
 // Re-rendering the rest of the merchant panel must not trigger extra upstream calls.
 function getList(view,period,force=false){
  const key=accountScope+'|'+view+'|'+period,entry=cache.get(key),now=Date.now()
  if(entry&&(entry.pending||!force&&entry.until>now))return entry.task
  const next={pending:true,until:0}
  next.task=get({view,period}).then(d=>{
   if(!Array.isArray(d.items))throw Error('MED_UNAVAILABLE')
   next.pending=false;next.until=Date.now()+20000
   return {...d,received_at:new Date().toISOString()}
  }).catch(e=>{if(cache.get(key)===next)cache.delete(key);throw e})
  cache.set(key,next)
  return next.task
 }
 function fail(node,e,retry){
  node.innerHTML='<div class="case-empty" role="alert"><strong>Consulta indisponível</strong><p>'+esc(Object.hasOwn(errors,e.message)?errors[e.message]:'Não foi possível consultar os registros. Tente novamente.')+'</p><button type="button">Tentar novamente</button></div>'
  node.querySelector('button').onclick=retry
 }
 const pair=(label,value,copyable=false)=>'<div><dt>'+esc(label)+'</dt><dd><span>'+esc(value??'—')+'</span>'+(copyable&&value&&value!=='—'?'<button type="button" data-case-copy="'+esc(value)+'" aria-label="Copiar '+esc(label)+'">Copiar</button>':'')+'</dd></div>'
 const tag=(s)=>'<span class="med-tag '+(Object.hasOwn(labels,s)?s:'neutral')+'">'+esc(status(s))+'</span>'
 const section=(title,body)=>'<section class="case-detail-section"><h3>'+esc(title)+'</h3>'+body+'</section>'
 function wireDetail(el){
  el.onclick=e=>{
   const b=e.target.closest('button')?.dataset
   if(b?.caseCopy)copy(b.caseCopy,'Copiado')
   if(b?.caseSupport)navigate('Notificações e suporte')
  }
 }
 async function details(sale){
  show('Contestação Pix','<div class="med-detail" aria-live="polite"><p role="status">Consultando detalhes…</p></div>')
  const el=document.querySelector('.med-detail')
  try{
   const d=await get({sale})
   if(!el.isConnected||!dialog.open)return
   const open=['OPENED','AWAITING_RESPONSE'].includes(d.status)
   const deadline=instant(d.deadline),remaining=deadline-Date.now()
   const deadlineLabel=Number.isFinite(remaining)?(remaining<=0?'Prazo de defesa informado já passou':remaining<3600000?'Menos de 1 hora para o prazo':Math.ceil(remaining/3600000)+' h restantes para o prazo'):'Prazo não informado pela adquirente'
   const meaning={RESPONDED:'A defesa foi enviada. Aguarde o resultado da análise.',WON:'A defesa foi aceita e a contestação foi encerrada.',LOST:'A defesa foi rejeitada. A contestação foi encerrada.',CANCELED:'A contestação foi cancelada.'}
   const timeline=Array.isArray(d.timeline)?d.timeline:[],responses=Array.isArray(d.responses)?d.responses:[]
   el.innerHTML='<div class="case-detail-hero"><div>'+tag(d.status)+'<small>Valor contestado</small><strong>'+cents(d.amount_cents)+'</strong></div><p>'+esc(d.description||d.reference||'Cobrança Pix')+'</p><small>Valor original: '+cents(d.original_cents)+'</small></div>'+
    '<div class="med-info"><strong>Consulta informativa · sem desconto na carteira</strong><p>'+esc(meaning[d.status]||'Confira os dados e acompanhe o andamento da contestação.')+'</p></div>'+
    (open?'<div class="med-attention"><strong>'+esc(deadlineLabel)+'</strong><p>Fale com o suporte antes do prazo para encaminhar a defesa.</p><button type="button" class="primary" data-case-support="1">Falar com suporte</button></div>':'')+
    section('Identificação da contestação','<dl>'+pair('Motivo',d.reason||'Não informado')+pair('Tipo',d.type==='REFUND_REQUEST'?'Pedido de devolução':'Não informado')+pair('Pedido',d.reference,true)+pair('ID da venda',d.sale,true)+pair('ID na adquirente',d.provider_id,true)+pair('Referência externa',d.external_id,true)+pair('End-to-End Pix',d.end_to_end_id,true)+'</dl>')+
    section('Datas e prazos','<dl>'+pair('Venda criada em',human(d.original_created_at))+pair('Pagamento aprovado em',human(d.paid_at))+pair('Abertura da contestação',human(d.opened))+pair('Última atualização da adquirente',human(d.updated))+pair('Prazo para defesa',human(d.deadline))+pair('Encerramento previsto sem defesa',human(d.automatic))+'</dl><small>Todos os horários em Brasília.</small>')+
    section('Linha do tempo',timeline.length?'<ol class="case-timeline">'+timeline.map(t=>'<li><span class="case-dot"></span><div><strong>'+esc(status(t.status))+'</strong>'+(t.previous?'<small>Anterior: '+esc(status(t.previous))+'</small>':'')+'<small>'+esc(human(t.at))+'</small></div></li>').join('')+'</ol>':'<p>Sem mudanças registradas.</p>')+
    section('Defesas e evidências',responses.length?'<div class="case-responses">'+responses.map(t=>'<div><strong>Resposta registrada</strong><small>'+esc(human(t.at))+' · '+esc(t.files)+' anexo(s)</small></div>').join('')+'</div>':'<p>Nenhuma resposta registrada.</p>')+
    '<div class="case-detail-actions"><button type="button" data-case-copy="'+esc(d.sale)+'">Copiar ID da venda</button><button type="button" data-case-support="1">Abrir suporte</button></div>'
   wireDetail(el)
  }catch(e){if(el.isConnected&&dialog.open)fail(el,e,()=>details(sale))}
 }
 function refundDetails(r){
  show('Detalhes do reembolso','<div class="med-detail"><div class="case-detail-hero"><div>'+tag(r.status)+'<small>Valor devolvido registrado</small><strong>'+cents(r.refund_cents)+'</strong></div><p>'+esc(r.description||r.reference||'Cobrança Pix')+'</p><small>Valor original: '+cents(r.original_cents)+'</small></div>'+
   '<div class="med-info"><strong>Registro financeiro Fuego</strong><p>A consulta não efetua reembolso. Quando o valor ou a data da devolução não estiver registrado, o campo fica indisponível.</p></div>'+
   section('Identificação','<dl>'+pair('Pedido',r.reference,true)+pair('ID da venda',r.sale,true)+pair('ID na adquirente',r.provider_id,true)+pair('Valor original',cents(r.original_cents))+pair('Valor devolvido',cents(r.refund_cents))+'</dl>')+
   section('Datas','<dl>'+pair('Criação',human(r.created_at))+pair('Pagamento',human(r.approved_at))+pair('Devolução / estorno',human(r.refunded_at))+'</dl><small>Horário de Brasília</small>')+
   '<div class="case-detail-actions"><button type="button" data-case-copy="'+esc(r.sale)+'">Copiar ID da venda</button><button type="button" data-case-support="1">Falar com suporte</button></div></div>')
  wireDetail(document.querySelector('.med-detail'))
 }
 function mount(){
  const root=document.getElementById('med-center')
  if(!root||root.dataset.ready)return
  root.dataset.ready='1'
  const view=root.dataset.caseView||'med',med=view==='med',pref=prefs[view]
  const periods=[['24h','Últimas 24 horas'],['7d','Últimos 7 dias'],['30d','Últimos 30 dias'],['90d','Últimos 90 dias'],...med?[]:[['all','Todo o período']]]
  const groups=med?['all','awaiting_defense','legal_analysis','closed']:['all','refunded','reversed']
  const groupName=k=>k==='all'?'Todas':k==='closed'?'Encerradas':status(k)
  const dateField=med?'created_at':'refunded_at'
  root.innerHTML='<div class="med-info"><strong>'+(med?'Contestações não reduzem seu saldo':'Reembolsos registrados')+'</strong><p>'+(med?'A Fuego não bloqueia nem desconta o valor contestado da carteira da loja. Acompanhe o motivo, a defesa e o resultado.':'A lista exibe devoluções e estornos registrados na sua conta. Nenhuma devolução é executada nesta consulta.')+'</p></div>'+
   '<div class="case-controls"><label>Período<select data-case-period>'+periods.map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label><label class="case-search">Buscar<input type="search" data-case-search placeholder="Pedido, ID da venda ou motivo" autocomplete="off"></label><label>Ordenar<select data-case-sort>'+(med?'<option value="priority">Aguardando defesa primeiro</option>':'')+'<option value="newest">Mais recentes</option><option value="oldest">Mais antigas</option><option value="amount">Maior valor original / contestado</option></select></label><button type="button" class="primary" data-case-refresh>'+icon('arrows')+' Atualizar</button></div><div class="case-period-note" aria-live="polite"></div><div class="case-kpis"></div><div class="case-listing"></div>'
  const select=root.querySelector('[data-case-period]'),search=root.querySelector('[data-case-search]'),sort=root.querySelector('[data-case-sort]'),refresh=root.querySelector('[data-case-refresh]'),note=root.querySelector('.case-period-note'),kpis=root.querySelector('.case-kpis'),box=root.querySelector('.case-listing')
  select.value=pref.period;search.value=pref.search;sort.value=pref.sort
  let rows=[],num=0,loaded=false,seq=0
  const amount=r=>med?r.amount_cents:r.original_cents
  const readyRow=r=>r.status==='awaiting_defense'&&!r.responded
  function paint(){
   if(!loaded||!root.isConnected)return
   const q=pref.search.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim()
   const normalize=s=>String(s??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase()
   const matching=rows.filter(r=>!q||[r.reference,r.sale,r.description,r.reason,r.provider_id].some(x=>normalize(x).includes(q)))
   const filtered=matching.filter(r=>pref.filter==='all'||r.status===pref.filter).sort((a,b)=>{
    const time=r=>Number.isFinite(instant(r[dateField]))?instant(r[dateField]):0
    return (pref.sort==='priority'?Number(readyRow(b))-Number(readyRow(a)):0)||(pref.sort==='amount'?(amount(b)??-1)-(amount(a)??-1):pref.sort==='oldest'?time(a)-time(b):time(b)-time(a))||String(a.sale).localeCompare(String(b.sale))
   })
   const count=filtered.length, pages=Math.max(1,Math.ceil(count/15))
   num=Math.min(num,pages-1)
   const chunk=filtered.slice(num*15,num*15+15),waiting=med?rows.filter(readyRow).length:0
   kpis.innerHTML='<div class="med-filters '+(!med?'case-refund-kpis':'')+'">'+groups.map(k=>{
    const group=rows.filter(r=>k==='all'||r.status===k),known=group.filter(r=>Number.isSafeInteger(amount(r))),total=known.reduce((s,r)=>s+amount(r),0)
    return '<button type="button" data-med-filter="'+k+'" aria-pressed="'+(pref.filter===k)+'"><span>'+groupName(k)+'</span><strong>'+group.length.toLocaleString('pt-BR')+'</strong><small>'+(known.length===group.length?cents(total):known.length?'Valor parcial: '+cents(total):'Valor não informado')+' '+(med?'contestados':'em valor original')+'</small></button>'
   }).join('')+'</div>'+(waiting?'<div class="med-attention"><strong>'+waiting+' '+(waiting===1?'contestação aguarda defesa':'contestações aguardam defesa')+' neste período</strong><p>Abra o caso para consultar o prazo de resposta.</p></div>':'')
   box.innerHTML='<div class="case-list-head"><h3>'+ (med?'Contestações no período':'Reembolsos e estornos')+'</h3><span>'+count.toLocaleString('pt-BR')+' '+(count===1?'registro':'registros')+'</span></div>'+
    (chunk.length?'<div class="case-list-table"><div class="case-column-head"><span>Transação / motivo</span><span>'+ (med?'Abertura':'Devolução')+'</span><span>Status</span><span>'+ (med?'Valor contestado':'Valor devolvido')+'</span><span></span></div>'+chunk.map(r=>'<button type="button" class="med-sale" data-med-sale="'+esc(r.sale)+'"><span class="case-sale-title"><b>'+esc(r.description||r.reference||r.sale)+'</b><small>Pedido: '+esc(r.reference||r.sale)+'</small>'+(med&&r.reason?'<small class="case-sale-reason">'+esc(r.reason)+'</small>':'')+'</span><span class="case-sale-date">'+esc(human(r[dateField]))+'<small>'+(med?(r.responded?'Resposta registrada':r.can_contest?'Defesa disponível':r.status==='awaiting_defense'?'Consultar prazo':'Acompanhar situação'):'Registro da Fuego')+'</small></span>'+tag(r.status)+'<span class="case-sale-amount"><strong>'+cents(med?r.amount_cents:r.refund_cents)+'</strong><small>Original: '+cents(r.original_cents)+'</small></span><span class="case-open" aria-hidden="true">'+icon('chevron')+'</span></button>').join('')+'</div>':'<div class="case-empty"><span class="case-empty-icon">'+icon(med?'shield':'arrows')+'</span><strong>Nenhum registro para os filtros selecionados</strong><p>Altere o período ou os filtros para consultar outros registros.</p></div>')+
    (pages>1?'<div class="med-pages"><button type="button" data-step="-1" '+(!num?'disabled':'')+'>Anterior</button><span>Página '+(num+1)+' de '+pages+'</span><button type="button" data-step="1" '+(num+1>=pages?'disabled':'')+'>Próxima</button></div>':'')
  }
  kpis.onclick=e=>{
   const b=e.target.closest('[data-med-filter]');if(!b)return
   pref.filter=b.dataset.medFilter;num=0;paint();kpis.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
  }
  box.onclick=e=>{
   const b=e.target.closest('button')?.dataset
   if(b?.medSale){if(med)details(b.medSale);else{const row=rows.find(r=>r.sale===b.medSale);if(row)refundDetails(row)}}
   if(b?.step){num+=Number(b.step);paint();box.scrollIntoView({block:'start',behavior:'instant'})}
  }
  async function read(force=false){
   const request=++seq,period=pref.period
   select.disabled=refresh.disabled=true
   note.textContent='Consultando registros da sua conta…'
   kpis.replaceChildren();loaded=false
   box.innerHTML='<div class="case-empty" role="status"><span class="case-spinner"></span><strong>Consultando '+(med?'contestações':'reembolsos')+'…</strong></div>'
   try{
    const data=await getList(view,period,force)
    if(request!==seq||!root.isConnected)return
    rows=data.items;loaded=true;num=0
    const window=data.window_from?'Período: '+human(data.window_from)+' até '+human(data.window_to)+' (Brasília). ': ''
    note.textContent=window+'Consulta: '+human(data.received_at)+'. '+(period==='24h'&&med?'Pendências anteriores podem estar em períodos mais amplos. ':'')+(data.undated_count&&period!=='all'?data.undated_count+' registro(s) sem data comprovada, fora deste recorte.' : '')
    paint()
   }catch(e){if(request===seq&&root.isConnected){note.textContent='Não foi possível atualizar a consulta.';fail(box,e,()=>read(true))}}
   finally{if(request===seq&&root.isConnected)select.disabled=refresh.disabled=false}
  }
  select.onchange=()=>{pref.period=select.value;num=0;read()}
  refresh.onclick=()=>read(true)
  search.oninput=()=>{pref.search=search.value;num=0;paint()}
  sort.onchange=()=>{pref.sort=sort.value;num=0;paint()}
  read()
 }
 new MutationObserver(mount).observe(document.getElementById('page'),{childList:true,subtree:true})
 mount()
})()
